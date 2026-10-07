/**
 * processManager.js
 * ---------------------------------------------------------------------------
 * Responsabilidad: administrar el ciclo de vida de las "cámaras" (proyectos
 * activados) y de las ejecuciones de `opencode run`.
 *
 * Dos conceptos distintos, fáciles de confundir:
 *  - Cámara ACTIVADA: el proyecto reservó un lugar de concurrencia. Todavía
 *    no hay ningún proceso abierto. Se activa con `process:start`.
 *  - Ejecución (run): un proceso hijo `opencode run` lanzado por un prompt.
 *    Se dispara con `agent:prompt`.
 *
 * Regla clave: NUNCA lanzamos la TUI interactiva de OpenCode. Siempre usamos
 * el subcomando `opencode run`, que es no interactivo y escribe su salida por
 * stdout/stderr (ideal para mostrarla en el navegador).
 *
 * Además existe el objetivo virtual `__main__` (la consola principal): corre el
 * orquestador gentle-ai en el cwd del workspace, no consume cupo de concurrencia
 * y sus eventos usan `projectId: '__main__'`.
 *
 * Agentes: `__main__` → `gentle-orchestrator`, proyectos → `gentle-ai-worker`.
 * Se pueden sobreescribir con `VEGA_MAIN_AGENT` y `VEGA_PROJECT_AGENT`.
 *
 * Eventos emitidos:
 *  - 'state'       { projectId, status }
 *  - 'log'         { projectId, stream, line, ts }
 *  - 'exit'        { projectId, code, signal }
 *  - 'concurrency' { max }
 */
import { EventEmitter } from 'node:events';
import { spawnCommand } from './spawnCommand.js';
import { writeAttachments, cleanupFiles } from './attachments.js';
import { parseSlashCommand } from './commands.js';

// Cualquier línea que mencione gentle-ai se marca como stream "gentle".
const GENTLE_PATTERN = /gentle-?ai/i;

// Comando base de OpenCode. Se puede sobreescribir con la variable OPENCODE_BIN.
const OPENCODE_BIN = process.env.OPENCODE_BIN || 'opencode';
// `run` fuerza el modo NO interactivo (nunca abre la TUI).
const OPENCODE_RUN_ARGS = ['run'];
// Flags fijos de cada ejecución: razonamiento + logs por stderr.
const RUN_FLAGS = ['--thinking', '--print-logs'];

// Objetivo virtual de la consola principal. Representa al orquestador gentle-ai:
// NO es un proyecto real, así que no ocupa un lugar de concurrencia ni necesita
// `process:start`. Se usa como `projectId` de la consola principal.
export const MAIN_TARGET = '__main__';

/** Estados posibles que se emiten para un proyecto. */
export const STATUS = {
  IDLE: 'idle',
  ACTIVE: 'active',
  GENTLE_RUNNING: 'gentle-running',
  ERROR: 'error',
  STOPPED: 'stopped'
};

export class ProcessManager extends EventEmitter {
  constructor({ maxConcurrency = 2, spawnFn = spawnCommand } = {}) {
    super();
    const parsed = Number(maxConcurrency);
    this.maxConcurrency = Number.isFinite(parsed) ? parsed : 2;
    // Función de spawn inyectable. Por defecto usa el spawn real, pero los tests
    // pueden pasar una falsa para inspeccionar los argumentos sin lanzar nada.
    this.spawnFn = spawnFn;
    /**
     * Mapa projectId -> cámara.
     * @type {Map<string, {
     *   cwd: string,
     *   status: string,
     *   hasRun: boolean,
     *   virtual?: boolean,
     *   run: null | {
     *     child: import('node:child_process').ChildProcess,
     *     buffers: { stdout: string, stderr: string },
     *     stopping: boolean,
     *     tempFiles: string[]
     *   }
     * }>}
     */
    this.cameras = new Map();
  }

  /** Cantidad de cámaras activadas (ocupan un lugar de concurrencia). */
  activeCount() {
    return [...this.cameras.values()].filter(
      (camera) =>
        !camera.virtual &&
        (camera.status === STATUS.ACTIVE || camera.status === STATUS.GENTLE_RUNNING)
    ).length;
  }

  /** Ajusta el límite de concurrencia (0 = sin límite) y lo notifica. */
  setConcurrency(max) {
    const parsed = Number(max);
    this.maxConcurrency = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
    this.emit('concurrency', { max: this.maxConcurrency });
    return this.maxConcurrency;
  }

  /** ¿La cámara está activada? */
  isActive(projectId) {
    return this.cameras.has(projectId);
  }

  /** ¿Hay una ejecución de `opencode run` en curso para este proyecto? */
  isRunActive(projectId) {
    return Boolean(this.cameras.get(projectId)?.run);
  }

  /** ¿Queda lugar para activar otra cámara? (0 = sin límite). */
  #hasCapacity() {
    return this.maxConcurrency === 0 || this.activeCount() < this.maxConcurrency;
  }

  /**
   * Activa una cámara: reserva un lugar de concurrencia y la marca `active`.
   * NO lanza ningún proceso. Es idempotente si ya estaba activada.
   */
  activate({ projectId, cwd } = {}) {
    if (!projectId) {
      return { ok: false, error: 'projectId is required' };
    }
    if (!cwd) {
      return { ok: false, error: 'cwd is required' };
    }
    if (this.cameras.has(projectId)) {
      return { ok: true, alreadyActive: true };
    }
    if (!this.#hasCapacity()) {
      return {
        ok: false,
        error: `Concurrency limit reached (${this.maxConcurrency}). Stop a running project first.`
      };
    }

    this.cameras.set(projectId, {
      cwd,
      status: STATUS.ACTIVE,
      hasRun: false,
      run: null
    });
    this.emit('state', { projectId, status: STATUS.ACTIVE });
    return { ok: true };
  }

  /**
   * Desactiva una cámara: libera el lugar de concurrencia y mata cualquier
   * ejecución en curso. Si se mató un proceso, el estado final es `stopped`.
   */
  deactivate(projectId) {
    const camera = this.cameras.get(projectId);
    if (!camera) {
      return { ok: false, error: `Project ${projectId} is not active` };
    }

    let killed = false;
    if (camera.run) {
      camera.run.stopping = true;
      try {
        camera.run.child.kill();
        killed = true;
      } catch {
        // El proceso ya había terminado; no hay nada que matar.
      }
    }

    this.cameras.delete(projectId);
    this.emit('state', { projectId, status: killed ? STATUS.STOPPED : STATUS.IDLE });
    return { ok: true };
  }

  /**
   * Lanza `opencode run` con el mensaje indicado, en el cwd del proyecto.
   *
   * - Proyecto real: si la cámara no estaba activada, se activa primero
   *   (respetando el límite de concurrencia).
   * - Objetivo virtual `__main__` (orquestador gentle-ai): NO reserva un lugar
   *   de concurrencia ni necesita `process:start`. Corre en el `cwd` recibido.
   * - Si ya hay una ejecución en curso para el mismo objetivo, se rechaza.
   * - A partir del segundo prompt del mismo objetivo se agrega `--continue`.
   * - Los adjuntos (imágenes) se escriben como archivos temporales y se pasan
   *   con `--file <ruta absoluta>`.
   * - Si el mensaje empieza con un slash-command conocido (`/sdd-status`), se
   *   ejecuta con `--command <nombre>` y el resto del texto viaja como
   *   argumentos del comando. Un `/comando-inexistente` se rechaza sin lanzar.
   *
   * Es `async` porque validar y escribir los adjuntos en disco es asíncrono.
   */
  async runPrompt({ projectId, cwd, message, agent, attachments } = {}) {
    if (!projectId) {
      return { ok: false, error: 'projectId is required' };
    }
    if (typeof message !== 'string' || message.trim() === '') {
      return { ok: false, error: 'message is required' };
    }

    // Slash-commands: un mensaje que empieza con `/` se ejecuta como comando de
    // OpenCode (`opencode run --command <nombre> <args>`) en vez de mandarse como
    // texto de chat. Si empieza con `/` pero el comando no existe, avisamos y NO
    // lanzamos nada (así un `/hola` no arranca un proceso por error).
    const slashCommand = parseSlashCommand(message);
    if (message.trim().startsWith('/') && !slashCommand) {
      const name = message.trim().slice(1).split(/\s+/)[0] || '';
      const line = `Comando no reconocido: /${name}. Escribí "/" en el compositor para ver los comandos disponibles.`;
      this.emit('log', { projectId, stream: 'system', line, ts: Date.now() });
      return { ok: false, error: line };
    }

    const isMain = projectId === MAIN_TARGET;

    // Aseguramos que exista la "cámara" (estado por objetivo). El objetivo
    // virtual se crea directo; un proyecto real pasa por `activate` (cupo).
    if (!this.cameras.has(projectId)) {
      if (isMain) {
        const mainCwd = cwd || process.env.VEGA_WORKSPACE_ROOT || process.cwd();
        this.cameras.set(projectId, {
          cwd: mainCwd,
          status: STATUS.ACTIVE,
          hasRun: false,
          run: null,
          virtual: true
        });
        this.emit('state', { projectId, status: STATUS.ACTIVE });
      } else {
        const activation = this.activate({ projectId, cwd });
        if (!activation.ok) {
          return activation;
        }
      }
    }

    const camera = this.cameras.get(projectId);
    // Chequeo de "ocupado": no permitimos dos ejecuciones a la vez.
    if (camera.run) {
      return { ok: false, error: `A run is already active for ${projectId}` };
    }

    const runCwd = cwd || camera.cwd;
    if (!runCwd) {
      return { ok: false, error: 'cwd is required' };
    }
    const continued = camera.hasRun;

    // Validamos y escribimos los adjuntos ANTES de lanzar el proceso, así si
    // algo falla no dejamos un proceso a medias.
    let tempFiles = [];
    try {
      const prepared = await this.#writeAttachments(attachments);
      if (!prepared.ok) {
        return prepared;
      }
      tempFiles = prepared.files;
    } catch (err) {
      return { ok: false, error: `Failed to prepare attachments: ${err.message}` };
    }

    const resolvedAgent = this.#resolveAgent(projectId, agent);

    // Armamos los argumentos:
    // run --agent <agente> [--file <p>...] --thinking --print-logs [--command <nombre>] [--continue] "<mensaje>"
    // Con un slash-command agregamos `--command <nombre>` y usamos sus argumentos
    // como mensaje posicional (OpenCode toma ese mensaje como argumentos del
    // comando). Sin slash-command, el mensaje viaja como siempre.
    // IMPORTANTE (orden): `--file` es un array "greedy": va antes de los demás
    // flags y NUNCA inmediatamente antes del mensaje posicional, o opencode lo
    // interpreta como otra ruta y falla con "File not found: <mensaje>".
    const args = [...OPENCODE_RUN_ARGS, '--agent', resolvedAgent];
    for (const filePath of tempFiles) {
      args.push('--file', filePath);
    }
    args.push(...RUN_FLAGS);
    if (slashCommand) {
      args.push('--command', slashCommand.command);
    }
    if (continued) {
      args.push('--continue');
    }
    if (slashCommand) {
      // Un comando sin argumentos no lleva posicional: queda a cargo del propio
      // comando resolver `$ARGUMENTS` vacío.
      if (slashCommand.args) {
        args.push(slashCommand.args);
      }
    } else {
      args.push(message);
    }

    let child;
    try {
      child = this.spawnFn({ command: OPENCODE_BIN, args, cwd: runCwd });
    } catch (err) {
      await this.#cleanupFiles(tempFiles);
      camera.status = STATUS.ERROR;
      this.emit('state', { projectId, status: STATUS.ERROR });
      return { ok: false, error: `Failed to spawn: ${err.message}` };
    }

    const run = {
      child,
      buffers: { stdout: '', stderr: '' },
      stopping: false,
      tempFiles
    };
    camera.run = run;
    camera.status = STATUS.ACTIVE;
    camera.cwd = runCwd;

    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk) => this.#handleData(projectId, 'stdout', chunk));
    child.stderr?.on('data', (chunk) => this.#handleData(projectId, 'stderr', chunk));

    // Si el proceso no se pudo lanzar (por ejemplo, `opencode` no existe).
    child.on('error', (err) => {
      this.#flushBuffers(projectId, run);
      this.emit('log', {
        projectId,
        stream: 'stderr',
        line: `[spawn error] ${err.message}`,
        ts: Date.now()
      });
      const current = this.cameras.get(projectId);
      if (current) {
        current.run = null;
        current.status = STATUS.ERROR;
        this.emit('state', { projectId, status: STATUS.ERROR });
      }
      // Limpieza best-effort de los adjuntos temporales.
      this.#cleanupFiles(run.tempFiles);
    });

    // Al terminar la ejecución, la cámara sigue activada y vuelve a `active`.
    child.on('exit', (code, signal) => {
      this.#flushBuffers(projectId, run);
      const current = this.cameras.get(projectId);
      if (current) {
        current.run = null;
        current.hasRun = true;
        current.status = run.stopping ? STATUS.STOPPED : STATUS.ACTIVE;
        this.emit('state', { projectId, status: current.status });
      }
      // Limpieza best-effort de los adjuntos temporales.
      this.#cleanupFiles(run.tempFiles);
      this.emit('exit', { projectId, code, signal });
    });

    this.emit('state', { projectId, status: STATUS.ACTIVE });
    return {
      ok: true,
      cwd: runCwd,
      continued,
      agent: resolvedAgent,
      attachments: tempFiles.length
    };
  }

  /**
   * Resuelve qué agente usar para un prompt.
   *
   * Orden de prioridad:
   *  1. El `agent` explícito que mandó el cliente.
   *  2. La variable de entorno del objetivo (`VEGA_MAIN_AGENT` para `__main__`,
   *     `VEGA_PROJECT_AGENT` para proyectos reales).
   *  3. El valor por defecto (`gentle-orchestrator` / `gentle-ai-worker`).
   */
  #resolveAgent(projectId, agent) {
    if (typeof agent === 'string' && agent.trim() !== '') {
      return agent.trim();
    }
    if (projectId === MAIN_TARGET) {
      return process.env.VEGA_MAIN_AGENT || 'gentle-orchestrator';
    }
    return process.env.VEGA_PROJECT_AGENT || 'gentle-ai-worker';
  }

  /**
   * Valida los adjuntos y los escribe como archivos temporales únicos.
   * Devuelve `{ ok: true, files: [rutas] }` o `{ ok: false, error }`.
   *
   * Cada adjunto tiene la forma `{ name, mime, dataBase64 }`. Se acepta tanto
   * base64 "pelado" como una data-URL completa (`data:image/png;base64,...`).
   */
  async #writeAttachments(attachments) {
    // Delegamos en el módulo compartido `attachments.js` (lo usa también el chat
    // de Gizmo) para no duplicar la validación y el manejo de temporales.
    return writeAttachments(attachments);
  }

  /**
   * Borra archivos temporales de adjuntos (best-effort, delega en el módulo
   * compartido).
   */
  async #cleanupFiles(files) {
    return cleanupFiles(files);
  }

  /**
   * Parte los chunks de salida en líneas completas. La última línea parcial se
   * guarda en el buffer hasta que llegue el resto.
   */
  #handleData(projectId, stream, chunk) {
    const camera = this.cameras.get(projectId);
    if (!camera || !camera.run) {
      return;
    }
    const run = camera.run;
    const combined = run.buffers[stream] + chunk;
    const lines = combined.split(/\r?\n/);
    run.buffers[stream] = lines.pop() ?? '';
    for (const line of lines) {
      this.#emitLine(projectId, stream, line, camera);
    }
  }

  /** Emite una línea y detecta si pertenece a gentle-ai. */
  #emitLine(projectId, stream, line, camera) {
    const isGentle = GENTLE_PATTERN.test(line);
    this.emit('log', {
      projectId,
      stream: isGentle ? 'gentle' : stream,
      line,
      ts: Date.now()
    });
    if (isGentle && camera.status !== STATUS.GENTLE_RUNNING) {
      camera.status = STATUS.GENTLE_RUNNING;
      this.emit('state', { projectId, status: STATUS.GENTLE_RUNNING });
    }
  }

  /** Emite cualquier resto que haya quedado en los buffers al terminar. */
  #flushBuffers(projectId, run) {
    for (const stream of ['stdout', 'stderr']) {
      const remaining = run.buffers[stream];
      if (remaining) {
        const camera = this.cameras.get(projectId);
        if (camera) {
          this.#emitLine(projectId, stream, remaining, camera);
        }
        run.buffers[stream] = '';
      }
    }
  }

  /** Desactiva todas las cámaras (se usa al apagar el bridge). */
  stopAll() {
    for (const projectId of [...this.cameras.keys()]) {
      this.deactivate(projectId);
    }
  }
}

export default ProcessManager;

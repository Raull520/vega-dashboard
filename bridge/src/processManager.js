/**
 * processManager.js
 * ---------------------------------------------------------------------------
 * Responsabilidad: administrar el ciclo de vida de los proyectos activados y
 * de las ejecuciones de `opencode run`.
 *
 * Dos conceptos distintos, fáciles de confundir:
 *  - Proyecto ACTIVADO/VISIBLE: está cargado y visible en la grilla.
 *    NO consume ningún cupo de ejecución. Se activa automáticamente al recibir
 *    un prompt.
 *  - Ejecución (run): un proceso hijo `opencode run` lanzado por un prompt.
 *    Se dispara con `agent:prompt` y consume un cupo del limitador compartido.
 *
 * Cuando no hay cupo, el prompt NO se rechaza: queda en una cola FIFO y arranca
 * solo cuando se libera un lugar (avisa "En espera de cupo…" por la consola).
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
import { spawnCommand, killProcessTree, commandLineFits, STDIN_MESSAGE_CHARS } from './spawnCommand.js';
import { writeAttachments, cleanupFiles } from './attachments.js';
import { parseSlashCommand } from './commands.js';
import { createRunLimiter } from './runLimiter.js';
import { isThoughtLine } from './logClassify.js';

// Cualquier línea que mencione gentle-ai se marca como stream "gentle".
const GENTLE_PATTERN = /gentle-?ai/i;

// Comando base de OpenCode. Se puede sobreescribir con la variable OPENCODE_BIN.
const OPENCODE_BIN = process.env.OPENCODE_BIN || 'opencode';
// `run` fuerza el modo NO interactivo (nunca abre la TUI).
const OPENCODE_RUN_ARGS = ['run'];
// Flags fijos de cada ejecución: razonamiento + logs por stderr.
const RUN_FLAGS = ['--thinking', '--print-logs'];

// Objetivo virtual de la consola principal. Representa al orquestador gentle-ai:
// NO es un proyecto real, así que no ocupa un lugar de concurrencia.
// Se usa como `projectId` de la consola principal.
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
  constructor({ maxConcurrency = 2, spawnFn = spawnCommand, limiter } = {}) {
    super();
    const parsed = Number(maxConcurrency);
    this.maxConcurrency = Number.isFinite(parsed) ? parsed : 2;
    // Función de spawn inyectable. Por defecto usa el spawn real, pero los tests
    // pueden pasar una falsa para inspeccionar los argumentos sin lanzar nada.
    this.spawnFn = spawnFn;
    // Limitador de ejecuciones COMPARTIDO. `server.js` inyecta uno único para
    // que el presupuesto de procesos sea global; si no lo inyectan, creamos uno
    // propio. El manager decide QUÉ lanzar; el limitador decide CUÁNDO.
    this.limiter = limiter || createRunLimiter({ max: this.maxConcurrency });
    // El límite del limitador es la fuente única de verdad (por si nos pasaron
    // un limitador compartido con otro `max`).
    this.maxConcurrency = this.limiter.max;
    /**
     * Mapa projectId -> proyecto.
     * @type {Map<string, {
     *   cwd: string,
     *   status: string,
     *   hasRun: boolean,
     *   virtual?: boolean,
     *   run: null | {
     *     child: import('node:child_process').ChildProcess,
     *     buffers: { stdout: string, stderr: string },
     *     stopping: boolean,
     *     tempFiles: string[],
     *     limited: boolean,
     *     released: boolean
     *   },
     *   pending: null | {
     *     cancel: () => boolean,
     *     tempFiles: string[]
     *   }
     * }>}
     */
    this.projects = new Map();
  }

  /** Cantidad de proyectos activados (visibles en la grilla; no consumen cupo). */
  activeCount() {
    return [...this.projects.values()].filter(
      (project) =>
        !project.virtual &&
        (project.status === STATUS.ACTIVE || project.status === STATUS.GENTLE_RUNNING)
    ).length;
  }

  /** Ajusta el límite de concurrencia (0 = sin límite) y lo notifica. */
  setConcurrency(max) {
    const parsed = Number(max);
    this.maxConcurrency = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
    // Mantenemos el limitador compartido en sync: cambia el cupo y re-empuja.
    this.limiter.setMax(this.maxConcurrency);
    this.emit('concurrency', { max: this.maxConcurrency });
    return this.maxConcurrency;
  }

  /** ¿El proyecto está activado? */
  isActive(projectId) {
    return this.projects.has(projectId);
  }

  /** ¿Hay una ejecución de `opencode run` en curso para este proyecto? */
  isRunActive(projectId) {
    return Boolean(this.projects.get(projectId)?.run);
  }

  /**
   * Activa un proyecto: lo marca `active` para que sea visible en la grilla.
   * NO reserva cupo de ejecución ni lanza ningún proceso (la activación es solo
   * visibilidad; el cupo se pide al ejecutar). Es idempotente si ya estaba.
   */
  activate({ projectId, cwd } = {}) {
    if (!projectId) {
      return { ok: false, error: 'projectId is required' };
    }
    if (!cwd) {
      return { ok: false, error: 'cwd is required' };
    }
    if (this.projects.has(projectId)) {
      return { ok: true, alreadyActive: true };
    }

    this.projects.set(projectId, {
      cwd,
      status: STATUS.ACTIVE,
      hasRun: false,
      run: null,
      pending: null
    });
    this.emit('state', { projectId, status: STATUS.ACTIVE });
    return { ok: true };
  }

  /**
   * Desactiva un proyecto: libera su visibilidad y mata cualquier ejecución en
   * curso. Si además estaba esperando cupo, cancela su turno y limpia los
   * adjuntos temporales. Si se mató un proceso, el estado final es `stopped`.
   */
  deactivate(projectId) {
    const project = this.projects.get(projectId);
    if (!project) {
      return { ok: false, error: `Project ${projectId} is not active` };
    }

    let killed = false;
    if (project.run) {
      project.run.stopping = true;
      // Matamos el ÁRBOL (cmd.exe + opencode); un `child.kill()` solo mataría el
      // `cmd.exe` y dejaría el `opencode` huérfano corriendo.
      killProcessTree(project.run.child);
      killed = true;
    }

    // Si la ejecución estaba esperando cupo, cancelamos su turno (no hay proceso
    // que matar) y limpiamos los adjuntos temporales que había escrito.
    if (project.pending) {
      project.pending.cancel();
      this.#cleanupFiles(project.pending.tempFiles);
      project.pending = null;
    }

    this.projects.delete(projectId);
    this.emit('state', { projectId, status: killed ? STATUS.STOPPED : STATUS.IDLE });
    return { ok: true };
  }

  /**
   * Lanza `opencode run` con el mensaje indicado, en el cwd del proyecto.
   *
   * - Proyecto real: si no estaba activado, se activa primero (solo
   *   visibilidad, sin consumir cupo).
   * - Objetivo virtual `__main__` (orquestador gentle-ai): NO consume cupo.
   *   Corre en el `cwd` recibido, fuera del limitador.
   * - Si ya hay una ejecución en curso O esperando cupo para el mismo objetivo,
   *   se rechaza (ocupado). Esto NO es un rechazo por capacidad.
   * - Si no hay cupo, el prompt queda en una cola FIFO y arranca solo cuando se
   *   libera un lugar (avisa "En espera de cupo…" por la consola).
   * - A partir del segundo prompt del mismo objetivo se agrega `--continue`.
   * - Los adjuntos (imágenes) se escriben como archivos temporales ANTES de
   *   encolar y se pasan con `--file <ruta absoluta>`.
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

    // Aseguramos que exista el "proyecto" (estado por objetivo). El objetivo
    // virtual se crea directo; un proyecto real pasa por `activate` (solo
    // visibilidad: ya no se rechaza por capacidad).
    if (!this.projects.has(projectId)) {
      if (isMain) {
        const mainCwd = cwd || process.env.VEGA_WORKSPACE_ROOT || process.cwd();
        this.projects.set(projectId, {
          cwd: mainCwd,
          status: STATUS.ACTIVE,
          hasRun: false,
          run: null,
          pending: null,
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

    const project = this.projects.get(projectId);
    // Chequeo de "ocupado": no permitimos dos ejecuciones a la vez para la misma
    // proyecto. Cuenta como ocupado tanto una ejecución EN CURSO (`run`) como una
    // que está ESPERANDO cupo (`pending`). No es un rechazo por capacidad.
    if (project.run || project.pending) {
      return { ok: false, error: `A run is already active for ${projectId}` };
    }

    const runCwd = cwd || project.cwd;
    if (!runCwd) {
      return { ok: false, error: 'cwd is required' };
    }
    const continued = project.hasRun;

    // Validamos y escribimos los adjuntos ANTES de encolar/lanzar el proceso,
    // así si algo falla no dejamos un proceso a medias (y al cancelar la cola se
    // limpian los temporales).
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
    let args = [...OPENCODE_RUN_ARGS, '--agent', resolvedAgent];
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

    // Texto posicional: el mensaje, o los argumentos de un slash-command.
    const positional = slashCommand ? slashCommand.args : message;
    // Los mensajes muy largos (o que no entran en la línea de comandos de
    // Windows) viajan por STDIN: opencode lo lee completo y lo suma al mensaje.
    // Así un JSON largo ya no muere con "La línea de comandos es demasiado
    // larga". Un comando sin argumentos no lleva posicional: queda a cargo del
    // propio comando resolver `$ARGUMENTS` vacío.
    let stdinText = null;
    if (positional) {
      const withMessage = [...args, positional];
      if (positional.length > STDIN_MESSAGE_CHARS || !commandLineFits(OPENCODE_BIN, withMessage)) {
        stdinText = positional;
        this.emit('log', {
          projectId,
          stream: 'system',
          line: 'Mensaje muy largo: se envió completo de forma segura.',
          ts: Date.now()
        });
      } else {
        args = withMessage;
      }
    }

    // El contexto de arranque: se lo pasamos a `#startRun`, que se ejecuta ya
    // (si hay cupo) o cuando el limitador libere un lugar (si quedó en cola).
    const context = {
      projectId,
      project,
      runCwd,
      args,
      // Texto largo que viaja por stdin (null = el mensaje va como argumento).
      stdinText,
      tempFiles,
      continued,
      resolvedAgent,
      // `__main__` NO consume cupo: corre directo, fuera del limitador.
      limited: !isMain
    };

    // El orquestador arranca siempre de inmediato (es el plano de control).
    if (isMain) {
      return this.#startRun(context);
    }

    // Encadenamos el arranque al limitador compartido: arranca ya si hay cupo;
    // si no, queda en la cola FIFO hasta que se libere un lugar.
    let startResult = null;
    const { started, cancel } = this.limiter.enqueue(() => {
      startResult = this.#startRun(context);
    });

    if (started) {
      return startResult;
    }

    project.pending = { cancel, tempFiles };
    this.emit('log', {
      projectId,
      stream: 'system',
      line: 'En espera de cupo…',
      ts: Date.now()
    });
    return {
      ok: true,
      queued: true,
      cwd: runCwd,
      continued,
      agent: resolvedAgent,
      attachments: tempFiles.length
    };
  }

  /**
   * Arranca de verdad una ejecución: lanza `opencode run` y engancha sus
   * eventos. Lo llama `runPrompt` directo (objetivo virtual) o el limitador
   * cuando hay cupo. Devuelve el mismo resultado que `runPrompt`.
   */
  #startRun({ projectId, project, runCwd, args, stdinText, tempFiles, continued, resolvedAgent, limited }) {
    // Defensivo: si el proyecto ya no está (se desactivó mientras esperaba),
    // limpiamos los temporales y liberamos el cupo sin lanzar nada.
    if (this.projects.get(projectId) !== project) {
      this.#cleanupFiles(tempFiles);
      if (limited) {
        this.limiter.release();
      }
      return { ok: false, error: `Project ${projectId} is no longer active` };
    }

    // Si venía esperando en la cola, ya dejó de estar pendiente.
    project.pending = null;

    const run = {
      child: null,
      buffers: { stdout: '', stderr: '' },
      stopping: false,
      tempFiles,
      // ¿Esta ejecución consumió un cupo del limitador? (`__main__` no).
      limited,
      // Evita liberar el cupo dos veces si el proceso emite 'error' y 'exit'.
      released: false
    };

    let child;
    try {
      child = this.spawnFn({ command: OPENCODE_BIN, args, cwd: runCwd, stdinText });
    } catch (err) {
      this.#cleanupFiles(tempFiles);
      this.#releaseRun(run);
      project.status = STATUS.ERROR;
      this.emit('state', { projectId, status: STATUS.ERROR });
      return { ok: false, error: `Failed to spawn: ${err.message}` };
    }

    run.child = child;
    project.run = run;
    project.status = STATUS.ACTIVE;
    project.cwd = runCwd;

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
      const current = this.projects.get(projectId);
      if (current) {
        current.run = null;
        current.status = STATUS.ERROR;
        this.emit('state', { projectId, status: STATUS.ERROR });
      }
      // Liberamos el cupo aunque el proyecto ya no exista.
      this.#releaseRun(run);
      this.#cleanupFiles(run.tempFiles);
    });

    // Al terminar la ejecución, el proyecto sigue activado y vuelve a `active`.
    child.on('exit', (code, signal) => {
      this.#flushBuffers(projectId, run);
      const current = this.projects.get(projectId);
      if (current) {
        current.run = null;
        current.hasRun = true;
        current.status = run.stopping ? STATUS.STOPPED : STATUS.ACTIVE;
        this.emit('state', { projectId, status: current.status });
      }
      // Liberamos el cupo FUERA del guard `if (current)`: aunque el proyecto se
      // haya matado o desactivado, su lugar vuelve al limitador para el próximo.
      this.#releaseRun(run);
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

  /** Libera el cupo del limitador que consumió una ejecución (una sola vez). */
  #releaseRun(run) {
    if (run.released) {
      return;
    }
    run.released = true;
    if (run.limited) {
      this.limiter.release();
    }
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
    const project = this.projects.get(projectId);
    if (!project || !project.run) {
      return;
    }
    const run = project.run;
    const combined = run.buffers[stream] + chunk;
    const lines = combined.split(/\r?\n/);
    run.buffers[stream] = lines.pop() ?? '';
    for (const line of lines) {
      this.#emitLine(projectId, stream, line, project);
    }
  }

  /** Emite una línea y detecta si pertenece a gentle-ai. */
  #emitLine(projectId, stream, line, project) {
    // Prioridad: pensamiento (razonamiento/tool call) → gentle-ai → stream base.
    const isGentle = GENTLE_PATTERN.test(line);
    const classified = isThoughtLine(line) ? 'thought' : isGentle ? 'gentle' : stream;
    this.emit('log', {
      projectId,
      stream: classified,
      line,
      ts: Date.now()
    });
    if (isGentle && project.status !== STATUS.GENTLE_RUNNING) {
      project.status = STATUS.GENTLE_RUNNING;
      this.emit('state', { projectId, status: STATUS.GENTLE_RUNNING });
    }
  }

  /** Emite cualquier resto que haya quedado en los buffers al terminar. */
  #flushBuffers(projectId, run) {
    for (const stream of ['stdout', 'stderr']) {
      const remaining = run.buffers[stream];
      if (remaining) {
        const project = this.projects.get(projectId);
        if (project) {
          this.#emitLine(projectId, stream, remaining, project);
        }
        run.buffers[stream] = '';
      }
    }
  }

  /** Desactiva todos los proyectos (se usa al apagar el bridge). */
  stopAll() {
    for (const projectId of [...this.projects.keys()]) {
      this.deactivate(projectId);
    }
    // Red de seguridad: vacía cualquier ticket que hubiera quedado en la cola.
    this.limiter.clear();
  }
}

export default ProcessManager;

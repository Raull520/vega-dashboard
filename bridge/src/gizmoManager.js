/**
 * gizmoManager.js
 * ---------------------------------------------------------------------------
 * Responsabilidad: orquestar el ciclo de vida de "turnos" de trabajo del
 * agente Gizmo sobre uno o más módulos.
 *
 * Contexto clave: `opencode run` es headless. Un agente NO puede preguntar y
 * esperar dentro del mismo proceso. Por eso modelamos cada turno como UN
 * proceso independiente: el modelo termina su turno marcando la salida y el
 * bridge continúa la MISMA sesión (`--session <id>`) cuando el usuario
 * responde.
 *
 * Protocolo de marcadores en el texto del turno:
 *  - `[[VEGA_QUESTION]] ... [[/VEGA_QUESTION]]` → el turno espera una decisión.
 *  - `[[VEGA_DONE]] ... [[/VEGA_DONE]]`         → el turno terminó el módulo.
 *
 * Salida esperada de `opencode run --format json`: JSONL (un objeto JSON por
 * línea) con `type`, `timestamp`, `sessionID` y `part`. De `part.text` sale el
 * texto del turno; el resto de los tipos se ignora (solo se reenvían como log
 * las líneas que no parseen).
 *
 * Eventos emitidos:
 *  - 'module' { projectId, state, sessionId?, question?, summary?, error? }
 *  - 'log'    { projectId, stream, line, ts }
 */
import { EventEmitter } from 'node:events';
import { spawnCommand } from './spawnCommand.js';

// Comando base de OpenCode. Se puede sobreescribir con la variable OPENCODE_BIN.
const OPENCODE_BIN = process.env.OPENCODE_BIN || 'opencode';

/** Estados posibles de un worker de Gizmo. */
export const GIZMO_STATE = Object.freeze({
  QUEUED: 'queued',
  WORKING: 'working',
  AWAITING: 'awaiting',
  DONE: 'done',
  ERROR: 'error'
});

// Aviso de una sola línea: en headless no existe la herramienta `question`.
const CHAT_PREAMBLE = 'IMPORTANTE: en este entorno NO hay interfaz interactiva y la herramienta "question" NO está disponible: hacé tus preguntas como texto normal y terminá tu turno, que yo te respondo en el próximo mensaje.';

// Marcadores que el agente inserta en el texto de su turno.
const QUESTION_OPEN = '[[VEGA_QUESTION]]';
const QUESTION_CLOSE = '[[/VEGA_QUESTION]]';
const DONE_OPEN = '[[VEGA_DONE]]';
const DONE_CLOSE = '[[/VEGA_DONE]]';

/**
 * Extrae el contenido entre un marcador de apertura y uno de cierre, usando la
 * ÚLTIMA aparición (por si el modelo repite el bloque). Devuelve `null` si el
 * marcador no está presente.
 *
 * @param {string} text
 * @param {string} open
 * @param {string} close
 * @returns {string|null}
 */
function extractBetween(text, open, close) {
  if (!text) {
    return null;
  }
  const end = text.lastIndexOf(close);
  if (end < 0) {
    return null;
  }
  const start = text.lastIndexOf(open, end);
  if (start < 0) {
    return null;
  }
  return text.slice(start + open.length, end);
}

export class GizmoManager extends EventEmitter {
  /**
   * @param {object} [options]
   * @param {typeof spawnCommand} [options.spawnFn] Función de spawn inyectable.
   *   Por defecto usa el spawn real; los tests pasan una falsa para inspeccionar
   *   los argumentos sin lanzar procesos de verdad.
   */
  constructor({ spawnFn = spawnCommand } = {}) {
    super();
    this.spawnFn = spawnFn;
    /**
     * Mapa projectId -> worker.
     * @type {Map<string, {
     *   projectId: string,
     *   cwd: string,
     *   name: string,
     *   status: string,
     *   sessionId: string|null,
     *   question: string|null,
     *   summary: string|null,
     *   error: string|null,
     *   run: null | {
     *     child: import('node:child_process').ChildProcess|null,
     *     buffer: string,
     *     stderrBuffer: string,
     *     stopping: boolean,
     *     turnText: string
     *   }
     * }>}
     */
    this.workers = new Map();
  }

  /**
   * Arranca el trabajo de Gizmo sobre una lista de objetivos. Por cada objetivo
   * crea un worker en estado `queued`, lo emite y lanza el primer turno.
   *
   * Un projectId que ya está trabajando se ignora (evita turnos duplicados).
   *
   * @param {Array<{ projectId: string, cwd: string, name?: string }>} targets
   */
  start(targets = []) {
    if (!Array.isArray(targets)) {
      return { ok: false, error: 'targets must be an array' };
    }

    for (const target of targets) {
      const { projectId, cwd, name } = target || {};
      if (!projectId || !cwd) {
        continue;
      }

      const existing = this.workers.get(projectId);
      if (
        existing &&
        (existing.status === GIZMO_STATE.WORKING || existing.status === GIZMO_STATE.QUEUED)
      ) {
        // Ya hay un turno en curso para este módulo: no lo duplicamos.
        continue;
      }

      const worker = {
        projectId,
        cwd,
        name: name || projectId,
        status: GIZMO_STATE.QUEUED,
        sessionId: null,
        question: null,
        summary: null,
        error: null,
        run: null
      };
      this.workers.set(projectId, worker);
      this.emit('module', { projectId, state: worker.status });

      // Primer turno: instrucción inicial, sin sesión previa.
      this.#launch(worker, this.#buildInstruction(worker.name), null);
    }

    return { ok: true };
  }

  /**
   * Responde una pregunta pendiente y continúa la MISMA sesión.
   * Solo se permite si el worker está en `awaiting` y ya tenemos un sessionId.
   *
   * @param {string} projectId
   * @param {string} answer
   */
  answer(projectId, answer) {
    const worker = this.workers.get(projectId);
    if (!worker) {
      return { ok: false, error: `Module ${projectId} is not tracked` };
    }
    if (worker.status !== GIZMO_STATE.AWAITING) {
      return { ok: false, error: `Module ${projectId} is not awaiting an answer` };
    }
    if (!worker.sessionId) {
      return { ok: false, error: `Module ${projectId} has no session to continue` };
    }
    if (typeof answer !== 'string' || answer.trim() === '') {
      return { ok: false, error: 'answer is required' };
    }

    // Relanzamos el mismo turno con `--session` y la respuesta del usuario.
    this.#launch(worker, answer, worker.sessionId);
    return { ok: true };
  }

  /**
   * Punto de entrada conversacional: reusa la maquinaria de workers y sesiones
   * para mandar un mensaje de chat a un objetivo (proyecto o módulo).
   *
   * A diferencia de `start` (que arranca una instrucción de trabajo), `chat`
   * acepta mensajes libres y permite continuar la MISMA sesión turno a turno,
   * así Gizmo puede actuar como asistente interactivo. Solo bloquea si el
   * worker está `working` o `queued`.
   *
   * @param {string} targetId
   * @param {{ cwd?: string, name?: string, message?: string }} [options]
   */
  chat(targetId, { cwd, name, message } = {}) {
    if (!targetId || !cwd) {
      return { ok: false, error: 'targetId and cwd are required' };
    }

    let worker = this.workers.get(targetId);
    if (!worker) {
      worker = {
        projectId: targetId,
        cwd,
        name: name || targetId,
        // Un worker de chat nace `idle`: listo para el primer mensaje.
        status: 'idle',
        sessionId: null,
        question: null,
        summary: null,
        error: null,
        run: null
      };
      this.workers.set(targetId, worker);
      this.emit('module', { projectId: targetId, state: worker.status });
    } else {
      worker.cwd = cwd;
      worker.name = name || worker.name;
    }

    if (worker.status === GIZMO_STATE.WORKING || worker.status === GIZMO_STATE.QUEUED) {
      return { ok: false, error: 'Gizmo is busy on this target' };
    }

    // Texto del turno: si no hay mensaje, un empujón mínimo.
    const text = typeof message === 'string' && message.trim() !== '' ? message : 'Empezá.';
    // En el PRIMER turno (sin sesión) avisamos que no hay pregunta interactiva.
    const composed = worker.sessionId ? text : CHAT_PREAMBLE + ' ' + text;

    this.#launch(worker, composed, worker.sessionId);
    return { ok: true };
  }

  /**
   * Detiene el worker de un módulo: mata el proceso (best-effort) y lo deja en
   * `done`. Devuelve `{ ok: false }` si el módulo no existe.
   *
   * @param {string} projectId
   */
  stop(projectId) {
    const worker = this.workers.get(projectId);
    if (!worker) {
      return { ok: false, error: `Module ${projectId} is not tracked` };
    }

    if (worker.run) {
      worker.run.stopping = true;
      try {
        worker.run.child?.kill();
      } catch {
        // El proceso ya había terminado; no hay nada que matar.
      }
    }

    worker.status = GIZMO_STATE.DONE;
    worker.question = null;
    worker.run = null;
    this.emit('module', { projectId, state: worker.status });
    return { ok: true };
  }

  /** Detiene todos los workers (se usa al apagar el bridge). */
  stopAll() {
    for (const projectId of [...this.workers.keys()]) {
      this.stop(projectId);
    }
  }

  /**
   * Devuelve el estado actual de un módulo (o `null` si no está registrado).
   * @param {string} projectId
   */
  getStatus(projectId) {
    const worker = this.workers.get(projectId);
    if (!worker) {
      return null;
    }
    return {
      projectId,
      state: worker.status,
      sessionId: worker.sessionId || undefined,
      question: worker.question || undefined,
      summary: worker.summary || undefined,
      error: worker.error || undefined
    };
  }

  /**
   * Lanza un turno de `opencode run` para el worker.
   *
   * @param {object} worker
   * @param {string} message Mensaje del turno.
   * @param {string|null} sessionId Sesión a continuar (null = nueva).
   */
  #launch(worker, message, sessionId) {
    // Estado por turno: texto acumulado y buffer de la línea parcial.
    const run = {
      child: null,
      buffer: '',
      stderrBuffer: '',
      stopping: false,
      turnText: ''
    };
    worker.run = run;
    worker.status = GIZMO_STATE.WORKING;
    worker.question = null;
    worker.error = null;
    this.emit('module', {
      projectId: worker.projectId,
      state: worker.status,
      sessionId: worker.sessionId || undefined
    });

    // Armamos los argumentos:
    // run --agent gizmo --format json [--session <id>] "<mensaje>"
    const args = ['run', '--agent', 'gizmo', '--format', 'json'];
    if (sessionId) {
      args.push('--session', sessionId);
    }
    args.push(message);

    let child;
    try {
      child = this.spawnFn({ command: OPENCODE_BIN, args, cwd: worker.cwd });
    } catch (err) {
      worker.run = null;
      worker.status = GIZMO_STATE.ERROR;
      worker.error = err.message;
      this.emit('module', {
        projectId: worker.projectId,
        state: worker.status,
        error: worker.error
      });
      return;
    }

    run.child = child;

    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk) => this.#handleStdout(worker, chunk));
    child.stderr?.on('data', (chunk) => this.#handleStderr(worker, chunk));

    // Si el proceso no se pudo lanzar (por ejemplo, `opencode` no existe).
    child.on('error', (err) => {
      worker.run = null;
      worker.status = GIZMO_STATE.ERROR;
      worker.error = err.message;
      this.emit('module', {
        projectId: worker.projectId,
        state: worker.status,
        error: worker.error
      });
    });

    child.on('exit', (code, signal) => {
      this.#handleExit(worker, code, signal);
    });
  }

  /**
   * Buffers de stdout: acumula y parte por líneas completas. El JSONL llega
   * fragmentado, así que la última línea parcial se queda en el buffer.
   */
  #handleStdout(worker, chunk) {
    const run = worker.run;
    if (!run) {
      return;
    }
    const combined = run.buffer + chunk;
    const lines = combined.split(/\r?\n/);
    run.buffer = lines.pop() ?? '';
    for (const line of lines) {
      this.#handleLine(worker, line);
    }
  }

  /**
   * Procesa una línea de stdout: intenta parsearla como JSON. Si parsea, extrae
   * lo que nos interesa; si no, la reenvía como log (nunca lanza).
   */
  #handleLine(worker, line) {
    const run = worker.run;
    if (!run || line.trim() === '') {
      return;
    }

    let event;
    try {
      event = JSON.parse(line);
    } catch {
      // No era JSON: lo mostramos tal cual como log.
      this.emit('log', {
        projectId: worker.projectId,
        stream: 'gizmo',
        line,
        ts: Date.now()
      });
      return;
    }

    if (!event || typeof event !== 'object') {
      this.emit('log', {
        projectId: worker.projectId,
        stream: 'gizmo',
        line,
        ts: Date.now()
      });
      return;
    }

    // Capturamos el sessionID la primera vez que aparece.
    if (event.sessionID && !worker.sessionId) {
      worker.sessionId = event.sessionID;
    }

    // Solo nos interesa el texto del turno; el resto de los tipos se ignora.
    if (event.type === 'text' && typeof event.part?.text === 'string') {
      run.turnText += event.part.text;
      for (const textLine of event.part.text.split(/\r?\n/)) {
        if (textLine === '') {
          continue;
        }
        this.emit('log', {
          projectId: worker.projectId,
          stream: 'gizmo',
          line: textLine,
          ts: Date.now()
        });
      }
    }
  }

  /** Buffers de stderr: cada línea se emite como log con stream 'stderr'. */
  #handleStderr(worker, chunk) {
    const run = worker.run;
    if (!run) {
      return;
    }
    const combined = run.stderrBuffer + chunk;
    const lines = combined.split(/\r?\n/);
    run.stderrBuffer = lines.pop() ?? '';
    for (const line of lines) {
      if (line.trim() === '') {
        continue;
      }
      this.emit('log', {
        projectId: worker.projectId,
        stream: 'stderr',
        line,
        ts: Date.now()
      });
    }
  }

  /**
   * Al terminar el turno: si lo detuvimos nosotros, queda `done`. Si no,
   * inspecciona el texto acumulado en busca de marcadores para decidir el
   * estado final (`awaiting`, `done` o `error`).
   */
  #handleExit(worker, code, signal) {
    const run = worker.run;
    if (!run) {
      return;
    }

    // Emitimos cualquier resto que haya quedado en los buffers.
    if (run.buffer) {
      const remaining = run.buffer;
      run.buffer = '';
      this.#handleLine(worker, remaining);
    }
    if (run.stderrBuffer) {
      const remaining = run.stderrBuffer;
      run.stderrBuffer = '';
      if (remaining.trim() !== '') {
        this.emit('log', {
          projectId: worker.projectId,
          stream: 'stderr',
          line: remaining,
          ts: Date.now()
        });
      }
    }

    const text = run.turnText;
    worker.run = null;

    // Turno detenido a propósito: no hay marcadores que interpretar.
    if (run.stopping) {
      worker.status = GIZMO_STATE.DONE;
      worker.question = null;
      this.emit('module', { projectId: worker.projectId, state: worker.status });
      return;
    }

    const question = extractBetween(text, QUESTION_OPEN, QUESTION_CLOSE);
    const summary = extractBetween(text, DONE_OPEN, DONE_CLOSE);

    if (question !== null) {
      worker.status = GIZMO_STATE.AWAITING;
      worker.question = question.trim();
      this.emit('module', {
        projectId: worker.projectId,
        state: worker.status,
        sessionId: worker.sessionId || undefined,
        question: worker.question
      });
      return;
    }

    if (summary !== null) {
      worker.status = GIZMO_STATE.DONE;
      worker.summary = summary.trim();
      this.emit('module', {
        projectId: worker.projectId,
        state: worker.status,
        sessionId: worker.sessionId || undefined,
        summary: worker.summary
      });
      return;
    }

    // Sin marcadores: el turno terminó. Si el proceso falló y no hubo texto,
    // lo reportamos como error.
    if (code !== 0 && !text) {
      worker.status = GIZMO_STATE.ERROR;
      worker.error = `opencode exit ${code}`;
    } else {
      worker.status = GIZMO_STATE.DONE;
    }
    this.emit('module', {
      projectId: worker.projectId,
      state: worker.status,
      sessionId: worker.sessionId || undefined,
      error: worker.error || undefined
    });
  }

  /**
   * Instrucción inicial (español) que se envía como PRIMER mensaje del turno.
   * Explica el protocolo de marcadores: no hay interfaz interactiva ni la
   * herramienta `question`.
   */
  #buildInstruction(name) {
    // OJO: la instrucción va en UNA SOLA LÍNEA a propósito. En Windows el
    // proceso se lanza con `cmd.exe /c`, y un salto de línea dentro del
    // argumento CORTA el comando: todo lo que sigue se pierde. Verificado con
    // spawnCommand.js (una instrucción multilínea llegaba truncada al primer
    // salto). Por eso unimos con espacios en lugar de '\n'.
    return [
      `Estás trabajando en el módulo "${name}" (su carpeta es el directorio actual).`,
      'Seguí TODAS tus reglas habituales: respetá el AGENTS.md del módulo, priorizá las tareas FAILED_TESTING antes que las PENDING, pedí permiso antes de tocar Gruntfile/callservices/index, subí la versión del package.json cuando corresponda, trabajá una tarea a la vez y NO hagas commit ni push.',
      'IMPORTANTE: en este entorno NO hay interfaz interactiva y la herramienta "question" NO está disponible.',
      'Cada vez que necesites una decisión mía, terminá tu turno con exactamente: [[VEGA_QUESTION]] <tu pregunta, con las opciones si aplica> [[/VEGA_QUESTION]] y detenete; te respondo en el próximo mensaje.',
      'Cuando termines el trabajo de este módulo (o no queden tareas), terminá con: [[VEGA_DONE]] <resumen corto> [[/VEGA_DONE]]'
    ].join(' ');
  }
}

export default GizmoManager;

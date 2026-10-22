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
 * texto del turno; las partes `reasoning` y `tool` se emiten como stream
 * `thought` (bloque colapsable "Pensamiento") y una tool que falla agrega una
 * línea VISIBLE `system` (ver `gizmoParts.js`). Las líneas que no parsean se
 * reenvían como log.
 *
 * Reporte de errores: un turno que termina sin texto ni marcador, un exit
 * no-cero, un spawn/child fallido o un objetivo ocupado dejan una línea
 * visible (`stream: 'system'`) además del estado `error`.
 *
 * Eventos emitidos:
 *  - 'module'   { projectId, state, sessionId?, question?, summary?, error? }
 *  - 'log'      { projectId, stream, line, ts }
 *  - 'subagent' { targetId, key, sessionId, description, subagentType, model,
 *                 status, start, end, output }
 */
import { EventEmitter } from 'node:events';
import { promises as fs, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnCommand, killProcessTree, commandLineFits, STDIN_MESSAGE_CHARS } from './spawnCommand.js';
import { scanProjects, slugifyPath } from './scanner.js';
import { fetchGizmoTasksDetailed } from './gizmo.js';
import { writeAttachments, cleanupFiles } from './attachments.js';
import { getModelChoice, setModelChoice } from './moduleModels.js';
import { createRunLimiter } from './runLimiter.js';
import { thoughtLineForPart, toolErrorLine, subagentFromPart } from './gizmoParts.js';

// Comando base de OpenCode. Se puede sobreescribir con la variable OPENCODE_BIN.
const OPENCODE_BIN = process.env.OPENCODE_BIN || 'opencode';

// ---------------------------------------------------------------------------
// Modelo y variante efectivos del agente Gizmo (solo lectura, nunca tokens).
//
// Por qué acá y no en la salida del proceso: verificado que el JSONL de
// `opencode run --format json` emite `step_start`, `text`, `tool_use`,
// `reasoning` (con `--thinking`) y `step_finish`; su `part` NO trae
// `modelID`/`providerID`/`model`. Como el
// modelo no viaja por el stream, lo resolvemos estáticamente desde la
// configuración de opencode y lo adjuntamos a cada evento `module`.
//
// Precedencia (env > agente > frontmatter > config global > agente por defecto):
//   1. Variables `VEGA_GIZMO_MODEL` / `VEGA_GIZMO_VARIANT`.
//   2. `agent.<VEGA_GIZMO_AGENT= vega-gizmo>.model` / `.variant` en opencode.json.
//   3. Frontmatter de `~/.config/opencode/agent/vega-gizmo.md` (auto-sincronizado).
//   4. `model` / `variant` de nivel superior del config.
//   5. `model` del `default_agent` (para el modelo) y `default` (variante).
// La variante cae a `default` cuando hay modelo pero ninguna la fija, que es lo
// que usa opencode para un agente sin variante configurada.
// ---------------------------------------------------------------------------

// Caché en memoria: el config no cambia en caliente durante la vida del bridge.
let gizmoModelCache = null;

/**
 * Quita comentarios `//` y `/* *\/` y comas finales de un JSONC sin romper los
 * strings (por ejemplo URLs que contienen `//`). Parser tolerante y mínimo.
 */
function stripJsonComments(text) {
  let out = '';
  let inString = false;
  let inLineComment = false;
  let inBlockComment = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false;
        out += ch;
      }
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inString) {
      out += ch;
      if (ch === '\\') {
        out += next ?? '';
        i++;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === '/' && next === '/') {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
      continue;
    }
    out += ch;
  }
  return out.replace(/,\s*([}\]])/g, '$1');
}

/** Lee y parsea un archivo JSON/JSONC. Devuelve `null` si no existe o falla. */
function readJsonConfigSync(filePath) {
  try {
    return JSON.parse(stripJsonComments(readFileSync(filePath, 'utf8')));
  } catch {
    return null;
  }
}

/**
 * Extrae `model` y `variant` del frontmatter YAML de un archivo de agente.
 * Devuelve un objeto vacío si no hay frontmatter o los campos.
 */
function readAgentFrontmatterSync(filePath) {
  try {
    const raw = readFileSync(filePath, 'utf8');
    const frontmatter = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!frontmatter) {
      return {};
    }
    const model = frontmatter[1].match(/^\s*model:\s*["']?([^"'\r\n]+?)["']?\s*$/m);
    const variant = frontmatter[1].match(/^\s*variant:\s*["']?([^"'\r\n]+?)["']?\s*$/m);
    return {
      model: model ? model[1].trim() : undefined,
      variant: variant ? variant[1].trim() : undefined
    };
  } catch {
    return {};
  }
}

/** Devuelve el primer string no vacío de la lista (o `''`). */
function firstString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim() !== '') {
      return value.trim();
    }
  }
  return '';
}

/**
 * Resuelve (y cachea) el modelo y la variante que usará el agente Gizmo. Solo
 * lee configuración local; nunca registra ni devuelve tokens ni credenciales.
 */
function getGizmoModel() {
  if (gizmoModelCache) {
    return gizmoModelCache;
  }
  const configDir = path.join(os.homedir(), '.config', 'opencode');
  const configs = [
    readJsonConfigSync(path.join(configDir, 'opencode.json')),
    readJsonConfigSync(path.join(configDir, 'opencode.jsonc'))
  ].filter(Boolean);

  const agentName = process.env.VEGA_GIZMO_AGENT || 'vega-gizmo';
  const findAgent = (name) => {
    if (!name) {
      return {};
    }
    for (const config of configs) {
      const agent = config?.agent?.[name];
      if (agent) {
        return agent;
      }
    }
    return {};
  };

  const agentCfg = findAgent(agentName);
  const frontmatter = readAgentFrontmatterSync(path.join(configDir, 'agent', `${agentName}.md`));
  const defaultAgentName = firstString(...configs.map((config) => config.default_agent));
  const defaultAgentCfg = findAgent(defaultAgentName);

  const model = firstString(
    process.env.VEGA_GIZMO_MODEL,
    agentCfg.model,
    frontmatter.model,
    ...configs.map((config) => config.model),
    defaultAgentCfg.model
  );
  const variant = firstString(
    process.env.VEGA_GIZMO_VARIANT,
    agentCfg.variant,
    frontmatter.variant,
    ...configs.map((config) => config.variant),
    // Si el agente Gizmo no fija variante, usamos la del agente por defecto
    // (p. ej. el orquestador de gentle-ai), que es la IA configurada.
    defaultAgentCfg.variant,
    model ? 'default' : ''
  );

  gizmoModelCache = { model, variant };
  return gizmoModelCache;
}

/**
 * Arma el valor de `--model` para `opencode run`.
 *
 * En opencode v2 la variante NO es un flag propio (`--variant` no existe): va
 * EMBEBIDA en el valor del modelo con `#`, tal como lo documenta su ayuda:
 * `--model, -m string  Model to use in the format provider/model#variant`.
 * Pasarla como `--variant` hacía que el proceso muriera con "Unrecognized flag:
 * --variant in command opencode run" (exit 1) y ningún turno podía arrancar.
 *
 * Sin variante devuelve el modelo solo, así opencode usa el default del modelo.
 *
 * @param {string} [model] Id `provider/model`.
 * @param {string} [variant] Variante del modelo (high/low/max/default…).
 * @returns {string} El valor para `--model`, o `''` si no hay modelo.
 */
export function buildModelArg(model, variant) {
  const cleanModel = typeof model === 'string' ? model.trim() : '';
  if (!cleanModel) {
    return '';
  }
  const cleanVariant = typeof variant === 'string' ? variant.trim() : '';
  return cleanVariant ? `${cleanModel}#${cleanVariant}` : cleanModel;
}

/** Estados posibles de un worker de Gizmo. */
export const GIZMO_STATE = Object.freeze({
  QUEUED: 'queued',
  WORKING: 'working',
  AWAITING: 'awaiting',
  DONE: 'done',
  ERROR: 'error'
});

// Objetivo virtual del chat PRINCIPAL de Vega. Es el único objetivo que corre
// como orquestador (`gentle-orchestrator`) con el contexto de Gizmo inyectado en
// el primer turno de cada sesión. Los proyectos de módulo siguen usando el agente
// `vega-gizmo` sin cambios.
export const MAIN_CHAT_TARGET = '__gizmo__';

/**
 * Resuelve el agente de un chat según el objetivo: el orquestador de Gentle-ai
 * para el chat principal (`__gizmo__`) y `vega-gizmo` para los módulos.
 * Se puede sobreescribir con `VEGA_MAIN_CHAT_AGENT` / `VEGA_GIZMO_AGENT`.
 */
function resolveChatAgent(targetId) {
  if (targetId === MAIN_CHAT_TARGET) {
    return process.env.VEGA_MAIN_CHAT_AGENT || 'gentle-orchestrator';
  }
  return process.env.VEGA_GIZMO_AGENT || 'vega-gizmo';
}

// Aviso de una sola línea: en headless no existe la herramienta `question`.
const CHAT_PREAMBLE = 'IMPORTANTE: en este entorno NO hay interfaz interactiva y la herramienta "question" NO está disponible: hacé tus preguntas como texto normal y terminá tu turno, que yo te respondo en el próximo mensaje.';

// Aviso de arranque de la consola de un MÓDULO que NO viene de una tarea (por
// ejemplo, abierto desde "Módulos sin tareas"). Es una sesión de trabajo
// INDEPENDIENTE: le pedimos explícitamente que NO se ponga a consultar/revisar
// tareas de Acme ni a ofrecer módulos, salvo que el usuario lo pida. Así
// intuye que lo que hacemos es una tarea puntual NO asignada.
const MODULE_CHAT_PREAMBLE = CHAT_PREAMBLE + ' Estás en una sesión de trabajo INDEPENDIENTE sobre este módulo (su carpeta es tu directorio actual): NO consultes ni revises tareas de Acme, ni ofrezcas módulos, salvo que el usuario te lo pida explícitamente. Tratá lo que te pida como una tarea puntual NO asignada y trabajá directo sobre este módulo.';

// Marcadores que el agente inserta en el texto de su turno.
const QUESTION_OPEN = '[[VEGA_QUESTION]]';
const QUESTION_CLOSE = '[[/VEGA_QUESTION]]';
const DONE_OPEN = '[[VEGA_DONE]]';
const DONE_CLOSE = '[[/VEGA_DONE]]';
// El chat de Gizmo usa este marcador para pedir que se arranquen workers.
const WORK_OPEN = '[[VEGA_WORK]]';
const WORK_CLOSE = '[[/VEGA_WORK]]';
// Un worker de MÓDULO avisa con este marcador qué tarea puntual de Acme está
// trabajando y cuándo la termina. Sirve para que el tablero Kanban del Gestor de
// tareas mueva las tarjetas de a UNA tarea, y EN VIVO (no al final del turno).
// El contenido es `<id> <working|done>`, por ejemplo `#4547 working`.
const TASK_OPEN = '[[VEGA_TASK]]';
const TASK_CLOSE = '[[/VEGA_TASK]]';

// ¿La línea pertenece al protocolo de marcadores? No se muestra en la charla.
function isProtocolLine(line) {
  return /\[\[\/?VEGA_/.test(line);
}

// Logs internos de opencode: son ruido de arranque, no errores del usuario.
// Se emiten como stream `debug` (oculto por defecto) en vez de stderr rojo.
const INTERNAL_LOG_RE = /^(timestamp=\S+\s+level=(INFO|DEBUG|TRACE)\b|\[skill-registry\])/;

/** Normaliza un nombre para matchear módulos por carpeta (CRM === crm). */
function normalizeName(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

/** Lista las subcarpetas directas de la ruta base (fallback de match). */
async function listModuleDirectories(basePath) {
  try {
    const entries = await fs.readdir(basePath, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => ({ name: entry.name, path: path.join(basePath, entry.name) }));
  } catch {
    return [];
  }
}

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

/**
 * Interpreta el CONTENIDO de un marcador de tarea: `<id> <estado>`. Estados
 * válidos: `working` (la empezó) y `done` (la terminó). El `#` del id es
 * opcional (`#4547` y `4547` valen igual).
 *
 * Devuelve `null` si el contenido no es un marcador de tarea válido: así un
 * bloque mal armado por el modelo no mueve ninguna tarjeta.
 *
 * @param {string} content
 * @returns {{ id: string, state: 'working'|'done' }|null}
 */
export function parseTaskMarker(content) {
  const match = /^\s*#?(\d+)\s+(working|done)\s*$/i.exec(content || '');
  if (!match) {
    return null;
  }
  return { id: match[1], state: match[2].toLowerCase() };
}

/**
 * Busca TODOS los marcadores de tarea COMPLETOS del texto, en orden, con la
 * posición donde termina cada uno.
 *
 * Los marcadores a medio emitir (abren pero todavía no cerraron) se IGNORAN a
 * propósito: el texto de opencode llega en chunks y el resto del bloque puede
 * estar en el próximo. Como el llamador solo avanza hasta el final del último
 * marcador completo, un bloque partido se interpreta cuando termina de llegar.
 *
 * @param {string} text
 * @returns {Array<{ id: string, state: 'working'|'done', end: number }>}
 */
export function extractTaskMarkers(text) {
  const found = [];
  if (!text) {
    return found;
  }
  // El regex se arma acá (y no una constante de módulo) para no arrastrar el
  // `lastIndex` entre llamadas.
  const re = new RegExp(
    `${escapeRegExp(TASK_OPEN)}([\\s\\S]*?)${escapeRegExp(TASK_CLOSE)}`,
    'g'
  );
  let match;
  while ((match = re.exec(text)) !== null) {
    const parsed = parseTaskMarker(match[1]);
    if (parsed) {
      found.push({ ...parsed, end: re.lastIndex });
    }
  }
  return found;
}

/** Escapa los caracteres especiales de un texto para usarlo dentro de un regex. */
function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export class GizmoManager extends EventEmitter {
  /**
   * @param {object} [options]
   * @param {typeof spawnCommand} [options.spawnFn] Función de spawn inyectable.
   *   Por defecto usa el spawn real; los tests pasan una falsa para inspeccionar
   *   los argumentos sin lanzar procesos de verdad.
   * @param {object} [options.limiter] Limitador de ejecuciones COMPARTIDO con el
   *   ProcessManager: gatea los turnos de Gizmo con el mismo presupuesto de
   *   procesos que los proyectos. Si no se inyecta uno, creamos uno SIN límite
   *   (comportamiento previo), para no gatear de más en usos aislados/tests.
   */
  constructor({ spawnFn = spawnCommand, limiter = null } = {}) {
    super();
    this.spawnFn = spawnFn;
    // Limitador compartido (cupos de proceso). `server.js` inyecta uno ÚNICO; si
    // no, `max: 0` = sin límite, que preserva el comportamiento previo.
    this.limiter = limiter || createRunLimiter({ max: 0 });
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
     *     turnText: string,
     *     tempFiles: string[],
     *     limited: boolean,
     *     released: boolean
     *   },
     *   pending: null | { cancel: () => boolean, position: () => number }
     * }>}
     */
    this.workers = new Map();

    // Cuando la cola compartida avanza (un cupo se libera o cambia el límite),
    // refrescamos la POSICIÓN en cola de los workers que siguen esperando, así
    // el proyecto muestra "En cola #1", "#2", ... siempre al día.
    if (typeof this.limiter.onChange === 'function') {
      this.limiter.onChange(() => this.#refreshQueuePositions());
    }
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
      const { projectId, cwd, name, tasks } = target || {};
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

      const modelInfo = this.#resolveWorkerModel(projectId);
      const worker = {
        projectId,
        cwd,
        name: name || projectId,
        // Un worker de trabajo edita un módulo; un worker de chat conversa.
        kind: 'worker',
        // Agente del turno: los workers de módulo usan `vega-gizmo`.
        agent: resolveChatAgent(projectId),
        status: GIZMO_STATE.QUEUED,
        sessionId: null,
        question: null,
        summary: null,
        error: null,
        tokens: 0,
        cost: 0,
        // Tarea de Acme que este worker reportó estar trabajando con el
        // marcador `[[VEGA_TASK]]`, y las que ya reportó terminadas. Los usa el
        // tablero Kanban para mover UNA tarjeta, no el módulo entero.
        // `doneTaskIds` se conserva si el worker se recrea para el mismo módulo,
        // así la columna "Lista" no se vacía al reiniciar el turno.
        taskId: null,
        taskState: null,
        doneTaskIds: existing?.doneTaskIds || [],
        // ¿El último turno lo detuvo el usuario? Distingue "Terminó" de
        // "Detenido" en el tablero, porque un worker detenido queda `done` SIN
        // resumen (igual que un turno que terminó sin emitir `[[VEGA_DONE]]`).
        aborted: false,
        // Modelo/variante del agente Gizmo, resueltos del config de opencode.
        model: modelInfo.model,
        variant: modelInfo.variant,
        run: null
      };
      this.workers.set(projectId, worker);
      this.emit('module', this.#modulePayload(worker));

      // Primer turno: instrucción inicial, sin sesión previa. Le pasamos las
      // tareas ya consultadas de ese módulo para que no las vuelva a buscar.
      this.#launch(worker, this.#buildInstruction(worker.name, tasks || []), null);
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
   * @param {{ cwd?: string, name?: string, message?: string, start?: boolean }} [options]
   */
  async chat(targetId, { cwd, name, message, start, attachments } = {}) {
    if (!targetId || !cwd) {
      return { ok: false, error: 'targetId and cwd are required' };
    }

    let worker = this.workers.get(targetId);
    if (!worker) {
      const modelInfo = this.#resolveWorkerModel(targetId);
      worker = {
        projectId: targetId,
        cwd,
        name: name || targetId,
        // Un worker de chat conversa con el usuario (no edita un módulo).
        kind: 'chat',
        // Agente por objetivo: orquestador para el principal, `vega-gizmo` para módulos.
        agent: resolveChatAgent(targetId),
        // Un worker de chat nace `idle`: listo para el primer mensaje.
        status: 'idle',
        sessionId: null,
        question: null,
        summary: null,
        error: null,
        tokens: 0,
        cost: 0,
        // Modelo/variante del agente Gizmo, resueltos del config de opencode.
        model: modelInfo.model,
        variant: modelInfo.variant,
        run: null
      };
      this.workers.set(targetId, worker);
      this.emit('module', this.#modulePayload(worker));
    } else {
      worker.cwd = cwd;
      worker.name = name || worker.name;
    }

    if (worker.status === GIZMO_STATE.WORKING || worker.status === GIZMO_STATE.QUEUED) {
      // Además del frame `error`, dejamos una línea visible en el chat para que
      // el rechazo no pase inadvertido.
      this.#emitSystemTo(targetId, '⚠ Gizmo está ocupado en este objetivo. Esperá a que termine el turno actual.');
      return { ok: false, error: 'Gizmo is busy on this target' };
    }

    // Adjuntos (imágenes): se escriben a temporales y se pasan con `--file`.
    let files = [];
    try {
      const prepared = await writeAttachments(attachments);
      if (!prepared.ok) {
        return prepared;
      }
      files = prepared.files;
    } catch (err) {
      return { ok: false, error: `Failed to prepare attachments: ${err.message}` };
    }

    // Texto del turno: si no hay mensaje, un empujón mínimo.
    const text = typeof message === 'string' && message.trim() !== '' ? message : 'Empezá.';
    const hasMessage = typeof message === 'string' && message.trim() !== '';
    let composed;
    if (targetId === MAIN_CHAT_TARGET) {
      if (worker.sessionId) {
        // Ya hay sesión: el contexto vive en la sesión, mandamos solo el texto.
        composed = text;
      } else {
        // Primer turno de la sesión (incluye después de un reset): inyectamos el
        // arranque del chat principal (orquestador + contexto de Gizmo).
        const startup = await this.#buildMainChatStartup(cwd);
        composed = hasMessage ? startup + ' ' + message : startup;
      }
    } else if (start) {
      // Arranque de la consola de un módulo: reencuadramos con la ruta base y el
      // protocolo para preguntar qué módulos trabajar y pedir los workers.
      composed = this.#buildChatStartup(cwd) + (hasMessage ? ' ' + message : '');
    } else if (worker.sessionId) {
      composed = text;
    } else {
      // En el PRIMER turno (sin sesión) avisamos que no hay pregunta interactiva
      // y que es una sesión de trabajo independiente (no viene de una tarea).
      composed = MODULE_CHAT_PREAMBLE + ' ' + text;
    }

    this.#launch(worker, composed, worker.sessionId, files);
    return { ok: true };
  }

  /**
   * Detiene el worker de un módulo: cancela su turno si todavía esperaba cupo,
   * mata el proceso en curso (best-effort) y lo deja en `done`. Devuelve
   * `{ ok: false }` si el módulo no existe.
   *
   * @param {string} projectId
   */
  stop(projectId) {
    const worker = this.workers.get(projectId);
    if (!worker) {
      return { ok: false, error: `Module ${projectId} is not tracked` };
    }

    // Si el turno todavía esperaba cupo, lo sacamos de la cola: no debe arrancar
    // después de que el usuario lo detuvo.
    this.#cancelPending(worker);

    if (worker.run) {
      worker.run.stopping = true;
      // Matamos el ÁRBOL (cmd.exe + opencode): un `child.kill()` solo mataría
      // el `cmd.exe` y dejaría el `opencode` huérfano corriendo.
      killProcessTree(worker.run.child);
    }

    // Un turno que estaba EN CURSO (o esperando cupo/decisión) no "terminó":
    // lo detuvo el usuario. Lo marcamos para que el tablero Kanban no muestre
    // "Terminó" cuando en realidad se abortó. Un worker que YA estaba `done` o
    // `error` conserva su final real: "Pasar a otro" no lo convierte en
    // detención (solo cierra el turno y el frontend descarta la tarjeta).
    if (
      worker.status === GIZMO_STATE.WORKING ||
      worker.status === GIZMO_STATE.QUEUED ||
      worker.status === GIZMO_STATE.AWAITING
    ) {
      worker.aborted = true;
    }

    worker.status = GIZMO_STATE.DONE;
    worker.question = null;
    worker.run = null;
    this.emit('module', this.#modulePayload(worker));
    return { ok: true };
  }

  /**
   * Empieza una conversación NUEVA para un objetivo: olvida la sesión de
   * opencode (el próximo turno crea una sesión limpia) y limpia pregunta,
   * resumen y error. Un turno en curso (`working`) se rechaza; un turno que solo
   * esperaba cupo (`queued`) se CANCELA y se resetea, así no arranca después.
   * Devuelve `{ ok: false }` solo si el objetivo está en curso.
   *
   * @param {string} targetId
   */
  reset(targetId) {
    const worker = this.workers.get(targetId);
    if (!worker) {
      // No hay nada que resetear todavía: el próximo turno nace limpio igual.
      return { ok: true };
    }
    // Un turno en curso no se puede resetear (no lo matamos acá).
    if (worker.status === GIZMO_STATE.WORKING) {
      return { ok: false, error: 'Gizmo is busy on this target' };
    }
    // Un turno que solo espera cupo se cancela: resetearlo lo abandona.
    this.#cancelPending(worker);
    worker.sessionId = null;
    worker.question = null;
    worker.summary = null;
    worker.error = null;
    worker.status = 'idle';
    this.emit('module', this.#modulePayload(worker));
    return { ok: true };
  }

  /**
   * Retoma una sesión de opencode ANTERIOR por id: el próximo turno la continúa
   * con `--session <id>`. Sirve para "volver" a una conversación pasada. Si el
   * worker de chat no existe todavía, lo crea (como `chat`).
   *
   * @param {string} targetId
   * @param {{ cwd?: string, name?: string, sessionId?: string }} [options]
   */
  setSession(targetId, { cwd, name, sessionId } = {}) {
    if (!targetId || !cwd) {
      return { ok: false, error: 'targetId and cwd are required' };
    }
    if (typeof sessionId !== 'string' || sessionId.trim() === '') {
      return { ok: false, error: 'sessionId is required' };
    }

    let worker = this.workers.get(targetId);
    if (!worker) {
      const modelInfo = this.#resolveWorkerModel(targetId);
      worker = {
        projectId: targetId,
        cwd,
        name: name || targetId,
        kind: 'chat',
        // Agente por objetivo: orquestador para el principal, `vega-gizmo` para módulos.
        agent: resolveChatAgent(targetId),
        status: 'idle',
        sessionId: null,
        question: null,
        summary: null,
        error: null,
        tokens: 0,
        cost: 0,
        model: modelInfo.model,
        variant: modelInfo.variant,
        run: null
      };
      this.workers.set(targetId, worker);
    } else {
      worker.cwd = cwd;
      worker.name = name || worker.name;
    }

    if (worker.status === GIZMO_STATE.WORKING || worker.status === GIZMO_STATE.QUEUED) {
      return { ok: false, error: 'Gizmo is busy on this target' };
    }

    worker.sessionId = sessionId.trim();
    worker.question = null;
    worker.summary = null;
    worker.error = null;
    worker.status = 'idle';
    this.emit('module', this.#modulePayload(worker, { sessionId: worker.sessionId }));
    return { ok: true };
  }

  /**
   * Cambia el modelo/variante de un objetivo (proyecto o chat). Persiste la
   * elección y, si el worker existe, la aplica desde el próximo turno. El modelo
   * se valida contra el catálogo; un `model` vacío vuelve al default del agente.
   */
  setModel(targetId, { model, variant } = {}) {
    const saved = setModelChoice(targetId, { model, variant });
    if (!saved.ok) {
      // Un rechazo no puede quedar en silencio: sin eco `gizmo:module` la
      // consola no cambia nada y parece que "Aplicar" no hizo nada. Lo dejamos
      // como línea visible en la conversación de ESE objetivo.
      if (typeof targetId === 'string' && targetId.trim() !== '') {
        this.#emitSystemTo(targetId, `⚠ No se pudo cambiar la IA: ${saved.error}`);
      }
      return saved;
    }

    // `null` (no ausente) para que el merge del cliente pueda limpiar el valor
    // viejo cuando se vuelve al default del agente.
    const choice = {
      model: saved.choice.model || null,
      variant: saved.choice.variant || null
    };
    const worker = this.workers.get(targetId);
    if (worker) {
      worker.model = choice.model;
      worker.variant = choice.variant;
      this.emit('module', this.#modulePayload(worker));
    } else {
      // Todavía no hay worker: nacen en el primer turno. La elección YA quedó
      // guardada y ese turno la va a usar; confirmamos igual para que el
      // selector muestre lo aplicado sin esperar a que haya un proceso.
      this.emit('module', { projectId: targetId, ...choice });
    }
    return { ok: true, choice: saved.choice };
  }

  /** Detiene todos los workers (se usa al apagar el bridge). */
  stopAll() {
    for (const projectId of [...this.workers.keys()]) {
      this.stop(projectId);
    }
  }

  /** Modelo/variante por defecto (el configurado en gentle-ai para el agente). */
  getDefaultModel() {
    return getGizmoModel();
  }

  /**
   * Resuelve nombres de módulo (tal como los nombra Gizmo en el chat) contra
   * las carpetas REALES que hay bajo la ruta base. El match es normalizado
   * (minúsculas, sin separadores): `MOVILNET-SELLER` matchea `movilnet-seller`.
   *
   * Devuelve `{ targets, missing }`: `targets` son los objetivos listos para
   * `start` y `missing` los nombres para los que no se encontró carpeta (nunca
   * inventamos una ruta).
   *
   * @param {string[]} names
   * @param {string} basePath
   */
  async resolveTargets(names, basePath) {
    const requested = Array.isArray(names) ? names : [];

    // Preferimos los proyectos detectados (traen `kind` y flags) y caemos a las
    // carpetas crudas si el módulo no tiene marcadores de proyecto.
    let projects = [];
    try {
      projects = (await scanProjects(basePath)).projects;
    } catch {
      projects = [];
    }
    const byNormalized = new Map();
    for (const project of projects) {
      byNormalized.set(normalizeName(project.name), project);
    }

    let directories = null;
    const targets = [];
    const missing = [];
    for (const name of requested) {
      const found = byNormalized.get(normalizeName(name));
      if (found) {
        targets.push({
          projectId: found.id,
          cwd: found.path,
          name: found.name,
          kind: found.kind,
          hasPackageJson: found.hasPackageJson,
          hasGit: found.hasGit
        });
        continue;
      }
      if (!directories) {
        directories = await listModuleDirectories(basePath);
      }
      const dir = directories.find((entry) => normalizeName(entry.name) === normalizeName(name));
      if (dir) {
        targets.push({
          projectId: slugifyPath(dir.path),
          cwd: dir.path,
          name: dir.name,
          kind: 'unknown',
          hasPackageJson: false,
          hasGit: false
        });
      } else {
        missing.push(name);
      }
    }
    return { targets, missing };
  }

  /**
   * Arranca workers a partir de NOMBRES de módulo (los que el usuario elige en
   * las opciones del chat). Resuelve cada nombre contra la ruta base, avisa por
   * el chat qué arrancó y qué no encontró, y emite `targets` para que el
   * frontend levante los proyectos correspondientes.
   *
   * @param {string[]} names
   * @param {string} basePath
   * @param {{ chatId?: string }} [options]
   */
  async startByName(names, basePath, { chatId = '__gizmo__' } = {}) {
    const clean = (Array.isArray(names) ? names : [])
      .map((name) => String(name).trim())
      .filter(Boolean);
    if (clean.length === 0 || !basePath) {
      return { ok: false, error: 'names and basePath are required' };
    }

    let resolved;
    try {
      resolved = await this.resolveTargets(clean, basePath);
    } catch (err) {
      return { ok: false, error: err.message };
    }

    const { targets, missing } = resolved;

    // Buscamos las tareas UNA sola vez y se las repartimos a cada worker por
    // módulo: así cada worker arranca sabiendo qué hacer y no re-consulta la
    // lista (ahorra un proceso por módulo).
    const tasksByModule = await this.#collectTasksByModule();
    const targetsWithTasks = targets.map((target) => ({
      ...target,
      tasks: tasksByModule.get(normalizeName(target.name)) || []
    }));

    if (missing.length > 0) {
      this.#emitSystemTo(chatId, `No encontré carpeta para: ${missing.join(', ')}. No los arranco.`);
    }
    if (targetsWithTasks.length > 0) {
      // Avisamos al frontend qué módulos se resolvieron, así muestra sus proyectos.
      this.emit('targets', { targets });
      this.#emitSystemTo(
        chatId,
        `Arrancando ${targetsWithTasks.length} worker(s): ${targetsWithTasks
          .map((target) => {
            const ids = (target.tasks || [])
              .map((task) => (task?.id ? `#${task.id}` : null))
              .filter(Boolean)
              .join(', ');
            return ids ? `${target.name} (${ids})` : target.name;
          })
          .join(', ')}.`
      );
      this.start(targetsWithTasks);
    }
    return { ok: true, targets, missing };
  }

  /**
   * Arma un mapa `nombre-normalizado-de-módulo -> tareas crudas` a partir de las
   * tareas pendientes de todos los entornos. Best-effort: si la consulta falla,
   * devuelve un mapa vacío y cada worker buscará sus tareas por su cuenta.
   */
  async #collectTasksByModule() {
    const byModule = new Map();
    try {
      const detailed = await fetchGizmoTasksDetailed();
      for (const env of detailed.environments || []) {
        if (!env?.ok || !Array.isArray(env.tasks)) {
          continue;
        }
        for (const task of env.tasks) {
          const moduleName = task?.module?.name;
          if (!moduleName) {
            continue;
          }
          const key = normalizeName(moduleName);
          if (!byModule.has(key)) {
            byModule.set(key, []);
          }
          byModule.get(key).push(task);
        }
      }
    } catch {
      // Best-effort.
    }
    return byModule;
  }

  /**
   * Instrucción de arranque del chat de Gizmo (UNA línea: en Windows `cmd.exe`
   * corta el argumento en el primer salto de línea). Le da la ruta base, el
   * protocolo de preguntas y el marcador `[[VEGA_WORK]]`.
   */
  #buildChatStartup(basePath) {
    return [
      CHAT_PREAMBLE,
      `Estás en la conversación con el usuario dentro de Vega. La carpeta base del workspace es "${basePath}": cada módulo es una de sus subcarpetas.`,
      'Consultá las tareas pendientes como siempre y resumilas en tu respuesta. El usuario elige qué módulos trabajar con los BOTONES que Vega muestra debajo de la conversación, así que NO le pidas que te responda por texto.',
      'Si igual te responde por texto con módulos, terminá tu turno con exactamente esto: [[VEGA_WORK]] <nombres exactos de las carpetas de los módulos elegidos, separados por coma> [[/VEGA_WORK]] y detenete; Vega arranca un worker por módulo.',
      'No uses la herramienta question.'
    ].join(' ');
  }

  /**
   * Arranque del chat PRINCIPAL (objetivo `__gizmo__`). Es UNA sola línea (en
   * Windows `cmd.exe` corta el argumento en el primer salto): posiciona al
   * modelo como el orquestador de Gentle-ai con el contexto de Gizmo inyectado
   * y le da el protocolo headless de marcadores. El resumen de tareas es
   * best-effort: si la consulta falla, se omite sin romper el turno.
   */
  async #buildMainChatStartup(basePath) {
    const parts = [
      `Sos el chat principal de Vega y actuás como el orquestador de Gentle-ai. Tu directorio de trabajo es la ruta base "${basePath}" y cada subcarpeta es un módulo.`,
      'Ves el bosque completo: podés leer y editar archivos en cualquier módulo cuando haga falta.',
      'Contexto de Gizmo SIEMPRE presente: los módulos son apps Angular 2 beta; cada uno tiene su propio AGENTS.md que debés respetar; pedí permiso antes de tocar Gruntfile, callservices o index; subí la versión del package.json del módulo antes de cada cambio salvo que ya haya una versión pendiente; y trabajá una tarea a la vez.',
      'REGLA DURA: NUNCA ejecutes git add, commit, push, rebase ni reset --hard sin un pedido explícito del usuario.',
      'Protocolo headless: no existe la herramienta question; para pedir una decisión terminá tu turno con [[VEGA_QUESTION]] <tu pregunta, con las opciones SIEMPRE como lista numerada (1., 2., ...) dentro del bloque> [[/VEGA_QUESTION]] y detenete; para terminar, con [[VEGA_DONE]] <resumen corto> [[/VEGA_DONE]].',
      'El trabajo por módulo se arranca con los botones de la UI; si el usuario te lo pide por texto, terminá tu turno con [[VEGA_WORK]] <nombres exactos de las carpetas, separados por coma> [[/VEGA_WORK]] y detenete.'
    ];

    const summary = await this.#buildTasksSummary();
    if (summary) {
      parts.push(summary);
    }
    return parts.join(' ');
  }

  /**
   * Resumen best-effort de tareas pendientes (del entorno APP, con el conteo por
   * módulo) para sembrarlo en el arranque del chat principal. Nunca lanza: si la
   * consulta falla o falta configuración, devuelve una cadena vacía.
   */
  async #buildTasksSummary() {
    let detailed;
    try {
      detailed = await fetchGizmoTasksDetailed();
    } catch {
      return '';
    }
    const lines = [];
    for (const env of detailed?.environments || []) {
      if (!env?.ok || !Array.isArray(env.tasks)) {
        continue;
      }
      const counts = new Map();
      for (const task of env.tasks) {
        const moduleName = task?.module?.name;
        if (!moduleName) {
          continue;
        }
        const key = normalizeName(moduleName);
        const entry = counts.get(key) || { name: moduleName, count: 0 };
        entry.count += 1;
        counts.set(key, entry);
      }
      if (counts.size === 0) {
        lines.push(`${env.name}: sin tareas pendientes`);
        continue;
      }
      const detail = [...counts.values()]
        .map((entry) => `${entry.name} (${entry.count})`)
        .join(', ');
      lines.push(`${env.name}: ${env.tasks.length} tarea(s) — ${detail}`);
    }
    if (lines.length === 0) {
      return '';
    }
    return `Tareas pendientes ahora (best-effort): ${lines.join(' | ')}.`;
  }

  /** Emite una línea de sistema para un objetivo (separada de la salida del modelo). */
  #emitSystemTo(projectId, line) {
    this.emit('log', {
      projectId,
      stream: 'system',
      line,
      ts: Date.now()
    });
  }

  /** Atajo: emite una línea de sistema para el worker dado. */
  #emitSystem(worker, line) {
    this.#emitSystemTo(worker.projectId, line);
  }

  /**
   * Payload base de un evento `module`, con el modelo y la variante del agente
   * Gizmo para que el proyecto muestre qué motor usa esa consola. `model` y
   * `variant` van SIEMPRE (null si están vacíos), igual que
   * question/summary/error: si se omitieran, el merge del cliente conservaría
   * la elección vieja y volver al default del agente no se vería.
   */
  #modulePayload(worker, extra = {}) {
    return {
      projectId: worker.projectId,
      state: worker.status,
      model: worker.model || null,
      variant: worker.variant || null,
      // Posición 1-based en la cola FIFO COMPARTIDA: solo si el worker espera
      // cupo (`pending`). Los proyectos la muestran como "En cola #N".
      queuePosition: worker.pending?.position?.() || undefined,
      // Estos tres van SIEMPRE (null si están vacíos) para que el frontend pueda
      // limpiarlos: si se omitieran, el merge del cliente conservaría el valor
      // viejo y una pregunta/resumen/error quedaría pegado en el proyecto.
      question: worker.question || null,
      summary: worker.summary || null,
      error: worker.error || null,
      // Tarea de Acme en curso y las ya terminadas: el tablero Kanban mueve
      // tarjetas de TAREA, no el módulo entero. Van SIEMPRE (igual que
      // question/summary/error) para que el frontend pueda limpiarlas.
      taskId: worker.taskId || null,
      taskState: worker.taskState || null,
      doneTaskIds: Array.isArray(worker.doneTaskIds) ? [...worker.doneTaskIds] : [],
      // ¿Lo detuvo el usuario? Va siempre (como question/summary/error) para que
      // el frontend pueda limpiarlo cuando arranca un turno nuevo.
      aborted: worker.aborted === true,
      ...extra
    };
  }

  /**
   * Resuelve y arranca los workers pedidos por Gizmo desde el chat. Avisa por
   * el chat cuando un nombre no matchea ninguna carpeta.
   */
  async #handleWorkRequest(worker, namesText) {
    const names = String(namesText)
      .split(/[,\n]/)
      .map((value) => value.trim())
      .filter(Boolean);
    if (names.length === 0) {
      this.#emitSystem(worker, 'Gizmo pidió trabajar módulos, pero no indicó ninguno.');
      return;
    }
    await this.startByName(names, worker.cwd, { chatId: worker.projectId });
  }

  /**
   * Modelo/variante con el que nace un worker: la elección guardada para ese
   * objetivo si existe, si no el default del agente Gizmo.
   */
  #resolveWorkerModel(targetId) {
    const saved = getModelChoice(targetId);
    if (saved && saved.model) {
      return { model: saved.model, variant: saved.variant || '' };
    }
    return getGizmoModel();
  }

  /**
   * Lanza un turno de `opencode run` para el worker, sujeto al limitador de
   * cupos COMPARTIDO con los proyectos.
   *
   * Si hay cupo, el turno arranca ya y el worker pasa a `working`. Si NO hay
   * cupo, el worker PERMANECE en `queued` (no pasa a `working` hasta que le toque
   * un cupo) y arranca solo cuando otro turno libera el suyo. `stop`/`reset`
   * cancelan el ticket pendiente para que un worker detenido no arranque después.
   *
   * @param {object} worker
   * @param {string} message Mensaje del turno.
   * @param {string|null} sessionId Sesión a continuar (null = nueva).
   * @param {string[]} [files] Rutas temporales de adjuntos (se borran al salir).
   */
  #launch(worker, message, sessionId, files = []) {
    // Estado por turno: texto acumulado y buffer de la línea parcial. `limited`
    // marca que el turno ocupa un cupo del limitador; `released` evita liberarlo
    // dos veces si el proceso emite 'error' y 'exit'.
    const run = {
      child: null,
      buffer: '',
      stderrBuffer: '',
      stopping: false,
      turnText: '',
      // Hasta dónde de `turnText` ya buscamos marcadores de tarea. Se avanza solo
      // hasta el final del último marcador COMPLETO, así un bloque partido entre
      // dos chunks se interpreta cuando termina de llegar una sola vez.
      taskScanAt: 0,
      tempFiles: files,
      // Texto largo que viaja por stdin (null = el mensaje va como argumento).
      stdinText: null,
      limited: false,
      released: false
    };
    worker.question = null;
    worker.summary = null;
    worker.error = null;
    // Un turno NUEVO limpia la marca de "detenido": el turno anterior ya no manda.
    worker.aborted = false;

    // Armamos los argumentos. IMPORTANTE (orden): `--file` es un array "greedy"
    // en el parser de opencode: consume lo que sigue hasta el próximo flag. Por
    // eso los `--file` van ANTES de `--session`/`--format` y el mensaje queda al
    // final, detrás de un flag.
    // run --agent <agente> [--model <provider/model#variante>] [--file <p>...] [--session <id>] --thinking --format json "<mensaje>"
    // El agente es POR WORKER: orquestador para el chat principal, `vega-gizmo` para módulos.
    // La variante va EMBEBIDA en `--model` (con `#`), nunca como `--variant`: ese
    // flag no existe en opencode v2 y hacía morir el turno con "Unrecognized flag".
    let args = ['run', '--agent', worker.agent || 'vega-gizmo'];
    const modelArg = buildModelArg(worker.model, worker.variant);
    if (modelArg) {
      args.push('--model', modelArg);
    }
    for (const filePath of files) {
      args.push('--file', filePath);
    }
    if (sessionId) {
      args.push('--session', sessionId);
    }
    args.push('--thinking', '--format', 'json');

    // Mensajes muy largos (respuestas de servicios, JSON) viajan por STDIN en
    // vez de la línea de comandos: cmd.exe corta cerca de los 8191 caracteres.
    // `opencode run` lee stdin completo cuando no es una TTY y lo suma al
    // mensaje del turno.
    if (message) {
      const withMessage = [...args, message];
      if (message.length > STDIN_MESSAGE_CHARS || !commandLineFits(OPENCODE_BIN, withMessage)) {
        run.stdinText = message;
        this.#emitSystem(worker, 'Mensaje muy largo: se envió completo de forma segura.');
      } else {
        args = withMessage;
      }
    }

    // Gate del cupo: el limitador llama a `#startTurn` ya (si hay lugar) o cuando
    // se libere un cupo (si el worker queda esperando en la cola FIFO).
    const { started, cancel, position } = this.limiter.enqueue(() => {
      run.limited = true;
      this.#startTurn(worker, run, args);
    });

    if (started) {
      // El limitador ya ejecutó `#startTurn`: el worker quedó `working`.
      return;
    }

    // Sin cupo: el worker permanece visible en `queued` (el mismo estado que ya
    // usaba) hasta que el limitador lo arranque. Guardamos el ticket (con su
    // posición) para cancelarlo o para mostrar en qué lugar de la cola está.
    worker.run = null;
    worker.status = GIZMO_STATE.QUEUED;
    worker.pending = { cancel, position };
    this.emit('module', this.#modulePayload(worker, { sessionId: worker.sessionId || undefined }));
  }

  /**
   * Arranca de verdad un turno: marca el worker `working`, lanza `opencode run`
   * y engancha sus eventos. Lo llama el limitador (ver `#launch`). Libera el
   * cupo en TODAS las salidas (spawn fallido, error del proceso o exit), así un
   * turno muerto no deja el cupo ocupado.
   */
  #startTurn(worker, run, args) {
    worker.pending = null;
    worker.run = run;
    worker.status = GIZMO_STATE.WORKING;
    this.emit('module', this.#modulePayload(worker, { sessionId: worker.sessionId || undefined }));

    let child;
    try {
      child = this.spawnFn({ command: OPENCODE_BIN, args, cwd: worker.cwd, stdinText: run.stdinText });
    } catch (err) {
      worker.run = null;
      worker.status = GIZMO_STATE.ERROR;
      worker.error = err.message;
      this.#emitSystem(worker, `⚠ No pude lanzar opencode: ${err.message}`);
      this.emit('module', this.#modulePayload(worker, { error: worker.error }));
      cleanupFiles(run.tempFiles || []);
      this.#releaseRun(run);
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
      this.#emitSystem(worker, `⚠ Falló el proceso de opencode: ${err.message}`);
      this.emit('module', this.#modulePayload(worker, { error: worker.error }));
      cleanupFiles(run.tempFiles || []);
      this.#releaseRun(run);
    });

    child.on('exit', (code, signal) => {
      this.#handleExit(worker, code, signal)
        .catch((err) => {
          this.#emitSystem(worker, `Error procesando el turno: ${err.message}`);
        })
        .finally(() => {
          // Los adjuntos temporales se borran al terminar el turno.
          cleanupFiles(run.tempFiles || []);
          // El cupo se libera SIEMPRE al terminar, aunque el worker se haya
          // detenido o borrado: así el próximo de la cola puede arrancar.
          this.#releaseRun(run);
        });
    });
  }

  /**
   * Reemite el payload de los workers que siguen esperando cupo para refrescar
   * su POSICIÓN en la cola FIFO compartida (cambia cuando otro turno arranca).
   */
  #refreshQueuePositions() {
    for (const worker of this.workers.values()) {
      if (worker.pending) {
        this.emit('module', this.#modulePayload(worker));
      }
    }
  }

  /** Libera el cupo del limitador que ocupó un turno (una sola vez). */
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
   * Cancela el ticket de un turno que todavía espera cupo (FIFO). No toca un
   * turno ya arrancado (`cancel()` devuelve `false`). Se llama al detener o
   * resetear para que un worker en `queued` no arranque después.
   */
  #cancelPending(worker) {
    if (worker.pending) {
      try {
        worker.pending.cancel();
      } catch {
        // La cola ya lo había arrancado; no hay nada que cancelar.
      }
      worker.pending = null;
    }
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

    // Texto del turno: se acumula para interpretar los marcadores y se emite
    // línea por línea como charla (`gizmo`).
    if (event.type === 'text' && typeof event.part?.text === 'string') {
      run.turnText += event.part.text;
      // Los marcadores de tarea se interpretan ACÁ y no al final del turno: el
      // tablero Kanban tiene que moverse mientras el agente trabaja.
      this.#scanTaskMarkers(worker, run);
      for (const textLine of event.part.text.split(/\r?\n/)) {
        // El protocolo de marcadores no se muestra en la conversación.
        if (textLine === '' || isProtocolLine(textLine)) {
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

    // Razonamiento y tool calls del camino JSON: se emiten como `thought` para
    // que el chat los agrupe en el bloque colapsable "Pensamiento". El `part`
    // del evento `text` vive en `event.part`; lo mismo aplica acá, con
    // `event.part ?? event` por robustez ante variantes del emisor.
    // `--thinking` hace que el stream JSON incluya las parts `reasoning`; sin él
    // opencode solo emite `text`/`tool_use`/`step_*` y el razonamiento no llega.
    if (event.type === 'reasoning' || event.type === 'tool_use' || event.type === 'tool') {
      const part = event.part ?? event;
      const thoughtLine = thoughtLineForPart(part);
      if (thoughtLine) {
        this.emit('log', {
          projectId: worker.projectId,
          stream: 'thought',
          line: thoughtLine,
          ts: Date.now()
        });
      }
      // Una tool que FALLÓ no debe quedar oculta en el bloque colapsable: se
      // reporta ADEMÁS con una línea visible de sistema.
      const errorLine = toolErrorLine(part);
      if (errorLine) {
        this.#emitSystem(worker, errorLine);
      }
      // Delegaciones a subagentes (tool `task`): se emite un evento estructurado
      // en CADA actualización de estado (running → completed/error), y el
      // frontend hace upsert por `key`. No reemplaza la línea `thought` de arriba.
      const subagent = subagentFromPart(part, worker.projectId);
      if (subagent) {
        this.emit('subagent', subagent);
      }
    }

    // Uso de tokens y costo: opencode los reporta en cada `step_finish`
    // (`part.tokens.total` es el contexto del paso y `part.cost` el costo del
    // paso). Los acumulamos para mostrarlos en el proyecto.
    if (event.type === 'step_finish' && event.part) {
      this.#updateUsage(worker, event.part);
    }
  }

  /**
   * Busca marcadores de tarea NUEVOS en el texto acumulado del turno y actualiza
   * la tarea activa del worker. `working` la marca como en curso; `done` la pasa
   * a la lista de terminadas. Cada cambio se emite por `module` (lo consume el
   * tablero Kanban) y deja una línea `system` visible en la consola del módulo.
   */
  #scanTaskMarkers(worker, run) {
    const markers = extractTaskMarkers(run.turnText.slice(run.taskScanAt));
    if (markers.length === 0) {
      return;
    }

    // Solo avanzamos hasta el final del último marcador COMPLETO: lo que quede
    // después puede ser otro bloque a medio llegar.
    run.taskScanAt += markers[markers.length - 1].end;

    for (const marker of markers) {
      if (marker.state === 'working') {
        // Evita repetir el aviso si el modelo re-emite el mismo marcador.
        if (worker.taskId === marker.id && worker.taskState === 'working') {
          continue;
        }
        worker.taskId = marker.id;
        worker.taskState = 'working';
        this.#emitSystem(worker, `▶ Tarea #${marker.id} en curso.`);
      } else {
        if (!Array.isArray(worker.doneTaskIds)) {
          worker.doneTaskIds = [];
        }
        if (!worker.doneTaskIds.includes(marker.id)) {
          worker.doneTaskIds.push(marker.id);
        }
        worker.taskId = null;
        worker.taskState = null;
        this.#emitSystem(worker, `✔ Tarea #${marker.id} terminada.`);
      }
      this.emit('module', this.#modulePayload(worker));
    }
  }

  /**
   * Actualiza el uso del worker con un `part` de `step_finish` y avisa por
   * `module` para que el frontend refresque los números.
   */
  #updateUsage(worker, part) {
    const total = Number(part?.tokens?.total);
    const cost = Number(part?.cost);
    if (Number.isFinite(total)) {
      worker.tokens = total;
    }
    if (Number.isFinite(cost)) {
      worker.cost = (Number(worker.cost) || 0) + cost;
    }
    this.emit('module', this.#modulePayload(worker, { usage: this.#usageOf(worker) }));
  }

  /** Arma el objeto de uso (`tokens`, `cost`, `percent`) del worker. */
  #usageOf(worker) {
    const tokens = Number(worker.tokens) || 0;
    const cost = Number(worker.cost) || 0;
    // Ventana de contexto para el porcentaje. Configurable por entorno.
    const window = Number(process.env.VEGA_CONTEXT_WINDOW) || 1000000;
    const percent = window > 0 ? Math.round((tokens / window) * 1000) / 10 : 0;
    return { tokens, cost, percent };
  }

  /**
   * Buffers de stderr. Los logs internos de opencode (arranque, nivel INFO...)
   * se emiten como `debug` para que la consola no los muestre como errores; el
   * resto sigue siendo `stderr` (rojo).
   */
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
        stream: INTERNAL_LOG_RE.test(line) ? 'debug' : 'stderr',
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
  async #handleExit(worker, code, signal) {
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
      this.emit('module', this.#modulePayload(worker));
      return;
    }

    const question = extractBetween(text, QUESTION_OPEN, QUESTION_CLOSE);
    const summary = extractBetween(text, DONE_OPEN, DONE_CLOSE);
    const work = extractBetween(text, WORK_OPEN, WORK_CLOSE);

    if (question !== null) {
      worker.status = GIZMO_STATE.AWAITING;
      worker.question = question.trim();
      this.emit('module', this.#modulePayload(worker, {
        sessionId: worker.sessionId || undefined,
        question: worker.question
      }));
      return;
    }

    // El chat de Gizmo pidió arrancar workers: resolvemos los nombres contra la
    // ruta base y lanzamos uno por módulo.
    if (work !== null && worker.kind === 'chat') {
      await this.#handleWorkRequest(worker, work);
      worker.status = GIZMO_STATE.DONE;
      this.emit('module', this.#modulePayload(worker, { sessionId: worker.sessionId || undefined }));
      return;
    }

    if (summary !== null) {
      worker.status = GIZMO_STATE.DONE;
      worker.summary = summary.trim();
      this.emit('module', this.#modulePayload(worker, {
        sessionId: worker.sessionId || undefined,
        summary: worker.summary
      }));
      return;
    }

    // Sin marcadores de finalización (question/done/work): el turno terminó.
    // Nunca lo dejamos en silencio: un exit no-cero o una respuesta vacía se
    // reportan como error VISIBLE en el chat, además del estado `error`.
    const hasText = text.trim() !== '';
    if (code !== 0) {
      worker.status = GIZMO_STATE.ERROR;
      worker.error = `opencode exit ${code}`;
      this.#emitSystem(worker, `⚠ El turno terminó con error (exit ${code}).`);
    } else if (!hasText) {
      // Exit 0 pero sin texto ni marcador: el modelo no respondió (por ejemplo,
      // solo razonó y llamó tools). No puede quedar en silencio.
      worker.status = GIZMO_STATE.ERROR;
      worker.error = 'El modelo terminó sin responder';
      this.#emitSystem(worker, '⚠ El modelo terminó sin responder. Revisá la sesión o reintentá.');
    } else {
      worker.status = GIZMO_STATE.DONE;
    }
    this.emit('module', this.#modulePayload(worker, {
      sessionId: worker.sessionId || undefined
    }));
  }

  /**
   * Instrucción inicial (español) que se envía como PRIMER mensaje del turno.
   * Explica el protocolo de marcadores: no hay interfaz interactiva ni la
   * herramienta `question`.
   */
  #buildInstruction(name, tasks = []) {
    // OJO: la instrucción va en UNA SOLA LÍNEA a propósito. En Windows el
    // proceso se lanza con `cmd.exe /c`, y un salto de línea dentro del
    // argumento CORTA el comando: todo lo que sigue se pierde. Verificado con
    // spawnCommand.js (una instrucción multilínea llegaba truncada al primer
    // salto). Por eso unimos con espacios en lugar de '\n'.
    const parts = [
      `Estás trabajando en el módulo "${name}" (su carpeta es el directorio actual).`
    ];

    // Si ya tenemos las tareas del módulo (las buscó el chat principal), se las
    // pasamos para que NO vuelva a consultarlas: ahorra un proceso por módulo.
    if (Array.isArray(tasks) && tasks.length > 0) {
      const summary = tasks
        .map((task) => {
          const id = task?.id ? `#${task.id}` : '#?';
          const status = task?.status || 'PENDING';
          const description = task?.description || task?.title || 'sin descripción';
          const date = task?.task_estimated_resolution_date
            ? ` (entrega ${task.task_estimated_resolution_date})`
            : '';
          return `${id} [${status}] ${description}${date}`;
        })
        .join(' | ');
      parts.push(
        `Estas son las tareas pendientes de ESTE módulo, YA consultadas (NO vuelvas a pedir la lista ni a buscar tareas): ${summary}. Empezá por las FAILED_TESTING y luego por la de entrega más próxima.`
      );
    }

    parts.push(
      'Seguí TODAS tus reglas habituales: respetá el AGENTS.md del módulo, priorizá las tareas FAILED_TESTING antes que las PENDING, pedí permiso antes de tocar Gruntfile/callservices/index, subí la versión del package.json cuando corresponda, trabajá una tarea a la vez y NO hagas commit ni push.',
      'IMPORTANTE: en este entorno NO hay interfaz interactiva y la herramienta "question" NO está disponible.',
      'Cada vez que necesites una decisión mía, terminá tu turno con exactamente: [[VEGA_QUESTION]] <tu pregunta> [[/VEGA_QUESTION]] y detenete; las opciones van SIEMPRE como lista numerada (1., 2., ...) DENTRO del bloque, así Vega las muestra como botones; te respondo en el próximo mensaje.',
      'Avisá QUÉ TAREA puntual estás trabajando, en el momento en que pasa, con estos dos marcadores (son para el tablero Kanban de Vega): cuando EMPEZÁS una tarea escribí en su propia línea [[VEGA_TASK]] #<id> working [[/VEGA_TASK]], y cuando la TERMINÁS escribí [[VEGA_TASK]] #<id> done [[/VEGA_TASK]]. Mandalos SIEMPRE, uno por cada cambio de tarea, apenas ocurre (no al final del turno).',
      'Cuando termines el trabajo de este módulo (o no queden tareas), terminá con: [[VEGA_DONE]] <resumen corto> [[/VEGA_DONE]]'
    );

    return parts.join(' ');
  }
}

export default GizmoManager;

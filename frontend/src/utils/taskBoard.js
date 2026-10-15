/**
 * taskBoard.js
 * ---------------------------------------------------------------------------
 * Responsabilidad: armar las columnas del tablero Kanban del panel "Gestor de
 * tareas" a partir de las tareas de Acme y del estado de los workers de
 * Gizmo. Es lógica PURA (sin Vue ni DOM): el componente solo se ocupa de
 * dibujar, y esto se puede testear con `node`.
 *
 * La regla central: las tarjetas son TAREAS de Acme, y su columna sale de
 * la tarea que el worker avisó que está trabajando con el marcador
 * `[[VEGA_TASK]]`. NUNCA se infiere del texto libre del modelo.
 *
 * Una tarea está "en curso" solo si su worker está ACTIVO (`queued`, `working` o
 * `awaiting`). Un worker detenido (`done`) o fallado (`error`) puede conservar el
 * `taskId` de la tarea que estaba haciendo, así que el estado del worker manda:
 * sin eso, la tarea quedaría pegada en "En curso".
 */
import { normalizeModuleKey } from './moduleKey.js';
import { taskStatusLabel } from './taskLabels.js';

// Columnas del tablero, en orden. La columna "Error" se agrega al final SOLO si
// hay errores: una columna vacía permanente desperdicia ancho y no aporta nada.
export const BOARD_COLUMNS = [
  { id: 'pending', label: 'Pendiente' },
  { id: 'failed', label: 'Prueba fallida' },
  { id: 'working', label: 'En curso' },
  { id: 'awaiting', label: 'Esperando decisión' },
  { id: 'done', label: 'Lista' }
];

// Estados del worker que representan trabajo en curso (ni terminado ni fallado).
const ACTIVE_STATES = new Set(['queued', 'working', 'awaiting']);

// Texto de cada estado del worker, en español.
export const WORKER_STATE_LABELS = {
  queued: 'En cola',
  working: 'Trabajando',
  awaiting: 'Esperando tu decisión',
  done: 'Listo',
  error: 'Error'
};

// Tope de tarjetas por columna antes de ofrecer "Mostrar más": con un backlog
// grande renderizar todo de una congela la UI (ver AGENTS.md §10.4).
export const COLUMN_PAGE = 30;

/**
 * Indexa los workers por el nombre NORMALIZADO de su módulo. Así la misma
 * carpeta queda asociada a sus tareas sin importar el casing de cada fuente
 * (Acme devuelve los módulos en MAYÚSCULAS, la carpeta del html en
 * minúsculas).
 *
 * @param {Array<object>} workItems
 * @returns {Map<string, object>}
 */
export function indexWorkersByModule(workItems = []) {
  const map = new Map();
  for (const item of workItems) {
    if (!item) {
      continue;
    }
    map.set(normalizeModuleKey(item.name || item.projectId), item);
  }
  return map;
}

/**
 * Arma el tablero completo: cada columna con sus tarjetas ya resueltas y
 * paginadas.
 *
 * Las tarjetas de TAREA salen de `environments` y su columna depende del worker
 * de su módulo. Además hay tres tarjetas de MÓDULO, para lo único que una tarea
 * no puede expresar: un error, el resumen de un módulo terminado, y el caso en
 * que el agente no avisó qué tarea hace (ahí se dice explícitamente en vez de
 * inventar una tarea).
 *
 * @param {object} input
 * @param {Array<object>} [input.workItems] Workers de Gizmo (`gizmoWorkItems`).
 * @param {Array<object>} [input.environments] Entornos `ok` con sus módulos/tareas.
 * @param {Set<string>} [input.dismissedWorkIds] Workers `done` que el usuario ya pasó de largo.
 * @param {Record<string, number>} [input.expanded] Cuántas tarjetas extra se pidieron por columna.
 * @param {number} [input.pageSize] Tope de tarjetas por columna.
 * @returns {Array<{ id: string, label: string, total: number, hasMore: boolean, cards: Array<object> }>}
 */
export function buildBoard({
  workItems = [],
  environments = [],
  dismissedWorkIds = new Set(),
  expanded = {},
  pageSize = COLUMN_PAGE
} = {}) {
  const buckets = { pending: [], failed: [], working: [], awaiting: [], done: [], error: [] };
  const workersByKey = indexWorkersByModule(workItems);

  // 1) Una tarjeta por TAREA de Acme.
  for (const env of Array.isArray(environments) ? environments : []) {
    for (const mod of Array.isArray(env?.modules) ? env.modules : []) {
      if (!mod?.name) {
        continue;
      }
      const moduleKey = normalizeModuleKey(mod.name);
      const worker = workersByKey.get(moduleKey) || null;
      const doneIds = new Set((worker?.doneTaskIds || []).map(String));
      const activeId = worker?.taskId ? String(worker.taskId) : null;

      for (const task of Array.isArray(mod.tasks) ? mod.tasks : []) {
        const id = task?.id === null || task?.id === undefined ? '' : String(task.id);
        if (!id) {
          continue;
        }

        const card = {
          key: `task|${env.name}|${moduleKey}|${id}`,
          kind: 'task',
          id,
          module: mod.name,
          moduleKey,
          environment: env.name,
          description: task.description || 'Sin descripción',
          statusLabel: taskStatusLabel(task.status),
          isFailed: task.status === 'FAILED_TESTING',
          date: task.date || null,
          worker
        };

        if (doneIds.has(id)) {
          // El agente ya avisó que la terminó con el marcador `done`.
          buckets.done.push(card);
        } else if (activeId === id && ACTIVE_STATES.has(worker?.state)) {
          // Es la tarea que el agente avisó que está trabajando AHORA, y el
          // worker está ACTIVO de verdad.
          //
          // La guarda del estado es imprescindible: `stop()` deja el worker en
          // `done` SIN limpiar `worker.taskId`, y un turno que falla lo deja en
          // `error`. Mirando solo el id, esa tarea quedaría pegada en "En curso"
          // para siempre (y con un error, además duplicada en la columna Error).
          // Si el worker no está activo, la tarea vuelve a su columna por estado:
          // no se terminó, así que sigue pendiente.
          buckets[worker.state === 'awaiting' ? 'awaiting' : 'working'].push(card);
        } else {
          buckets[card.isFailed ? 'failed' : 'pending'].push(card);
        }
      }
    }
  }

  // 2) Tarjetas de MÓDULO (lo que una tarea no puede expresar).
  for (const item of Array.isArray(workItems) ? workItems : []) {
    if (!item) {
      continue;
    }
    const moduleKey = normalizeModuleKey(item.name || item.projectId);

    if (item.state === 'error') {
      buckets.error.push({
        key: `module|error|${item.projectId}`,
        kind: 'error',
        module: item.name,
        moduleKey,
        error: item.error || 'Ocurrió un error en este módulo.',
        worker: item
      });
      continue;
    }

    if (item.state === 'done') {
      if (!dismissedWorkIds.has(item.projectId)) {
        buckets.done.push({
          key: `module|done|${item.projectId}`,
          kind: 'summary',
          module: item.name,
          moduleKey,
          summary: item.summary || null,
          // Distingue "Terminó" de "Detenido": un worker detenido queda `done`
          // sin resumen, igual que un turno que terminó sin emitir VEGA_DONE.
          aborted: item.aborted === true,
          worker: item
        });
      }
      continue;
    }

    if (!ACTIVE_STATES.has(item.state)) {
      continue;
    }

    // El módulo está trabajando, pero el marcador no llegó: NO inventamos una
    // tarea. Mostramos una tarjeta de módulo que dice que no está identificada.
    const activeColumn = item.state === 'awaiting' ? 'awaiting' : 'working';
    const hasActiveTask = buckets[activeColumn].some((card) => card.moduleKey === moduleKey);
    if (hasActiveTask) {
      continue;
    }
    buckets[activeColumn].push({
      key: `module|${activeColumn}|${item.projectId}`,
      kind: 'unknown',
      module: item.name,
      moduleKey,
      stateLabel: WORKER_STATE_LABELS[item.state] || item.state,
      worker: item
    });
  }

  // Orden estable dentro de cada columna: por módulo y después por id.
  for (const list of Object.values(buckets)) {
    list.sort(
      (a, b) =>
        String(a.module || '').localeCompare(String(b.module || '')) ||
        String(a.id || '').localeCompare(String(b.id || ''))
    );
  }

  const defs = [...BOARD_COLUMNS];
  if (buckets.error.length > 0) {
    defs.push({ id: 'error', label: 'Error' });
  }

  return defs.map((def) => {
    const cards = buckets[def.id];
    const limit = pageSize + (Number(expanded?.[def.id]) || 0);
    return {
      ...def,
      total: cards.length,
      hasMore: cards.length > limit,
      cards: cards.slice(0, limit)
    };
  });
}

export default buildBoard;

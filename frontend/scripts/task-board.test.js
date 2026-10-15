/**
 * task-board.test.js
 * ---------------------------------------------------------------------------
 * Verifica la lógica PURA del tablero Kanban del panel "Gestor de tareas"
 * (`frontend/src/utils/taskBoard.js`): qué tarjeta cae en qué columna.
 *
 * Lo importante que fijan estos tests:
 *  - Las tarjetas son TAREAS (con descripción, módulo y estado).
 *  - Las tarjetas se mueven de a UNA: el resto de las tareas del módulo NO se
 *    mueve cuando el módulo arranca.
 *  - Si el agente no avisó qué tarea hace, el tablero NO inventa una tarea.
 *
 * No toca Vue ni el DOM ni la red.
 *
 * Uso: `node scripts/task-board.test.js`
 */
import assert from 'node:assert/strict';

import { buildBoard } from '../src/utils/taskBoard.js';

// Contadores simples para el resumen final.
let passed = 0;
let failed = 0;

/** Ejecuta un paso del test y reporta PASS/FAIL sin frenar los siguientes. */
function step(label, fn) {
  try {
    fn();
    passed += 1;
    console.log(`PASS  ${label}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL  ${label}`);
    console.log(`      ${err.message}`);
  }
}

/** Atajo: la columna pedida del tablero. */
function column(board, id) {
  return board.find((col) => col.id === id);
}

/** Atajo: los ids de las tarjetas de TAREA de una columna. */
function taskIds(board, id) {
  return column(board, id)
    .cards.filter((card) => card.kind === 'task')
    .map((card) => card.id);
}

/** Igual que `taskIds` pero ordenado: para verificar PRESENCIA sin acoplarse al orden. */
function sortedTaskIds(board, id) {
  return [...taskIds(board, id)].sort();
}

// Entorno con dos módulos: uno con dos tareas (una fallida) y otro con una.
const ENVIRONMENTS = [
  {
    name: 'APP',
    ok: true,
    modules: [
      {
        name: 'PROJECT-CLIENT',
        tasks: [
          { id: 4547, status: 'PENDING', description: 'Arreglar el login' },
          { id: 4548, status: 'FAILED_TESTING', description: 'Corregir el reporte' }
        ]
      },
      {
        name: 'CRM',
        tasks: [{ id: 900, status: 'PENDING', description: 'Alta de contacto' }]
      }
    ]
  }
];

console.log('=== task-board test: columnas del tablero Kanban ===\n');

// --- Contenido de una tarjeta de tarea ------------------------------------
step('la tarjeta de tarea trae descripción, módulo y estado en español', () => {
  const board = buildBoard({ environments: ENVIRONMENTS });
  const card = column(board, 'pending').cards.find((entry) => entry.id === '4547');
  assert.equal(card.description, 'Arreglar el login');
  assert.equal(card.module, 'PROJECT-CLIENT');
  assert.equal(card.statusLabel, 'Pendiente');
  assert.equal(card.isFailed, false);
});

step('FAILED_TESTING se marca como prueba fallida', () => {
  const board = buildBoard({ environments: ENVIRONMENTS });
  const card = column(board, 'failed').cards.find((entry) => entry.id === '4548');
  assert.equal(card.statusLabel, 'Prueba fallida');
  assert.equal(card.isFailed, true);
  assert.equal(card.description, 'Corregir el reporte');
});

step('una tarea sin descripción no queda vacía', () => {
  const board = buildBoard({
    environments: [{ name: 'APP', ok: true, modules: [{ name: 'X', tasks: [{ id: 1, status: 'PENDING' }] }] }]
  });
  assert.equal(column(board, 'pending').cards[0].description, 'Sin descripción');
});

// --- Columnas por defecto -------------------------------------------------
step('PENDING va a Pendiente y FAILED_TESTING a Prueba fallida', () => {
  const board = buildBoard({ environments: ENVIRONMENTS });
  assert.deepEqual(sortedTaskIds(board, 'pending'), ['4547', '900']);
  assert.deepEqual(sortedTaskIds(board, 'failed'), ['4548']);
});

step('dentro de una columna ordena por módulo y después por id', () => {
  const board = buildBoard({ environments: ENVIRONMENTS });
  // CRM va antes que PROJECT-CLIENT, sin importar los ids.
  assert.deepEqual(taskIds(board, 'pending'), ['900', '4547']);
});

step('sin errores NO aparece la columna Error', () => {
  const board = buildBoard({ environments: ENVIRONMENTS });
  assert.equal(column(board, 'error'), undefined);
  assert.deepEqual(
    board.map((col) => col.id),
    ['pending', 'failed', 'working', 'awaiting', 'done']
  );
});

// --- Movimiento POR TAREA (la regla central) ------------------------------
step('S3: la tarea avisada va a En curso y las OTRAS quedan donde estaban', () => {
  const board = buildBoard({
    environments: ENVIRONMENTS,
    workItems: [{ projectId: 'p1', name: 'project-client', state: 'working', taskId: '4548' }]
  });
  // Solo la 4548 se movió: la 4547 sigue pendiente.
  assert.deepEqual(taskIds(board, 'working'), ['4548']);
  assert.deepEqual(sortedTaskIds(board, 'pending'), ['4547', '900']);
  assert.deepEqual(taskIds(board, 'failed'), []);
});

step('S3: el mismo módulo con OTRAS tareas no arrastra al resto', () => {
  const board = buildBoard({
    environments: ENVIRONMENTS,
    workItems: [{ projectId: 'p1', name: 'PROJECT-CLIENT', state: 'working', taskId: '4547' }]
  });
  assert.deepEqual(taskIds(board, 'working'), ['4547']);
  assert.deepEqual(taskIds(board, 'failed'), ['4548'], 'la fallida NO se mueve');
});

step('el match de módulo ignora mayúsculas y espacios del nombre', () => {
  const board = buildBoard({
    environments: ENVIRONMENTS,
    workItems: [{ projectId: 'p1', name: '  project-client ', state: 'working', taskId: '4547' }]
  });
  assert.deepEqual(taskIds(board, 'working'), ['4547']);
});

step('worker awaiting: la tarea activa va a Esperando decisión', () => {
  const board = buildBoard({
    environments: ENVIRONMENTS,
    workItems: [
      { projectId: 'p1', name: 'project-client', state: 'awaiting', taskId: '4547', question: '¿Sigo?' }
    ]
  });
  assert.deepEqual(taskIds(board, 'awaiting'), ['4547']);
  assert.equal(column(board, 'awaiting').cards[0].worker.question, '¿Sigo?');
});

step('marcador done: la tarea pasa a Lista', () => {
  const board = buildBoard({
    environments: ENVIRONMENTS,
    workItems: [{ projectId: 'p1', name: 'project-client', state: 'working', doneTaskIds: ['4547'] }]
  });
  assert.deepEqual(taskIds(board, 'done'), ['4547']);
  assert.deepEqual(taskIds(board, 'pending'), ['900'], 'la otra tarea no se mueve');
});

step('doneTaskIds comparado como string (la API puede mandar número)', () => {
  const board = buildBoard({
    environments: ENVIRONMENTS,
    workItems: [{ projectId: 'p1', name: 'PROJECT-CLIENT', state: 'working', doneTaskIds: [4547] }]
  });
  assert.deepEqual(taskIds(board, 'done'), ['4547']);
});

step('una tarea ya terminada no vuelve a Pendiente aunque siga en la lista', () => {
  const board = buildBoard({
    environments: ENVIRONMENTS,
    workItems: [
      { projectId: 'p1', name: 'project-client', state: 'working', taskId: '4548', doneTaskIds: ['4547'] }
    ]
  });
  assert.deepEqual(taskIds(board, 'done'), ['4547']);
  assert.deepEqual(taskIds(board, 'working'), ['4548']);
});

// --- S7: el tablero nunca miente -----------------------------------------
step('S7: worker trabajando SIN marcador -> tarjeta de módulo "sin identificar"', () => {
  const board = buildBoard({
    environments: ENVIRONMENTS,
    workItems: [{ projectId: 'p1', name: 'project-client', state: 'working', taskId: null }]
  });
  const working = column(board, 'working').cards;
  assert.equal(working.length, 1);
  assert.equal(working[0].kind, 'unknown');
  assert.equal(working[0].module, 'project-client');
  assert.equal(working[0].stateLabel, 'Trabajando');
  // Las tareas del módulo NO se movieron: no sabemos cuál es.
  assert.deepEqual(sortedTaskIds(board, 'pending'), ['4547', '900']);
  assert.deepEqual(taskIds(board, 'failed'), ['4548']);
});

step('S7: si ya hay tarea activa, NO se agrega la tarjeta de módulo', () => {
  const board = buildBoard({
    environments: ENVIRONMENTS,
    workItems: [{ projectId: 'p1', name: 'project-client', state: 'working', taskId: '4547' }]
  });
  const working = column(board, 'working').cards;
  assert.equal(working.length, 1);
  assert.equal(working[0].kind, 'task');
});

step('S7: un worker que no está activo no aporta ninguna tarjeta', () => {
  const board = buildBoard({
    environments: ENVIRONMENTS,
    workItems: [{ projectId: 'p1', name: 'project-client', state: 'idle' }]
  });
  assert.equal(column(board, 'working').cards.length, 0);
});

// --- Tarjetas de módulo: error y resumen ----------------------------------
step('un worker en error agrega la columna Error con su mensaje', () => {
  const board = buildBoard({
    environments: ENVIRONMENTS,
    workItems: [{ projectId: 'p1', name: 'project-client', state: 'error', error: 'exit 1' }]
  });
  assert.ok(column(board, 'error'), 'debe existir la columna Error');
  assert.equal(column(board, 'error').cards[0].error, 'exit 1');
  assert.equal(board.at(-1).id, 'error', 'Error va al final');
});

step('un worker en error sin mensaje usa un texto por defecto', () => {
  const board = buildBoard({
    environments: ENVIRONMENTS,
    workItems: [{ projectId: 'p1', name: 'project-client', state: 'error' }]
  });
  assert.match(column(board, 'error').cards[0].error, /error/i);
});

step('un módulo terminado va a Lista con su resumen', () => {
  const board = buildBoard({
    environments: ENVIRONMENTS,
    workItems: [{ projectId: 'p1', name: 'project-client', state: 'done', summary: 'Todo listo' }]
  });
  const summary = column(board, 'done').cards.find((card) => card.kind === 'summary');
  assert.equal(summary.summary, 'Todo listo');
  assert.equal(summary.module, 'project-client');
});

step('un módulo terminado que el usuario pasó de largo se oculta', () => {
  const board = buildBoard({
    environments: ENVIRONMENTS,
    workItems: [{ projectId: 'p1', name: 'project-client', state: 'done', summary: 'Todo listo' }],
    dismissedWorkIds: new Set(['p1'])
  });
  assert.equal(column(board, 'done').cards.filter((card) => card.kind === 'summary').length, 0);
});

// --- Tope de render -------------------------------------------------------
step('paginación: respeta el tope y avisa cuánto queda', () => {
  const many = {
    name: 'APP',
    ok: true,
    modules: [
      {
        name: 'BIG',
        tasks: Array.from({ length: 45 }, (_, index) => ({
          id: 1000 + index,
          status: 'PENDING',
          description: `Tarea ${index}`
        }))
      }
    ]
  };
  const board = buildBoard({ environments: [many], pageSize: 30 });
  const pending = column(board, 'pending');
  assert.equal(pending.total, 45);
  assert.equal(pending.cards.length, 30);
  assert.equal(pending.hasMore, true);

  const expandedBoard = buildBoard({ environments: [many], pageSize: 30, expanded: { pending: 30 } });
  assert.equal(column(expandedBoard, 'pending').cards.length, 45);
  assert.equal(column(expandedBoard, 'pending').hasMore, false);
});

// --- Robustez ------------------------------------------------------------
step('entradas vacías o basura no lanzan y devuelven las columnas vacías', () => {
  const board = buildBoard();
  assert.equal(board.length, 5);
  assert.ok(board.every((col) => col.total === 0 && col.cards.length === 0));

  const junk = buildBoard({ environments: [null, { ok: true }, { modules: [null, {}] }], workItems: [null] });
  assert.equal(junk.length, 5);
});

step('una tarea sin id se ignora (no se puede mover una tarjeta sin identidad)', () => {
  const board = buildBoard({
    environments: [{ name: 'APP', ok: true, modules: [{ name: 'X', tasks: [{ status: 'PENDING' }, { id: 1, status: 'PENDING' }] }] }]
  });
  assert.equal(column(board, 'pending').total, 1);
});

step('el tablero es agnóstico del entorno: dos entornos distintos son dos tarjetas', () => {
  // Hoy hay un solo entorno (APP). La clave de la tarjeta incluye el entorno para
  // que dos conjuntos distintos no se pisen si algún día vuelve a haber dos.
  const board = buildBoard({
    environments: [
      { name: 'APP', ok: true, modules: [{ name: 'CRM', tasks: [{ id: 5, status: 'PENDING', description: 'app' }] }] },
      { name: 'OTRO', ok: true, modules: [{ name: 'CRM', tasks: [{ id: 5, status: 'PENDING', description: 'otro' }] }] }
    ]
  });
  const cards = column(board, 'pending').cards;
  assert.equal(cards.length, 2);
  assert.notEqual(cards[0].key, cards[1].key);
});

// --- Tarea que NO debe quedar pegada en "En curso" -------------------------
step('worker DETENIDO (done) con taskId puesto: la tarea NO queda en En curso', () => {
  // `stop()` deja el worker en `done` sin limpiar `taskId` (gizmoManager.js): la
  // tarea no se terminó, así que tiene que volver a su columna por estado.
  const board = buildBoard({
    environments: ENVIRONMENTS,
    workItems: [{ projectId: 'p1', name: 'project-client', state: 'done', taskId: '4547' }]
  });
  assert.deepEqual(taskIds(board, 'working'), [], 'no puede quedar en En curso');
  assert.deepEqual(sortedTaskIds(board, 'pending'), ['4547', '900']);
});

step('worker detenido con taskId de una FAILED_TESTING: vuelve a Prueba fallida', () => {
  const board = buildBoard({
    environments: ENVIRONMENTS,
    workItems: [{ projectId: 'p1', name: 'project-client', state: 'done', taskId: '4548' }]
  });
  assert.deepEqual(taskIds(board, 'working'), []);
  assert.deepEqual(taskIds(board, 'failed'), ['4548']);
});

step('worker con ERROR y taskId: no queda en En curso ni se duplica', () => {
  const board = buildBoard({
    environments: ENVIRONMENTS,
    workItems: [{ projectId: 'p1', name: 'project-client', state: 'error', taskId: '4547', error: 'exit 1' }]
  });
  // La misma tarea no puede verse "en progreso" y "fallada" a la vez.
  assert.deepEqual(taskIds(board, 'working'), [], 'no va a En curso');
  assert.deepEqual(column(board, 'working').cards.length, 0, 'ni como tarjeta de módulo');
  assert.deepEqual(sortedTaskIds(board, 'pending'), ['4547', '900'], 'vuelve a su estado');
  assert.equal(column(board, 'error').cards.length, 1, 'el error es del módulo');
  assert.equal(column(board, 'error').cards[0].kind, 'error');
});

step('worker reseteado (idle) con taskId: tampoco queda en En curso', () => {
  const board = buildBoard({
    environments: ENVIRONMENTS,
    workItems: [{ projectId: 'p1', name: 'project-client', state: 'idle', taskId: '4547' }]
  });
  assert.deepEqual(taskIds(board, 'working'), []);
  assert.deepEqual(sortedTaskIds(board, 'pending'), ['4547', '900']);
});

step('un estado de worker desconocido no mueve la tarea', () => {
  const board = buildBoard({
    environments: ENVIRONMENTS,
    workItems: [{ projectId: 'p1', name: 'project-client', state: 'raro', taskId: '4547' }]
  });
  assert.deepEqual(taskIds(board, 'working'), []);
  assert.deepEqual(sortedTaskIds(board, 'pending'), ['4547', '900']);
});

step('REGRESIÓN: los estados ACTIVOS sí mueven la tarea', () => {
  for (const state of ['queued', 'working']) {
    const board = buildBoard({
      environments: ENVIRONMENTS,
      workItems: [{ projectId: 'p1', name: 'project-client', state, taskId: '4547' }]
    });
    assert.deepEqual(taskIds(board, 'working'), ['4547'], `el estado ${state} debe ir a En curso`);
  }
  const awaiting = buildBoard({
    environments: ENVIRONMENTS,
    workItems: [{ projectId: 'p1', name: 'project-client', state: 'awaiting', taskId: '4547' }]
  });
  assert.deepEqual(taskIds(awaiting, 'awaiting'), ['4547'], 'awaiting va a Esperando decisión');
});

step('REGRESIÓN: una tarea ya reportada done gana sobre el estado del worker', () => {
  // Si el agente la terminó, queda en Lista aunque después el worker falle.
  const board = buildBoard({
    environments: ENVIRONMENTS,
    workItems: [
      { projectId: 'p1', name: 'project-client', state: 'error', taskId: '4548', doneTaskIds: ['4547'], error: 'x' }
    ]
  });
  assert.deepEqual(taskIds(board, 'done'), ['4547']);
  assert.deepEqual(taskIds(board, 'failed'), ['4548'], 'la activa vuelve a su estado');
});

// --- "Terminó" vs "Detenido" ---------------------------------------------
step('un módulo terminado NO queda marcado como detenido', () => {
  const board = buildBoard({
    environments: ENVIRONMENTS,
    workItems: [{ projectId: 'p1', name: 'project-client', state: 'done', summary: 'Todo listo' }]
  });
  const summary = column(board, 'done').cards.find((card) => card.kind === 'summary');
  assert.equal(summary.aborted, false);
});

step('un módulo DETENIDO (aborted) queda marcado como tal', () => {
  const board = buildBoard({
    environments: ENVIRONMENTS,
    workItems: [{ projectId: 'p1', name: 'project-client', state: 'done', aborted: true }]
  });
  const summary = column(board, 'done').cards.find((card) => card.kind === 'summary');
  assert.equal(summary.aborted, true);
  assert.equal(summary.summary, null, 'no hay resumen: lo detuvo el usuario');
});

step('un turno que terminó SIN resumen no se marca como detenido', () => {
  // Exit 0 sin marcador: terminó, pero sin resumen. NO es una detención.
  const board = buildBoard({
    environments: ENVIRONMENTS,
    workItems: [{ projectId: 'p1', name: 'project-client', state: 'done' }]
  });
  const summary = column(board, 'done').cards.find((card) => card.kind === 'summary');
  assert.equal(summary.aborted, false);
});

console.log(`\nresult: ${failed === 0 ? 'PASS' : 'FAIL'} (${passed} passed, ${failed} failed)`);
process.exit(failed === 0 ? 0 : 1);

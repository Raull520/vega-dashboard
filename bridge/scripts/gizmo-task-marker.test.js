/**
 * gizmo-task-marker.test.js
 * ---------------------------------------------------------------------------
 * Verifica lo que el bridge le entrega al tablero Kanban del panel "Gestor de
 * tareas" (mueve UNA tarjeta de tarea, no el módulo entero):
 *
 *  1. El parseo del marcador de TAREA con el que un worker de módulo avisa qué
 *     tarea puntual de Acme está trabajando:
 *       `[[VEGA_TASK]] <id> <working|done> [[/VEGA_TASK]]`
 *     Son funciones PURAS (`parseTaskMarker`, `extractTaskMarkers`).
 *  2. El parseo EN VIVO dentro del turno: `#scanTaskMarkers` corre mientras llega
 *     el texto de opencode, así el tablero se mueve sin esperar al final.
 *  3. El estado del worker que el tablero necesita para no mentir, en particular
 *     `aborted`: distingue "Terminó" de "Detenido por vos".
 *
 * Las secciones 2 y 3 usan un `spawnFn` falso (mismo patrón que
 * `gizmo-orchestrator.test.js`): ejercitan el camino real sin lanzar procesos ni
 * tocar la red. El archivo del agente apunta a una ruta inexistente para que
 * ninguna consulta best-effort salga a la red.
 *
 * Uso: `node scripts/gizmo-task-marker.test.js`
 */
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import os from 'node:os';
import path from 'node:path';

import { parseTaskMarker, extractTaskMarkers, GizmoManager } from '../src/gizmoManager.js';

// Sin config de Gizmo: apuntamos el archivo del agente a una ruta inexistente
// para que ninguna consulta best-effort salga a la red.
process.env.GIZMO_AGENT_FILE = path.join(os.tmpdir(), 'vega-missing-gizmo-agent.md');

// Contadores simples para el resumen final.
let passed = 0;
let failed = 0;

/** Ejecuta un paso del test y reporta PASS/FAIL sin frenar los siguientes. */
async function step(label, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`PASS  ${label}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL  ${label}`);
    console.log(`      ${err.message}`);
  }
}

console.log('=== gizmo-task-marker test: [[VEGA_TASK]] -> tarea activa ===\n');

// --- extractTaskMarkers: contenido válido ---------------------------------
await step('marcador working con # -> id y estado', () => {
  const found = extractTaskMarkers('[[VEGA_TASK]] #4547 working [[/VEGA_TASK]]');
  assert.equal(found.length, 1);
  assert.equal(found[0].id, '4547');
  assert.equal(found[0].state, 'working');
});

await step('marcador done -> id y estado', () => {
  const found = extractTaskMarkers('[[VEGA_TASK]] #4547 done [[/VEGA_TASK]]');
  assert.equal(found.length, 1);
  assert.equal(found[0].state, 'done');
});

await step('el # es opcional: "4547 working" vale igual', () => {
  const found = extractTaskMarkers('[[VEGA_TASK]] 4547 working [[/VEGA_TASK]]');
  assert.equal(found.length, 1);
  assert.equal(found[0].id, '4547');
});

await step('el estado es case-insensitive: DONE -> done', () => {
  const found = extractTaskMarkers('[[VEGA_TASK]] #4547 DONE [[/VEGA_TASK]]');
  assert.equal(found.length, 1);
  assert.equal(found[0].state, 'done');
});

await step('espacios de sobra no rompen el parseo', () => {
  const found = extractTaskMarkers('[[VEGA_TASK]]   #4547   working   [[/VEGA_TASK]]');
  assert.equal(found.length, 1);
  assert.equal(found[0].id, '4547');
});

// --- extractTaskMarkers: contenido INVÁLIDO no mueve nada ------------------
await step('estado desconocido -> se ignora el marcador', () => {
  assert.deepEqual(extractTaskMarkers('[[VEGA_TASK]] #4547 paused [[/VEGA_TASK]]'), []);
});

await step('sin id -> se ignora el marcador', () => {
  assert.deepEqual(extractTaskMarkers('[[VEGA_TASK]] working [[/VEGA_TASK]]'), []);
});

await step('id no numérico -> se ignora el marcador', () => {
  assert.deepEqual(extractTaskMarkers('[[VEGA_TASK]] #ABC working [[/VEGA_TASK]]'), []);
});

await step('texto sin marcadores -> lista vacía', () => {
  assert.deepEqual(extractTaskMarkers('seguí trabajando en el módulo'), []);
});

await step('texto nulo o vacío -> lista vacía (no lanza)', () => {
  assert.deepEqual(extractTaskMarkers(''), []);
  assert.deepEqual(extractTaskMarkers(null), []);
});

// --- extractTaskMarkers: marcador a medio llegar ---------------------------
await step('marcador SIN cierre -> se ignora (todavía no llegó el resto)', () => {
  assert.deepEqual(extractTaskMarkers('[[VEGA_TASK]] #4547 working'), []);
});

await step('marcador PARTIDO entre dos chunks -> aparece recién al completarse', () => {
  // Simula lo que hace #scanTaskMarkers: acumula el texto y recién interpreta
  // cuando el bloque está completo. La primera mitad NO debe mover nada.
  const chunk1 = 'Listo. [[VEGA_TASK]] #45';
  assert.deepEqual(extractTaskMarkers(chunk1), []);

  const chunk2 = chunk1 + '47 working [[/VEGA_TASK]]';
  const found = extractTaskMarkers(chunk2);
  assert.equal(found.length, 1);
  assert.equal(found[0].id, '4547');
  assert.equal(found[0].state, 'working');
});

// --- extractTaskMarkers: varios marcadores y posición ---------------------
await step('varios marcadores -> todos, EN ORDEN, con su posición de fin', () => {
  const text =
    'Arranco. [[VEGA_TASK]] #1 working [[/VEGA_TASK]] listo eso. [[VEGA_TASK]] #1 done [[/VEGA_TASK]]';
  const found = extractTaskMarkers(text);
  assert.equal(found.length, 2);
  assert.deepEqual(
    found.map((m) => `${m.id}:${m.state}`),
    ['1:working', '1:done']
  );
  // La posición de fin permite avanzar el escaneo sin repetir marcadores.
  assert.ok(found[1].end > found[0].end);
  // Lo que queda después del primer marcador es el segundo bloque completo.
  assert.ok(text.slice(found[0].end).includes('[[VEGA_TASK]] #1 done [[/VEGA_TASK]]'));
});

await step('el marcador se reconoce embebido en una línea del chat', () => {
  const found = extractTaskMarkers('voy con la #4547 [[VEGA_TASK]] #4547 working [[/VEGA_TASK]] dale');
  assert.equal(found.length, 1);
  assert.equal(found[0].id, '4547');
});

await step('texto posterior no se come el marcador siguiente', () => {
  const found = extractTaskMarkers(
    '[[VEGA_TASK]] #7 working [[/VEGA_TASK]] ruido [[VEGA_TASK]] #8 done [[/VEGA_TASK]]'
  );
  assert.equal(found.length, 2);
  assert.equal(found[0].id, '7');
  assert.equal(found[1].id, '8');
});

// --- parseTaskMarker: la función de contenido -----------------------------
await step('parseTaskMarker devuelve null con contenido inválido', () => {
  assert.equal(parseTaskMarker(''), null);
  assert.equal(parseTaskMarker('working'), null);
  assert.equal(parseTaskMarker('#4547'), null);
  assert.equal(parseTaskMarker(null), null);
});

await step('parseTaskMarker normaliza el # y el estado', () => {
  assert.deepEqual(parseTaskMarker(' #4547 WORKING '), { id: '4547', state: 'working' });
});

// ===========================================================================
// Sección 2: el parseo EN VIVO dentro del turno. Es la parte que mueve el
// tablero Kanban, así que se ejercita el camino real (worker + JSONL + eventos)
// con un `spawnFn` falso, sin lanzar procesos.
// ===========================================================================

console.log('\n--- parseo en vivo dentro del turno ---\n');

/** `spawnFn` falso: registra la llamada y devuelve un child falsо (EventEmitter). */
function createRecordingSpawn() {
  const calls = [];
  const spawnFn = ({ command, args, cwd, stdinText }) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdout.setEncoding = () => {};
    child.stderr.setEncoding = () => {};
    child.kill = () => {};
    calls.push({ command, args, cwd, stdinText, child });
    return child;
  };
  return { calls, spawnFn };
}

/** Deja pasar los microtasks del manejo asíncrono de `exit`. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 20));

const R = createRecordingSpawn();
const manager = new GizmoManager({ spawnFn: R.spawnFn });

// Capturamos los eventos que consume el tablero: `module` (estado del worker) y
// `log` (la charla, para verificar que el protocolo NO se muestra).
const moduleEvents = [];
const logLines = [];
manager.on('module', (payload) => moduleEvents.push(payload));
manager.on('log', (payload) => logLines.push(payload));

/** Emite un evento JSONL del stdout del turno en curso, como haría opencode. */
function emitPart(part, extra = {}) {
  const child = R.calls.at(-1).child;
  child.stdout.emit('data', `${JSON.stringify({ ...extra, ...part })}\n`);
}

/** Último evento `module` del worker pedido. */
function lastModule(projectId) {
  return [...moduleEvents].reverse().find((event) => event.projectId === projectId) || null;
}

await step('start(): el worker arranca y la instrucción enseña el marcador de tarea', async () => {
  manager.start([{ projectId: 'mod-a', cwd: 'C:\\projects\\mod-a', name: 'mod-a', tasks: [] }]);
  assert.equal(R.calls.length, 1, 'debe lanzar el primer turno');

  const instruction = R.calls[0].args.at(-1);
  assert.match(instruction, /\[\[VEGA_TASK\]\]/, 'la instrucción debe explicar el marcador');
  assert.match(instruction, /working/, 'la instrucción debe nombrar el estado working');

  const worker = lastModule('mod-a');
  assert.equal(worker.state, 'working');
  assert.equal(worker.taskId, null, 'todavía no hay tarea avisada');
  assert.deepEqual(worker.doneTaskIds, []);
});

await step('marcador PARTIDO entre dos chunks: no mueve nada hasta completarse', async () => {
  emitPart({ type: 'text', sessionID: 'sess-1', part: { text: 'Arranco con la [[VEGA_TASK]] #45' } });
  await flush();
  assert.equal(lastModule('mod-a').taskId, null, 'con el bloque a medias todavía no hay tarea');

  // El resto del marcador llega en el siguiente chunk: AHORA sí.
  emitPart({ type: 'text', part: { text: '47 working [[/VEGA_TASK]]' } });
  await flush();

  const worker = lastModule('mod-a');
  assert.equal(worker.taskId, '4547', 'debe quedar la tarea activa');
  assert.equal(worker.taskState, 'working');
});

await step('la línea del marcador NO se muestra en la charla (es protocolo)', () => {
  const chatLines = logLines
    .filter((entry) => entry.projectId === 'mod-a' && entry.stream === 'gizmo')
    .map((entry) => entry.line);
  assert.ok(
    !chatLines.some((line) => line.includes('VEGA_TASK')),
    `el marcador no debe aparecer en la charla: ${JSON.stringify(chatLines)}`
  );
});

await step('cada cambio de tarea deja una línea system VISIBLE', () => {
  const systemLines = logLines
    .filter((entry) => entry.projectId === 'mod-a' && entry.stream === 'system')
    .map((entry) => entry.line);
  assert.ok(
    systemLines.some((line) => line.includes('#4547')),
    `debe avisar la tarea en curso: ${JSON.stringify(systemLines)}`
  );
});

await step('marcador done: la tarea pasa a doneTaskIds y deja de estar activa', async () => {
  emitPart({ type: 'text', part: { text: '[[VEGA_TASK]] #4547 done [[/VEGA_TASK]]' } });
  await flush();

  const worker = lastModule('mod-a');
  assert.deepEqual(worker.doneTaskIds, ['4547']);
  assert.equal(worker.taskId, null, 'una tarea terminada ya no está activa');
});

await step('el mismo marcador repetido no duplica la tarea terminada', async () => {
  emitPart({ type: 'text', part: { text: '[[VEGA_TASK]] #4547 done [[/VEGA_TASK]]' } });
  await flush();
  assert.deepEqual(lastModule('mod-a').doneTaskIds, ['4547']);
});

await step('varias tareas en el MISMO chunk: todas, en orden', async () => {
  emitPart({
    type: 'text',
    part: { text: '[[VEGA_TASK]] #77 working [[/VEGA_TASK]] y [[VEGA_TASK]] #78 working [[/VEGA_TASK]]' }
  });
  await flush();
  // El último marcador gana como tarea activa; las dos se procesaron en orden.
  assert.equal(lastModule('mod-a').taskId, '78');
});

await step('un marcador inválido NO mueve ninguna tarjeta', async () => {
  const before = lastModule('mod-a');
  emitPart({ type: 'text', part: { text: '[[VEGA_TASK]] #99 paused [[/VEGA_TASK]]' } });
  await flush();
  const after = lastModule('mod-a');
  assert.equal(after.taskId, before.taskId);
  assert.deepEqual(after.doneTaskIds, before.doneTaskIds);
});

await step('un turno sin marcadores no dispara ningún evento module extra', async () => {
  const before = moduleEvents.length;
  emitPart({ type: 'text', part: { text: 'Texto normal sin protocolo.' } });
  await flush();
  assert.equal(moduleEvents.length, before, 'sin marcadores no hay aviso de tarea');
});

// ===========================================================================
// Sección 3: "Terminó" vs "Detenido". El tablero Kanban necesita distinguir un
// turno que terminó solo de uno que detuvo el usuario, porque los DOS quedan en
// estado `done` sin resumen (un turno sin `[[VEGA_DONE]]` también).
// ===========================================================================

console.log('\n--- aborted: lo detuvo el usuario ---\n');

await step('arranca sin la marca de detenido', async () => {
  manager.start([{ projectId: 'mod-stop', cwd: 'C:\\projects\\mod-stop', name: 'mod-stop', tasks: [] }]);
  await flush();
  const worker = lastModule('mod-stop');
  assert.equal(worker.state, 'working');
  assert.equal(worker.aborted, false);
});

await step('stop() con un turno EN CURSO marca aborted:true', () => {
  const result = manager.stop('mod-stop');
  assert.equal(result.ok, true);
  const worker = lastModule('mod-stop');
  assert.equal(worker.state, 'done');
  assert.equal(worker.aborted, true, 'el usuario lo detuvo');
});

await step('stop() sobre un worker que YA terminó NO lo marca como detenido', async () => {
  manager.start([{ projectId: 'mod-done', cwd: 'C:\\projects\\mod-done', name: 'mod-done', tasks: [] }]);
  await flush();

  // El turno termina SOLO, con su resumen.
  emitPart({ type: 'text', sessionID: 'sess-done', part: { text: '[[VEGA_DONE]] Listo el módulo [[/VEGA_DONE]]' } });
  R.calls.at(-1).child.emit('exit', 0, null);
  await flush();

  const ended = lastModule('mod-done');
  assert.equal(ended.state, 'done');
  assert.equal(ended.summary, 'Listo el módulo');
  assert.equal(ended.aborted, false, 'terminó solo');

  // "Pasar a otro" después de terminar no puede convertir un final real en
  // una detención.
  manager.stop('mod-done');
  const afterStop = lastModule('mod-done');
  assert.equal(afterStop.aborted, false);
  assert.equal(afterStop.summary, 'Listo el módulo', 'el resumen se conserva');
});

await step('un turno NUEVO limpia la marca de detenido', async () => {
  manager.start([{ projectId: 'mod-stop', cwd: 'C:\\projects\\mod-stop', name: 'mod-stop', tasks: [] }]);
  await flush();
  const worker = lastModule('mod-stop');
  assert.equal(worker.state, 'working');
  assert.equal(worker.aborted, false, 'el turno nuevo arranca limpio');
});

await step('stop() sin worker trackeado no lanza', () => {
  const result = manager.stop('no-existe');
  assert.equal(result.ok, false);
});

console.log(`\n=== resultado: ${passed} passed, ${failed} failed ===`);
if (failed > 0) {
  process.exitCode = 1;
}

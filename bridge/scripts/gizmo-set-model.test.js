/**
 * gizmo-set-model.test.js
 * ---------------------------------------------------------------------------
 * Verifica QUÉ le pasa `gizmoManager.setModel` al frontend y al archivo de
 * elecciones cuando se cambia la IA de un objetivo.
 *
 * El bug que cierra este test: el selector de IA de una consola es controlado
 * (su etiqueta sale de `gizmoModules[targetId]`), pero el bridge solo emitía
 * `gizmo:module` si el objetivo YA tenía un worker. Los workers nacen en el
 * primer turno, así que en una consola sin turnos el "Aplicar" guardaba la
 * elección y la etiqueta seguía mostrando la IA por defecto: parecía que no
 * hacía nada. Además `model`/`variant` se omitían cuando estaban vacíos, así
 * que volver al default no limpiaba la etiqueta, y un rechazo del catálogo
 * quedaba invisible.
 *
 * Reglas cubiertas:
 *  1. La elección se confirma con `gizmo:module` aunque no exista worker.
 *  2. Queda persistida y el worker que nace después la usa en `--model`.
 *  3. Volver al default emite `null` (NO omite) para que el cliente limpie.
 *  4. Un rechazo del catálogo se ve como línea `system` y no se persiste.
 *
 * Usa archivos temporales (`VEGA_MODELS_FILE`, `VEGA_MODULE_MODELS_FILE`) para
 * no tocar el catálogo ni las elecciones reales del usuario.
 *
 * Uso: `node scripts/gizmo-set-model.test.js`
 */
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'vega-set-model-'));
const catalogFile = path.join(tmp, 'model-variants.json');
const choicesFile = path.join(tmp, 'module-models.json');

// Catálogo mínimo y determinista: `max` NO existe a propósito (rechazo).
const TEST_MODEL = 'opencode-go/test-model';
writeFileSync(catalogFile, JSON.stringify({ 'opencode-go': { 'test-model': ['high', 'low'] } }));

// El entorno se define ANTES del import dinámico: models.js resuelve la
// allowlist de providers y moduleModels.js resuelve su archivo al evaluarse.
delete process.env.VEGA_MODELS_PROVIDERS;
delete process.env.VEGA_MAIN_CHAT_AGENT;
delete process.env.VEGA_GIZMO_AGENT;
process.env.VEGA_MODELS_FILE = catalogFile;
process.env.VEGA_MODULE_MODELS_FILE = choicesFile;
process.env.GIZMO_AGENT_FILE = path.join(tmp, 'missing-gizmo-agent.md');
process.env.VEGA_GIZMO_MODEL = TEST_MODEL;
process.env.VEGA_GIZMO_VARIANT = 'low';

const { GizmoManager } = await import('../src/gizmoManager.js');

const BASE = 'C:\\projects';
const TARGET = '__set_model_test__';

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

/** `spawnFn` falso: registra la llamada y devuelve un child inerte. */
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

/** Deja pasar los microtasks/timers del manejo asíncrono de `exit`. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 20));

/** Lee el archivo de elecciones temporal (o `{}` si todavía no existe). */
function readChoices() {
  try {
    return JSON.parse(readFileSync(choicesFile, 'utf8'));
  } catch {
    return {};
  }
}

const R = createRecordingSpawn();
const manager = new GizmoManager({ spawnFn: R.spawnFn });
const moduleEvents = [];
const logEvents = [];
manager.on('module', (payload) => moduleEvents.push(payload));
manager.on('log', (payload) => logEvents.push(payload));

console.log('=== gizmo-set-model test: la consola se entera del cambio de IA ===\n');

await step('setModel confirma la elección aunque el worker todavía no exista', async () => {
  const result = manager.setModel(TARGET, { model: TEST_MODEL, variant: 'high' });
  assert.equal(result.ok, true, `setModel falló: ${result.error}`);

  const event = moduleEvents.at(-1);
  assert.ok(event, 'debe emitir un evento `module` de confirmación');
  assert.equal(event.projectId, TARGET);
  assert.equal(event.model, TEST_MODEL);
  assert.equal(event.variant, 'high');
});

await step('la elección queda persistida para el próximo turno', async () => {
  assert.deepEqual(readChoices()[TARGET], { model: TEST_MODEL, variant: 'high' });
});

await step('getAllModelChoices expone lo guardado (lo consume /api/models)', async () => {
  const { getAllModelChoices } = await import('../src/moduleModels.js');
  assert.deepEqual(getAllModelChoices()[TARGET], { model: TEST_MODEL, variant: 'high' });
});

await step('el worker que nace después arranca con la elección guardada', async () => {
  const result = await manager.chat(TARGET, { cwd: BASE, message: 'hola' });
  assert.equal(result.ok, true, `chat falló: ${result.error}`);

  const call = R.calls.at(-1);
  const index = call.args.indexOf('--model');
  assert.ok(index > -1, 'debe pasar --model');
  assert.equal(call.args[index + 1], `${TEST_MODEL}#high`);

  call.child.emit('exit', 0, null);
  await flush();
});

await step('volver al default emite null (no omite) para que el cliente limpie', async () => {
  moduleEvents.length = 0;
  const result = manager.setModel(TARGET, { model: '', variant: '' });
  assert.equal(result.ok, true, `setModel falló: ${result.error}`);

  const event = moduleEvents.at(-1);
  assert.ok(event, 'debe emitir un evento `module` al limpiar la elección');
  assert.ok('model' in event, '`model` debe viajar SIEMPRE para poder limpiarse');
  assert.equal(event.model, null);
  assert.equal(event.variant, null);

  assert.equal(readChoices()[TARGET], undefined, 'la elección debe borrarse');
});

await step('una variante inválida se ve como línea system y no se persiste', async () => {
  logEvents.length = 0;
  moduleEvents.length = 0;

  const result = manager.setModel(TARGET, { model: TEST_MODEL, variant: 'max' });
  assert.equal(result.ok, false);
  assert.match(result.error, /Variante no válida/);

  const event = logEvents.at(-1);
  assert.ok(event, 'el rechazo debe dejar una línea visible en la consola');
  assert.equal(event.projectId, TARGET);
  assert.equal(event.stream, 'system');
  assert.match(event.line, /No se pudo cambiar la IA/);

  assert.equal(moduleEvents.length, 0, 'un rechazo no debe confirmar la elección');
  assert.equal(readChoices()[TARGET], undefined, 'un rechazo no debe persistir nada');
});

await step('un modelo fuera del catálogo también se ve en la conversación', async () => {
  logEvents.length = 0;

  const result = manager.setModel(TARGET, { model: 'opencode-go/no-existe', variant: '' });
  assert.equal(result.ok, false);
  assert.match(result.error, /Modelo no válido/);

  const event = logEvents.at(-1);
  assert.ok(event, 'el rechazo debe dejar una línea visible en la consola');
  assert.match(event.line, /No se pudo cambiar la IA/);
});

rmSync(tmp, { recursive: true, force: true });

console.log(`\nresult: ${failed === 0 ? 'PASS' : 'FAIL'} (${passed} passed, ${failed} failed)`);
process.exit(failed === 0 ? 0 : 1);

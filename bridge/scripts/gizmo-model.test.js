/**
 * gizmo-model.test.js
 * ---------------------------------------------------------------------------
 * Verifica CÓMO se le pasa el modelo y la variante a `opencode run`.
 *
 * El bug que cerró este test: el bridge mandaba dos flags separados, `--model`
 * y `--variant`, pero en opencode v2 `--variant` NO existe como flag: la
 * variante va EMBEBIDA en el valor del modelo con `#`, o sea
 * `--model provider/model#variant`. Con `--variant` el proceso moría con
 * "Unrecognized flag: --variant in command opencode run" (exit 1), así que
 * ningún turno de worker de Gizmo podía arrancar.
 *
 * Reglas cubiertas:
 *  1. La variante se embebe en el valor de `--model`, no en un flag aparte.
 *  2. `--variant` NUNCA se pasa.
 *  3. Sin variante (elección guardada vacía), el modelo va solo, sin `#`.
 *
 * Usa un `spawnFn` falso (mismo patrón que gizmo-orchestrator.test.js) para
 * inspeccionar los argumentos sin lanzar procesos reales.
 *
 * Uso: `node scripts/gizmo-model.test.js`
 */
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import os from 'node:os';
import path from 'node:path';

// Import por namespace: si `buildModelArg` todavía no está exportada, el módulo
// carga igual y el paso falla con su propio mensaje en vez de reventar el test.
import * as gizmoManager from '../src/gizmoManager.js';

const { GizmoManager, buildModelArg } = gizmoManager;

// Agentes por defecto (limpiamos overrides del entorno) y config de Gizmo
// inexistente, así no hay ninguna llamada de red.
delete process.env.VEGA_MAIN_CHAT_AGENT;
delete process.env.VEGA_GIZMO_AGENT;
process.env.GIZMO_AGENT_FILE = path.join(os.tmpdir(), 'vega-missing-gizmo-agent.md');

// Modelo/variante deterministas: `getGizmoModel()` lee el entorno ANTES que el
// config de la máquina, así el test no depende de qué tenga configurado el dev.
const TEST_MODEL = 'opencode-go/deepseek-v4.1-flash';
const TEST_VARIANT = 'high';
process.env.VEGA_GIZMO_MODEL = TEST_MODEL;
process.env.VEGA_GIZMO_VARIANT = TEST_VARIANT;

const BASE = 'C:\\projects';
// Objetivo de prueba que NUNCA existe en module-models.json, así la resolución
// cae siempre al entorno y no a una elección guardada del dev.
const TEST_TARGET = '__variant_test__';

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

/**
 * `spawnFn` falso que registra cada llamada y devuelve un child falso (un
 * EventEmitter con stdout/stderr). Permite inspeccionar los argumentos sin
 * lanzar ningún proceso.
 */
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

const R = createRecordingSpawn();
const manager = new GizmoManager({ spawnFn: R.spawnFn });

console.log('=== gizmo-model test: la variante va embebida en --model, no en --variant ===\n');

await step('buildModelArg embebe la variante con #', async () => {
  assert.equal(
    buildModelArg('opencode-go/deepseek-v4.1-flash', 'high'),
    'opencode-go/deepseek-v4.1-flash#high'
  );
});

await step('buildModelArg respeta la variante "default"', async () => {
  assert.equal(
    buildModelArg('opencode-go/deepseek-v4.1-flash', 'default'),
    'opencode-go/deepseek-v4.1-flash#default'
  );
});

await step('buildModelArg sin variante devuelve el modelo solo', async () => {
  assert.equal(buildModelArg('opencode-go/deepseek-v4.1-flash', ''), 'opencode-go/deepseek-v4.1-flash');
  assert.equal(buildModelArg('opencode-go/deepseek-v4.1-flash', undefined), 'opencode-go/deepseek-v4.1-flash');
  assert.equal(buildModelArg('opencode-go/deepseek-v4.1-flash'), 'opencode-go/deepseek-v4.1-flash');
});

await step('buildModelArg no agrega # cuando no hay modelo', async () => {
  assert.equal(buildModelArg('', 'high'), '');
  assert.equal(buildModelArg(undefined, 'high'), '');
});

await step('turno de worker: un solo --model con la variante embebida y sin --variant', async () => {
  const result = await manager.chat(TEST_TARGET, { cwd: BASE, message: 'hola' });
  assert.equal(result.ok, true, `chat falló: ${result.error}`);

  const call = R.calls.at(-1);
  assert.equal(call.command, 'opencode', 'debe lanzar opencode');

  // El flag inexistente es el corazón del bug: opencode lo rechaza y el turno muere.
  assert.ok(
    !call.args.includes('--variant'),
    `--variant no debe pasarse nunca (args: ${call.args.join(' ')})`
  );

  const modelIndex = call.args.indexOf('--model');
  assert.ok(modelIndex > -1, 'debe pasar --model');
  assert.equal(
    call.args[modelIndex + 1],
    `${TEST_MODEL}#${TEST_VARIANT}`,
    'la variante debe viajar embebida en el valor de --model'
  );
  // Un solo `#`: si hubiera dos, el valor estaría armado dos veces.
  assert.equal(
    call.args[modelIndex + 1].split('#').length - 1,
    1,
    'el valor del modelo debe tener exactamente un separador #'
  );

  call.child.emit('exit', 0, null);
  await flush();
});

await step('el agente del worker sigue eligiéndose por objetivo', async () => {
  const call = R.calls.at(-1);
  assert.deepEqual(call.args.slice(0, 3), ['run', '--agent', 'vega-gizmo']);
  assert.equal(call.cwd, BASE);
});

console.log(`\nresult: ${failed === 0 ? 'PASS' : 'FAIL'} (${passed} passed, ${failed} failed)`);
process.exit(failed === 0 ? 0 : 1);

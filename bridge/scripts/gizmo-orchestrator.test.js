/**
 * gizmo-orchestrator.test.js
 * ---------------------------------------------------------------------------
 * Verifica el nuevo comportamiento del chat PRINCIPAL de Vega:
 *  1. `chat('__gizmo__', ...)` lanza `opencode run --agent gentle-orchestrator`
 *     y el primer turno inyecta el arranque (ruta base + regla dura de no commit).
 *  2. Un segundo mensaje de `__gizmo__` con sesión ya conocida NO reinyecta el
 *     arranque: se manda solo el texto.
 *  3. Un proyecto de módulo sigue lanzando `--agent vega-gizmo`.
 *
 * Usa un `spawnFn` falso (mismo patrón que fake-opencode.test.js): captura los
 * argumentos sin lanzar procesos reales. Para no consultar la API real de
 * tareas, apuntamos `GIZMO_AGENT_FILE` a un archivo inexistente: la búsqueda
 * best-effort degrada a "sin resumen" sin romper el turno.
 *
 * Uso: `node scripts/gizmo-orchestrator.test.js`
 */
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import os from 'node:os';
import path from 'node:path';

import { GizmoManager } from '../src/gizmoManager.js';

// Agentes por defecto (limpiamos overrides del entorno) y config de Gizmo
// inexistente, así no hay ninguna llamada de red.
delete process.env.VEGA_MAIN_CHAT_AGENT;
delete process.env.VEGA_GIZMO_AGENT;
process.env.GIZMO_AGENT_FILE = path.join(os.tmpdir(), 'vega-missing-gizmo-agent.md');

const BASE = 'C:\\projects';
const MODULE_CWD = path.join(BASE, 'movilnet-seller');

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

console.log('=== gizmo-orchestrator test: chat principal = orquestador, proyectos = gizmo ===\n');

await step('primer turno __gizmo__: --agent gentle-orchestrator + contexto inyectado', async () => {
  const result = await manager.chat('__gizmo__', { cwd: BASE, message: '¿Qué hay para hacer?' });
  assert.equal(result.ok, true, `chat falló: ${result.error}`);
  assert.equal(R.calls.length, 1);

  const call = R.calls[0];
  assert.equal(call.command, 'opencode');
  assert.equal(call.cwd, BASE);
  assert.deepEqual(call.args.slice(0, 3), ['run', '--agent', 'gentle-orchestrator']);

  const composed = call.args.at(-1);
  assert.ok(composed.includes(BASE), 'el arranque debe mencionar la ruta base');
  assert.match(composed, /commit/i, 'el arranque debe incluir la regla dura de no commit');
  assert.match(composed, /\[\[VEGA_QUESTION\]\]/, 'el arranque debe explicar el marcador de pregunta');
  assert.ok(composed.includes('¿Qué hay para hacer?'), 'debe conservar el mensaje del usuario');
});

await step('segundo turno __gizmo__ con sesión: NO reinyecta el arranque', async () => {
  // Simulamos el JSONL de opencode: captura del sessionID y fin del turno.
  R.calls[0].child.stdout.emit(
    'data',
    JSON.stringify({ type: 'text', sessionID: 'sess-1', part: { text: 'Listo.' } }) + '\n'
  );
  R.calls[0].child.emit('exit', 0, null);
  await flush();

  const result = await manager.chat('__gizmo__', { cwd: BASE, message: 'segundo' });
  assert.equal(result.ok, true, `chat falló: ${result.error}`);
  assert.equal(R.calls.length, 2, 'debe lanzar el segundo turno');

  const second = R.calls[1];
  assert.equal(second.args[2], 'gentle-orchestrator', 'sigue usando el orquestador');
  assert.equal(second.args.at(-1), 'segundo', 'con sesión existente se manda solo el texto');

  R.calls[1].child.emit('exit', 0, null);
  await flush();
});

await step('proyecto de módulo: sigue usando --agent vega-gizmo', async () => {
  const result = await manager.chat('movilnet-seller', { cwd: MODULE_CWD, message: 'hola módulo' });
  assert.equal(result.ok, true, `chat falló: ${result.error}`);
  assert.equal(R.calls.length, 3);
  assert.deepEqual(R.calls[2].args.slice(0, 3), ['run', '--agent', 'vega-gizmo']);
  assert.equal(R.calls[2].cwd, MODULE_CWD);
  R.calls[2].child.emit('exit', 0, null);
  await flush();
});

await step('mensaje largo del chat: viaja por stdin', async () => {
  const longMessage = 'y'.repeat(6500);
  const result = await manager.chat('__gizmo__', { cwd: BASE, message: longMessage });
  assert.equal(result.ok, true, `chat falló: ${result.error}`);
  const call = R.calls.at(-1);
  assert.ok(
    typeof call.stdinText === 'string' && call.stdinText.includes(longMessage),
    'el mensaje largo debe viajar por stdin'
  );
  assert.ok(!call.args.includes(longMessage), 'el mensaje no debe ir en la línea de comandos');
  assert.equal(call.args.at(-1), 'json', 'tras --format json no hay posicional');
  call.child.emit('exit', 0, null);
  await flush();
});

console.log(`\nresult: ${failed === 0 ? 'PASS' : 'FAIL'} (${passed} passed, ${failed} failed)`);
process.exit(failed === 0 ? 0 : 1);

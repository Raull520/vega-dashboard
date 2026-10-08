/**
 * gizmo-tokens.test.js
 * ---------------------------------------------------------------------------
 * Verifica la cadena de resolución de tokens de Gizmo sin tocar la API real ni
 * el store de producción:
 *  1. Prioridad env > store; sin ninguno de los dos, el token es `null`
 *     (ya NO hay token por defecto commiteado en el archivo del agente).
 *  2. set/get round-trip en el store (con inyección a `process.env`).
 *  3. `applyToEnv` NO pisa una variable de entorno externa.
 *  4. `tokenStatus` solo expone booleanos (nunca los valores de los tokens).
 *
 * Usa `GIZMO_TOKENS_FILE` para aislar el store en un directorio temporal, y fija
 * la variable externa ANTES de importar los módulos (la captura original ocurre
 * al cargar `gizmoTokens.js`).
 *
 * Uso: `node scripts/gizmo-tokens.test.js`
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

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

// Store aislado en un directorio temporal (no toca bridge/data/ real).
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vega-gizmo-tokens-'));
const tempStore = path.join(tempDir, 'gizmo-tokens.json');

// Variables de entorno externas: DEMO definida, APP sin definir.
process.env.GIZMO_TOKENS_FILE = tempStore;
process.env.GIZMO_DEMO_TOKEN = 'external-demo';
delete process.env.GIZMO_APP_TOKEN;

console.log('=== gizmo-tokens test: store + cadena de tokens ===\n');

// Imports dinámicos: deben ocurrir DESPUÉS de fijar las variables de entorno.
const { getStoredToken, setStoredToken, applyToEnv, tokenStatus } = await import(
  '../src/gizmoTokens.js'
);
const { resolveToken } = await import('../src/gizmo.js');

step('prioridad: sin env ni store, el token resuelto es null (no hay default)', () => {
  delete process.env.GIZMO_APP_TOKEN;
  assert.equal(resolveToken('APP'), null);
});

step('set/get: guarda y recupera el token del store', () => {
  const res = setStoredToken('APP', 'store-app');
  assert.equal(res.ok, true);
  assert.equal(res.environment, 'APP');
  assert.equal(getStoredToken('APP'), 'store-app');
  // applyToEnv lo inyectó en process.env (no había variable externa).
  assert.equal(process.env.GIZMO_APP_TOKEN, 'store-app');
});

step('prioridad: el store gana cuando no hay variable de entorno', () => {
  delete process.env.GIZMO_APP_TOKEN;
  assert.equal(resolveToken('APP'), 'store-app');
});

step('prioridad: la variable de entorno gana sobre el store', () => {
  const res = setStoredToken('DEMO', 'store-demo');
  assert.equal(res.ok, true);
  assert.equal(process.env.GIZMO_DEMO_TOKEN, 'external-demo');
  assert.equal(resolveToken('DEMO'), 'external-demo');
});

step('applyToEnv: NO pisa una variable de entorno externa', () => {
  applyToEnv();
  assert.equal(process.env.GIZMO_DEMO_TOKEN, 'external-demo');
  assert.notEqual(process.env.GIZMO_DEMO_TOKEN, 'store-demo');
});

step('validación: un entorno desconocido o un token vacío se rechazan', () => {
  assert.equal(setStoredToken('OTRO', 'x').ok, false);
  assert.equal(setStoredToken('APP', '   ').ok, false);
});

step('seguridad: tokenStatus solo devuelve booleanos, nunca los valores', () => {
  const status = tokenStatus();
  assert.deepEqual(Object.keys(status).sort(), ['APP', 'DEMO']);
  assert.equal(typeof status.DEMO, 'boolean');
  assert.equal(typeof status.APP, 'boolean');
  assert.equal(status.DEMO, true);
  assert.equal(status.APP, true);
  const serialized = JSON.stringify(status);
  assert.equal(serialized.includes('external-demo'), false);
  assert.equal(serialized.includes('store-app'), false);
  assert.equal(serialized.includes('store-demo'), false);
});

// Limpieza best-effort del store temporal.
try {
  fs.rmSync(tempDir, { recursive: true, force: true });
} catch {
  // Sin importancia: es un directorio temporal.
}

console.log(`\nresult: ${failed === 0 ? 'PASS' : 'FAIL'} (${passed} passed, ${failed} failed)`);
process.exit(failed === 0 ? 0 : 1);

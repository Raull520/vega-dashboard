/**
 * gizmo-agent.test.js
 * ---------------------------------------------------------------------------
 * Verifica `syncGizmoAgent` de `gizmoAgent.js` SIN tocar el directorio global
 * real: usa un archivo origen y un directorio destino temporales.
 *  1. La primera llamada COPIA el agente (`installed: true`) y el contenido
 *     destino coincide con el origen.
 *  2. La segunda llamada es un no-op (`installed: false`, no reescribe).
 *  3. Un origen inexistente devuelve `{ ok: false }` y NUNCA lanza.
 *  4. El destino namespaced no pisa un `gizmo.md` ajeno en el mismo directorio.
 *
 * Uso: `node scripts/gizmo-agent.test.js`
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { syncGizmoAgent } from '../src/gizmoAgent.js';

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

// Directorio temporal aislado: origen y destino de prueba.
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vega-gizmo-agent-'));
const sourceFile = path.join(tempRoot, 'source-gizmo.md');
const targetDir = path.join(tempRoot, 'agent');
const targetFile = path.join(targetDir, 'vega-gizmo.md');
const sourceContent = '---\ndescription: agente de prueba\n---\n\n# Gizmo de prueba\n';
fs.writeFileSync(sourceFile, sourceContent, 'utf8');

// Un `gizmo.md` ajeno ya presente en el destino: no debe tocarse.
const foreignFile = path.join(targetDir, 'gizmo.md');
fs.mkdirSync(targetDir, { recursive: true });
fs.writeFileSync(foreignFile, 'agente global del usuario', 'utf8');

console.log('=== gizmo-agent test: syncGizmoAgent idempotente ===\n');

let firstResult;
step('primera llamada: copia el agente (installed: true)', () => {
  firstResult = syncGizmoAgent({ sourceFile, targetDir, targetName: 'vega-gizmo.md' });
  assert.equal(firstResult.ok, true, `falló: ${firstResult.error}`);
  assert.equal(firstResult.installed, true);
  assert.equal(firstResult.target, targetFile);
  assert.equal(fs.existsSync(targetFile), true);
  assert.equal(fs.readFileSync(targetFile, 'utf8'), sourceContent);
});

step('segunda llamada: mismo contenido → no-op (installed: false)', () => {
  const second = syncGizmoAgent({ sourceFile, targetDir, targetName: 'vega-gizmo.md' });
  assert.equal(second.ok, true, `falló: ${second.error}`);
  assert.equal(second.installed, false);
  assert.equal(second.target, targetFile);
  assert.equal(fs.readFileSync(targetFile, 'utf8'), sourceContent);
});

step('origen inexistente: devuelve { ok: false } sin lanzar', () => {
  const missing = path.join(tempRoot, 'no-existe.md');
  const result = syncGizmoAgent({ sourceFile: missing, targetDir, targetName: 'vega-gizmo.md' });
  assert.equal(result.ok, false);
  assert.equal(typeof result.error, 'string');
  assert.ok(result.error.length > 0);
});

step('el destino namespaced no pisa un gizmo.md ajeno', () => {
  assert.equal(fs.existsSync(foreignFile), true);
  assert.equal(fs.readFileSync(foreignFile, 'utf8'), 'agente global del usuario');
});

// Limpieza best-effort del directorio temporal.
try {
  fs.rmSync(tempRoot, { recursive: true, force: true });
} catch {
  // Sin importancia: es un directorio temporal.
}

console.log(`\nresult: ${failed === 0 ? 'PASS' : 'FAIL'} (${passed} passed, ${failed} failed)`);
process.exit(failed === 0 ? 0 : 1);

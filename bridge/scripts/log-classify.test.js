/**
 * log-classify.test.js
 * ---------------------------------------------------------------------------
 * Verifica `isThoughtLine` de `logClassify.js`, el clasificador puro que decide
 * si una línea de opencode es "pensamiento" (razonamiento `+ Thought:` o una
 * tool call `⊙`). No toca procesos ni red: es una función pura.
 *
 * Uso: `node scripts/log-classify.test.js`
 */
import assert from 'node:assert/strict';

import { isThoughtLine } from '../src/logClassify.js';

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

console.log('=== log-classify test: isThoughtLine (pensamiento vs. texto) ===\n');

step('detecta "+ Thought: 1.8s"', () => {
  assert.equal(isThoughtLine('+ Thought: 1.8s'), true);
});

step('detecta "+ Thought:" con espacios iniciales', () => {
  assert.equal(isThoughtLine('  + Thought:'), true);
});

step('detecta una tool call "⊙ engram_mem_save [x]"', () => {
  assert.equal(isThoughtLine('⊙ engram_mem_save [x]'), true);
});

step('detecta "⊙" con espacios iniciales', () => {
  assert.equal(isThoughtLine('   ⊙ tool_call'), true);
});

step('rechaza texto normal', () => {
  assert.equal(isThoughtLine('Hola, esto es una respuesta normal.'), false);
});

step('rechaza "genuine ai" (no matchea thought ni ⊙)', () => {
  assert.equal(isThoughtLine('genuine ai'), false);
});

step('rechaza string vacío', () => {
  assert.equal(isThoughtLine(''), false);
});

step('rechaza input no-string (null, undefined, número)', () => {
  assert.equal(isThoughtLine(null), false);
  assert.equal(isThoughtLine(undefined), false);
  assert.equal(isThoughtLine(42), false);
});

console.log(`\n=== resultado: ${passed} passed, ${failed} failed ===`);
if (failed > 0) {
  process.exitCode = 1;
}

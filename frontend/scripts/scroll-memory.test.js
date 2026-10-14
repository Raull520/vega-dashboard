/**
 * scroll-memory.test.js
 * ---------------------------------------------------------------------------
 * Verifica la lógica PURA que decide el scroll de las consolas
 * (`frontend/src/utils/scrollMemory.js`) sin tocar el DOM ni el navegador:
 *  1. `offsetFromBottom` mide la distancia al fondo y nunca baja de 0.
 *  2. `isAtBottom` marca "pegado al fondo" dentro del umbral.
 *  3. `rememberScroll` / `readScrollMemory` / `forgetScroll` recuerdan por key.
 *  4. Sin memoria previa, la restauración pide el FONDO (null).
 *  5. Una posición a mitad se restaura con la MISMA distancia al fondo,
 *     aunque el contenedor cambie de alto o lleguen mensajes nuevos.
 *
 * Uso: `node scripts/scroll-memory.test.js` (o `npm run test:scroll-memory`)
 */
import assert from 'node:assert/strict';

import {
  BOTTOM_THRESHOLD,
  forgetScroll,
  isAtBottom,
  offsetFromBottom,
  readScrollMemory,
  rememberScroll,
  resolveRestoreScroll
} from '../src/utils/scrollMemory.js';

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

step('offsetFromBottom: distancia al fondo, con piso en 0', () => {
  assert.equal(offsetFromBottom({ scrollHeight: 1000, scrollTop: 400, clientHeight: 400 }), 200);
  assert.equal(offsetFromBottom({ scrollHeight: 1000, scrollTop: 600, clientHeight: 400 }), 0);
  // Contenedor sin alto (todavía no renderizado) no rompe.
  assert.equal(offsetFromBottom({}), 0);
  assert.equal(offsetFromBottom(), 0);
});

step('isAtBottom: dentro del umbral estamos "pegados al fondo"', () => {
  assert.equal(isAtBottom(0), true);
  assert.equal(isAtBottom(BOTTOM_THRESHOLD - 1), true);
  assert.equal(isAtBottom(BOTTOM_THRESHOLD), true);
  assert.equal(isAtBottom(BOTTOM_THRESHOLD + 1), false);
  assert.equal(isAtBottom(500), false);
  // Umbral propio (y negativo cae a 0: nunca marca todo como "al fondo").
  assert.equal(isAtBottom(50, 100), true);
  assert.equal(isAtBottom(10, -5), false);
});

step('rememberScroll: guarda por key, ignora key vacía y normaliza el valor', () => {
  rememberScroll('t1', 120);
  assert.equal(readScrollMemory('t1'), 120);
  // Nunca negativo y nunca NaN.
  rememberScroll('t2', -30);
  assert.equal(readScrollMemory('t2'), 0);
  rememberScroll('t3', 'no-numero');
  assert.equal(readScrollMemory('t3'), 0);
  // Sin key no se guarda nada.
  rememberScroll('', 50);
  assert.equal(readScrollMemory(''), null);
});

step('readScrollMemory / forgetScroll: null si no hay nada guardado', () => {
  assert.equal(readScrollMemory('desconocida'), null);
  assert.equal(readScrollMemory(null), null);
  rememberScroll('t4', 200);
  forgetScroll('t4');
  assert.equal(readScrollMemory('t4'), null);
});

step('resolveRestoreScroll: sin memoria previa se va al FONDO (null)', () => {
  assert.equal(resolveRestoreScroll('nueva', { scrollHeight: 900, clientHeight: 300 }), null);
  // Pegado al fondo también es "fondo".
  rememberScroll('pegada', 0);
  assert.equal(resolveRestoreScroll('pegada', { scrollHeight: 900, clientHeight: 300 }), null);
  rememberScroll('casi', BOTTOM_THRESHOLD - 1);
  assert.equal(resolveRestoreScroll('casi', { scrollHeight: 900, clientHeight: 300 }), null);
});

step('resolveRestoreScroll: a mitad se conserva la distancia al fondo', () => {
  rememberScroll('mitad', 200);
  // scrollTop = scrollHeight - clientHeight - distanciaAlFondo = 1000 - 400 - 200
  assert.equal(resolveRestoreScroll('mitad', { scrollHeight: 1000, clientHeight: 400 }), 400);
  // Si llegaron mensajes nuevos (contenedor más alto), la MISMA distancia al
  // fondo deja la vista donde el usuario la dejó.
  assert.equal(resolveRestoreScroll('mitad', { scrollHeight: 1600, clientHeight: 400 }), 1000);
  // Si el contenedor se achica hasta que no entra, no da negativo.
  assert.equal(resolveRestoreScroll('mitad', { scrollHeight: 300, clientHeight: 400 }), 0);
});

step('integración: lo guardado tras crecer el contenedor se restaura igual', () => {
  // El usuario deja la conversación en el punto medio.
  rememberScroll('flujo', offsetFromBottom({ scrollHeight: 1000, scrollTop: 400, clientHeight: 400 }));
  assert.equal(readScrollMemory('flujo'), 200);
  // Llegan mensajes nuevos y el scroll del usuario NO se movió (scrollTop 400).
  rememberScroll('flujo', offsetFromBottom({ scrollHeight: 1600, scrollTop: 400, clientHeight: 400 }));
  // Al remontar (modo foco, cambio de panel) vuelve a la misma altura de vista.
  assert.equal(resolveRestoreScroll('flujo', { scrollHeight: 1600, clientHeight: 400 }), 400);
});

console.log(`\nresult: ${failed === 0 ? 'PASS' : 'FAIL'} (${passed} passed, ${failed} failed)`);
process.exit(failed === 0 ? 0 : 1);

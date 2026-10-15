/**
 * task-labels.test.js
 * ---------------------------------------------------------------------------
 * Verifica la traducción al español de los valores CRUDOS que devuelve la API de
 * Acme (`frontend/src/utils/taskLabels.js`). La lógica interna sigue usando
 * los valores crudos; acá solo se decide qué texto ve el usuario.
 *
 * Por qué existe este test: el mapa es una TABLA DE DATOS que se queda vieja en
 * silencio. Si la API empieza a mandar un tipo nuevo y nadie lo agrega, el valor
 * crudo se filtra a la interfaz en MAYÚSCULAS y nadie se entera hasta que alguien
 * lo ve en pantalla. Estos casos fijan tanto lo traducido como el fallback.
 *
 * No toca Vue ni el DOM.
 *
 * Uso: `node scripts/task-labels.test.js`
 */
import assert from 'node:assert/strict';

import { taskStatusLabel, taskTypeLabel } from '../src/utils/taskLabels.js';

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

console.log('=== task-labels test: valores crudos -> español ===\n');

// --- Estados --------------------------------------------------------------
step('PENDING se muestra como Pendiente', () => {
  assert.equal(taskStatusLabel('PENDING'), 'Pendiente');
});

step('FAILED_TESTING se muestra como Prueba fallida', () => {
  assert.equal(taskStatusLabel('FAILED_TESTING'), 'Prueba fallida');
});

// --- Tipos de incidencia --------------------------------------------------
step('BUG se muestra como Error', () => {
  assert.equal(taskTypeLabel('BUG'), 'Error');
});

step('NEW se muestra como Nuevo', () => {
  assert.equal(taskTypeLabel('NEW'), 'Nuevo');
});

step('IMPROVEMENT se muestra como Mejora', () => {
  assert.equal(taskTypeLabel('IMPROVEMENT'), 'Mejora');
});

// --- Fallback: lo que NO está en el mapa ----------------------------------
step('un estado desconocido cae al valor crudo (no inventa traducción)', () => {
  assert.equal(taskStatusLabel('OTRO_ESTADO'), 'OTRO_ESTADO');
});

step('un tipo desconocido cae al valor crudo', () => {
  assert.equal(taskTypeLabel('OTRO_TIPO'), 'OTRO_TIPO');
});

step('sin valor se muestra un guion, no un hueco', () => {
  assert.equal(taskStatusLabel(''), '—');
  assert.equal(taskStatusLabel(null), '—');
  assert.equal(taskStatusLabel(undefined), '—');
  assert.equal(taskTypeLabel(''), '—');
  assert.equal(taskTypeLabel(null), '—');
  assert.equal(taskTypeLabel(undefined), '—');
});

step('el match es EXACTO: en minúscula no traduce (la API manda mayúsculas)', () => {
  // Comportamiento documentado a propósito: si esto cambia, tiene que ser una
  // decisión (normalizar), no un accidente.
  assert.equal(taskTypeLabel('improvement'), 'improvement');
});

step('un valor no-string se devuelve tal cual (la API siempre manda string)', () => {
  // La función NO convierte el fallback a texto: devuelve lo que recibió. La API
  // manda strings, así que esto es un borde defensivo, no un caso de uso.
  assert.equal(taskStatusLabel(42), 42);
  assert.equal(taskTypeLabel(0), '—');
});

console.log(`\nresult: ${failed === 0 ? 'PASS' : 'FAIL'} (${passed} passed, ${failed} failed)`);
process.exit(failed === 0 ? 0 : 1);

/**
 * runLimiter.test.js
 * ---------------------------------------------------------------------------
 * Verifica el limitador de ejecuciones compartido: cupos, cola FIFO, la
 * POSICIÓN de cada trabajo en la cola (lo que el proyecto muestra como
 * "En cola #N") y el aviso `onChange` que dispara el refresco.
 *
 * Uso: `node scripts/runLimiter.test.js`
 */
import assert from 'node:assert/strict';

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

console.log('=== runLimiter test: cupos, cola FIFO y posición ===\n');

const { createRunLimiter } = await import('../src/runLimiter.js');

step('con cupo: arranca ya y la posición es 0', () => {
  const limiter = createRunLimiter({ max: 1 });
  let startedCount = 0;
  const a = limiter.enqueue(() => {
    startedCount += 1;
  });
  assert.equal(a.started, true);
  assert.equal(a.position(), 0);
  assert.equal(startedCount, 1);
});

step('sin cupo: queda en cola con posición 1 y 2 en orden FIFO', () => {
  const limiter = createRunLimiter({ max: 1 });
  limiter.enqueue(() => {}); // ocupa el único cupo
  const b = limiter.enqueue(() => {});
  const c = limiter.enqueue(() => {});
  assert.equal(b.started, false);
  assert.equal(c.started, false);
  assert.equal(b.position(), 1);
  assert.equal(c.position(), 2);
});

step('release: arranca la primera de la cola y la siguiente pasa a #1', () => {
  const limiter = createRunLimiter({ max: 1 });
  const order = [];
  limiter.enqueue(() => order.push('a'));
  const b = limiter.enqueue(() => order.push('b'));
  const c = limiter.enqueue(() => order.push('c'));
  limiter.release(); // termina 'a' -> arranca 'b'
  assert.deepEqual(order, ['a', 'b']);
  assert.equal(b.position(), 0);
  assert.equal(c.position(), 1);
  limiter.release(); // termina 'b' -> arranca 'c'
  assert.deepEqual(order, ['a', 'b', 'c']);
});

step('cancel: saca el ticket de la cola y reajusta la posición', () => {
  const limiter = createRunLimiter({ max: 1 });
  limiter.enqueue(() => {});
  const b = limiter.enqueue(() => {});
  const c = limiter.enqueue(() => {});
  assert.equal(b.position(), 1);
  assert.equal(c.position(), 2);
  assert.equal(b.cancel(), true);
  assert.equal(b.position(), 0);
  assert.equal(c.position(), 1);
});

step('onChange: avisa al encolar y al liberar, y deja de avisar al desuscribir', () => {
  const limiter = createRunLimiter({ max: 1 });
  let changes = 0;
  const off = limiter.onChange(() => {
    changes += 1;
  });
  limiter.enqueue(() => {});
  limiter.enqueue(() => {});
  assert.ok(changes >= 2, `esperaba >= 2 avisos, llegaron ${changes}`);
  const before = changes;
  limiter.release();
  assert.ok(changes > before, 'release debe avisar');
  off();
  const afterOff = changes;
  limiter.release();
  assert.equal(changes, afterOff, 'tras desuscribir no debe avisar');
});

step('max 0: sin límite, todo arranca ya', () => {
  const limiter = createRunLimiter({ max: 0 });
  const a = limiter.enqueue(() => {});
  const b = limiter.enqueue(() => {});
  const c = limiter.enqueue(() => {});
  assert.deepEqual([a.started, b.started, c.started], [true, true, true]);
});

step('setMax: subir el límite re-empuja la cola en orden', () => {
  const limiter = createRunLimiter({ max: 2 });
  const order = [];
  limiter.enqueue(() => order.push('a'));
  limiter.enqueue(() => order.push('b'));
  const c = limiter.enqueue(() => order.push('c')); // espera
  const d = limiter.enqueue(() => order.push('d')); // espera
  assert.equal(c.started, false);
  limiter.setMax(3); // aparece un cupo: arranca 'c', 'd' sigue en cola
  assert.equal(c.position(), 0);
  assert.equal(d.position(), 1);
  assert.deepEqual(order, ['a', 'b', 'c']);
});

console.log(`\nresult: ${failed === 0 ? 'PASS' : 'FAIL'} (${passed} passed, ${failed} failed)`);
process.exit(failed === 0 ? 0 : 1);

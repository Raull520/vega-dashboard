/**
 * gizmo-parts.test.js
 * ---------------------------------------------------------------------------
 * Verifica las funciones PURAS de `gizmoParts.js`, que convierten las `part`
 * del JSONL de opencode (razonamiento y tool calls) en líneas de texto para
 * los streams `thought` y `system`.
 *
 * No toca procesos ni red: son funciones puras.
 *
 * Uso: `node scripts/gizmo-parts.test.js`
 */
import assert from 'node:assert/strict';

import { thoughtLineForPart, toolErrorLine, subagentFromPart } from '../src/gizmoParts.js';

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

console.log('=== gizmo-parts test: reasoning/tool -> thought + error visible ===\n');

// --- thoughtLineForPart: reasoning ----------------------------------------
step('reasoning con texto -> "+ Thought:" en UNA línea', () => {
  const line = thoughtLineForPart({ type: 'reasoning', text: 'pienso\ncosas   raras' });
  assert.equal(line, '+ Thought: pienso cosas raras');
});

step('reasoning sin texto -> null', () => {
  assert.equal(thoughtLineForPart({ type: 'reasoning', text: '' }), null);
  assert.equal(thoughtLineForPart({ type: 'reasoning' }), null);
});

step('reasoning con texto no-string -> null', () => {
  assert.equal(thoughtLineForPart({ type: 'reasoning', text: 123 }), null);
  assert.equal(thoughtLineForPart({ type: 'reasoning', text: null }), null);
});

step('reasoning NO recorta: devuelve el texto completo en una línea', () => {
  const text = 'x'.repeat(5000);
  const line = thoughtLineForPart({ type: 'reasoning', text });
  assert.equal(line, `+ Thought: ${text}`);
});

step('reasoning colapsa saltos y espacios sin perder contenido', () => {
  const line = thoughtLineForPart({ type: 'reasoning', text: 'uno\n   dos\n\n tres' });
  assert.equal(line, '+ Thought: uno dos tres');
});

// --- thoughtLineForPart: tool ---------------------------------------------
step('tool completado -> "⊙ <tool> · <status>"', () => {
  const line = thoughtLineForPart({ type: 'tool', tool: 'glob', state: { status: 'completed' } });
  assert.equal(line, '⊙ glob · completed');
});

step('tool con error -> incluye — error corto', () => {
  const line = thoughtLineForPart({
    type: 'tool',
    tool: 'glob',
    state: { status: 'error', error: 'The user\nrejected permission' }
  });
  assert.equal(line, '⊙ glob · error — error: The user rejected permission');
});

step('tool con error y error largo se trunca (~300 chars)', () => {
  const line = thoughtLineForPart({ type: 'tool', tool: 'x', state: { status: 'error', error: 'e'.repeat(900) } });
  assert.ok(line.includes('error: '), 'debe incluir el error');
  assert.ok(line.length <= '⊙ x · error — error: '.length + 301, `demasiado larga: ${line.length}`);
});

step('tool con campos faltantes no lanza', () => {
  assert.doesNotThrow(() => thoughtLineForPart({ type: 'tool' }));
  assert.doesNotThrow(() => thoughtLineForPart({ type: 'tool', tool: 'glob' }));
});

// --- thoughtLineForPart: otros tipos / inválidos --------------------------
step('tipo distinto de reasoning/tool -> null', () => {
  assert.equal(thoughtLineForPart({ type: 'text', text: 'hola' }), null);
  assert.equal(thoughtLineForPart({ type: 'step_finish', part: {} }), null);
  assert.equal(thoughtLineForPart({}), null);
});

step('input inválido (null/undefined/number) -> null', () => {
  assert.equal(thoughtLineForPart(null), null);
  assert.equal(thoughtLineForPart(undefined), null);
  assert.equal(thoughtLineForPart('reasoning'), null);
  assert.equal(thoughtLineForPart(42), null);
});

// --- toolErrorLine --------------------------------------------------------
step('toolErrorLine devuelve línea visible con el error', () => {
  const line = toolErrorLine({
    type: 'tool',
    tool: 'glob',
    state: { status: 'error', error: 'permission denied' }
  });
  assert.equal(line, '⚠ Herramienta glob falló: permission denied');
});

step('toolErrorLine colapsa saltos y trunca', () => {
  const line = toolErrorLine({ type: 'tool', tool: 'x', state: { status: 'error', error: 'a\nb   c' } });
  assert.equal(line, '⚠ Herramienta x falló: a b c');
  const long = toolErrorLine({ type: 'tool', tool: 'x', state: { status: 'error', error: 'e'.repeat(900) } });
  assert.ok(long.length <= '⚠ Herramienta x falló: '.length + 301);
});

step('toolErrorLine -> null si no es una tool con error', () => {
  assert.equal(toolErrorLine({ type: 'tool', tool: 'glob', state: { status: 'completed' } }), null);
  assert.equal(toolErrorLine({ type: 'reasoning', text: 'x' }), null);
  assert.equal(toolErrorLine(null), null);
  assert.equal(toolErrorLine(undefined), null);
});

// --- subagentFromPart -----------------------------------------------------
step('task completado -> objeto con todos los campos', () => {
  const sub = subagentFromPart({
    type: 'tool',
    tool: 'task',
    callID: 'call_abc',
    state: {
      status: 'completed',
      input: { description: 'Explorar el repo', subagent_type: 'explore', prompt: 'x' },
      output: '<task id="ses_1">ok</task>',
      metadata: {
        parentSessionId: 'ses_parent',
        sessionId: 'ses_child',
        model: { providerID: 'opencode-go', modelID: 'deepseek-v4.1-flash' }
      },
      title: 'Explorar',
      time: { start: 1000, end: 2500 }
    }
  }, '__gizmo__');
  assert.equal(sub.targetId, '__gizmo__');
  assert.equal(sub.key, 'call_abc');
  assert.equal(sub.sessionId, 'ses_child');
  assert.equal(sub.description, 'Explorar el repo');
  assert.equal(sub.subagentType, 'explore');
  assert.deepEqual(sub.model, { providerID: 'opencode-go', modelID: 'deepseek-v4.1-flash' });
  assert.equal(sub.status, 'completed');
  assert.equal(sub.start, 1000);
  assert.equal(sub.end, 2500);
  assert.equal(sub.output, '<task id="ses_1">ok</task>');
});

step('task sin callID -> key cae a metadata.sessionId', () => {
  const sub = subagentFromPart({
    type: 'tool',
    tool: 'task',
    state: { status: 'running', metadata: { sessionId: 'ses_child' } }
  }, 'mod1');
  assert.equal(sub.key, 'ses_child');
});

step('task sin description -> usa title o "Subagente"', () => {
  const withTitle = subagentFromPart({
    type: 'tool',
    tool: 'task',
    state: { status: 'running', title: 'Título del part' }
  }, 'mod1');
  assert.equal(withTitle.description, 'Título del part');
  const bare = subagentFromPart({ type: 'tool', tool: 'task', state: {} }, 'mod1');
  assert.equal(bare.description, 'Subagente');
});

step('task con campos faltantes no lanza y deja null donde corresponde', () => {
  let sub;
  assert.doesNotThrow(() => {
    sub = subagentFromPart({ type: 'tool', tool: 'task' }, 'mod1');
  });
  assert.equal(sub.sessionId, null);
  assert.equal(sub.subagentType, null);
  assert.equal(sub.model, null);
  assert.equal(sub.status, null);
  assert.equal(sub.start, null);
  assert.equal(sub.end, null);
  assert.equal(sub.output, null);
});

step('part que NO es task -> null', () => {
  assert.equal(subagentFromPart({ type: 'tool', tool: 'glob', state: {} }, 'mod1'), null);
  assert.equal(subagentFromPart({ type: 'reasoning', text: 'x' }, 'mod1'), null);
  assert.equal(subagentFromPart(null, 'mod1'), null);
  assert.equal(subagentFromPart(undefined, 'mod1'), null);
  assert.equal(subagentFromPart(42, 'mod1'), null);
});

console.log(`\n=== resultado: ${passed} passed, ${failed} failed ===`);
if (failed > 0) {
  process.exitCode = 1;
}

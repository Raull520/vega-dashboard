/**
 * gizmo-tasks.test.js
 * ---------------------------------------------------------------------------
 * Verifica `summarizeEnvironment` de `gizmo.js` SIN consultar la API real:
 *  1. Agrupa por módulo (clave case-insensitive) y conserva `count`,
 *     `failedTesting` y `nextDate`.
 *  2. Cada módulo trae un array `tasks` con `{ id, status, description, email, date }`.
 *  3. El correo prioriza `created_by` (creador) y cae a `tester_email`.
 *  4. El resultado NO incluye tokens ni URLs.
 *  5. GUARD del archivo del agente: declara EXACTAMENTE una URL de tareas, y es
 *     la de producción. El parser elige por POSICIÓN, así que una segunda URL
 *     volvería a habilitar el enrutado silencioso de la credencial al host de
 *     desarrollo (ver `odd/tasks/app-only-tasks.md`, S3).
 *
 * Uso: `node scripts/gizmo-tasks.test.js`
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { summarizeEnvironment, extractTaskUrls } from '../src/gizmo.js';

// Ruta del archivo del agente del repo (misma que resuelve `gizmo.js`).
const AGENT_FILE = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'agents',
  'gizmo.md'
);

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

// Tareas de muestra: mismo módulo con distinta capitalización, un FAILED_TESTING,
// un correo de creador y otro que solo trae `tester_email`.
const sampleResults = [
  {
    id: 101,
    status: 'FAILED_TESTING',
    description: 'Falla el login',
    created_by: 'creator@example.com',
    tester_email: 'tester@example.com',
    task_estimated_resolution_date: '2026-03-01',
    created_at: '2026-02-01T10:30:00.000Z',
    issue_type: 'BUG',
    module: { id: 1, name: 'Movilnet-Seller' }
  },
  {
    id: 102,
    status: 'PENDING',
    description: 'Ajustar reporte',
    created_by: 'pm@example.com',
    task_estimated_resolution_date: '2026-02-10',
    module: { id: 1, name: 'movilnet-seller' }
  },
  {
    id: 103,
    status: 'PENDING',
    description: 'Sin creador explícito',
    tester_email: 'only-tester@example.com',
    module: { id: 2, name: 'OTRO' }
  }
];

console.log('=== gizmo-tasks test: summarizeEnvironment (tareas por entorno) ===\n');

const env = summarizeEnvironment('APP', sampleResults);

step('entorno: conserva name, ok, count y failedTesting', () => {
  assert.equal(env.name, 'APP');
  assert.equal(env.ok, true);
  assert.equal(env.count, 3);
  assert.equal(env.failedTesting, 1);
});

step('agrupación: el mismo módulo con distinta capitalización es una sola entrada', () => {
  assert.equal(env.modules.length, 2);
  const mod = env.modules.find((m) => m.name.toLowerCase() === 'movilnet-seller');
  assert.ok(mod, 'debe existir el módulo movilnet-seller');
  assert.equal(mod.count, 2);
  assert.equal(mod.failedTesting, 1);
  assert.equal(mod.nextDate, '2026-02-10');
});

step('orden: primero el módulo con fecha más próxima y sin fecha al final', () => {
  assert.equal(env.modules[0].name.toLowerCase(), 'movilnet-seller');
  assert.equal(env.modules[1].name, 'OTRO');
  assert.equal(env.modules[1].nextDate, null);
});

step('tasks: cada tarea trae id/status/description/email/date/createdAt/issueType', () => {
  const mod = env.modules.find((m) => m.name.toLowerCase() === 'movilnet-seller');
  assert.equal(Array.isArray(mod.tasks), true);
  assert.equal(mod.tasks.length, 2);
  for (const task of mod.tasks) {
    assert.deepEqual(Object.keys(task).sort(), [
      'createdAt',
      'date',
      'description',
      'email',
      'id',
      'issueType',
      'status'
    ]);
  }
  const t1 = mod.tasks.find((t) => t.id === 101);
  assert.equal(t1.createdAt, '2026-02-01T10:30:00.000Z');
  assert.equal(t1.issueType, 'BUG');
  const t2 = mod.tasks.find((t) => t.id === 102);
  assert.equal(t2.createdAt, null);
  assert.equal(t2.issueType, '');
});

step('email: prefiere created_by (creador) sobre tester_email', () => {
  const mod = env.modules.find((m) => m.name.toLowerCase() === 'movilnet-seller');
  const t1 = mod.tasks.find((t) => t.id === 101);
  const t2 = mod.tasks.find((t) => t.id === 102);
  assert.equal(t1.email, 'creator@example.com');
  assert.equal(t1.status, 'FAILED_TESTING');
  assert.equal(t1.description, 'Falla el login');
  assert.equal(t1.date, '2026-03-01');
  assert.equal(t2.email, 'pm@example.com');
  assert.equal(t2.date, '2026-02-10');
});

step('email: cae a tester_email cuando no hay created_by', () => {
  const mod = env.modules.find((m) => m.name === 'OTRO');
  assert.equal(mod.tasks[0].email, 'only-tester@example.com');
  assert.equal(mod.tasks[0].date, null);
});

step('seguridad: el resumen no incluye tokens ni URLs', () => {
  const serialized = JSON.stringify(env).toLowerCase();
  assert.equal(serialized.includes('token'), false, 'no debe aparecer token');
  assert.equal(serialized.includes('http'), false, 'no debe aparecer una URL');
  assert.equal(serialized.includes('bearer'), false, 'no debe aparecer el esquema de auth');
  for (const module of env.modules) {
    assert.equal('token' in module, false);
    assert.equal('url' in module, false);
  }
});

// --- GUARD del archivo del agente (ver S3 en odd/tasks/app-only-tasks.md) ---
step('GUARD: agents/gizmo.md declara EXACTAMENTE una URL de tareas', () => {
  const urls = extractTaskUrls(fs.readFileSync(AGENT_FILE, 'utf8'));
  assert.equal(
    urls.length,
    1,
    `el parser elige la URL por POSICIÓN: con ${urls.length} URLs el token podría ir al host equivocado`
  );
});

step('GUARD: la única URL de tareas es la de PRODUCCIÓN, no la de desarrollo', () => {
  const [url] = extractTaskUrls(fs.readFileSync(AGENT_FILE, 'utf8'));
  assert.ok(!url.includes('/dev/'), `la URL no puede ser la instancia de desarrollo: ${url}`);
  assert.ok(url.includes('api.example.com'), `debe ser la API de producción: ${url}`);
});

step('GUARD: el archivo del agente no usa el token de DEMO', () => {
  const raw = fs.readFileSync(AGENT_FILE, 'utf8');
  assert.ok(
    !raw.includes('$env:GIZMO_DEMO_TOKEN'),
    'no puede quedar una referencia al token de DEMO'
  );
});

step('extractTaskUrls: un bloque de código NO se cuenta como URL', () => {
  // Regresión real: el regex viejo (`/`([^`]*my_tasks[^`]*)`/`) atravesaba los
  // cercos ``` del archivo del agente y capturaba el bloque ENTERO, porque
  // también contiene `my_tasks`. Eso convertía una sola URL real en dos y, con el
  // fail-closed, dejaba al entorno sin configuración.
  const raw = [
    '- URL: `https://api.example.com/task/my_tasks?limit=1`',
    '',
    '```powershell',
    "$uri = 'https://api.example.com/task/my_tasks?limit=1'",
    "Write-Output 'listo'",
    '```'
  ].join('\n');
  assert.equal(extractTaskUrls(raw).length, 1);
});

step('extractTaskUrls: sin URLs devuelve una lista vacía (no lanza)', () => {
  assert.deepEqual(extractTaskUrls(''), []);
  assert.deepEqual(extractTaskUrls(null), []);
  assert.deepEqual(extractTaskUrls('texto sin ninguna url de tareas'), []);
});

console.log(`\nresult: ${failed === 0 ? 'PASS' : 'FAIL'} (${passed} passed, ${failed} failed)`);
process.exit(failed === 0 ? 0 : 1);

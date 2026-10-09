/**
 * service-apis.test.js
 * ---------------------------------------------------------------------------
 * Verifica, SIN red y sin tocar el store real, las funciones de
 * `bridge/src/serviceApis.js`:
 *  1. `buildRequestUrl`: base + path + query, path absoluto, base con basePath,
 *     URL absoluto y query existente preservada.
 *  2. `isMutatingMethod`: POST/PUT/PATCH/DELETE son mutantes; GET/OPTIONS no.
 *  3. Persistencia `addApi`/`getApi`/`updateApiMeta`/`removeApi` contra un archivo
 *     TEMPORAL (vía `SERVICE_APIS_FILE`), sin clobbear `bridge/data/`.
 *  4. Normalización de URL (trim + quitar `#/` y barras finales) y semilla de 7.
 *  5. `executeRequest`: rechaza protocolos no http(s) sin salir a la red.
 *
 * Uso: `node scripts/service-apis.test.js`
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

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

// Store aislado en un directorio temporal (NO toca bridge/data/ real).
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vega-service-apis-'));
const tempStore = path.join(tempDir, 'service-apis.json');
process.env.SERVICE_APIS_FILE = tempStore;

console.log('=== service-apis test: REST + persistencia ===\n');

// Import dinámico tras fijar la variable de entorno.
const {
  normalizeUrl,
  listApis,
  getApi,
  addApi,
  updateApiMeta,
  removeApi,
  buildRequestUrl,
  isMutatingMethod,
  executeRequest
} = await import('../src/serviceApis.js');

// --- buildRequestUrl (puro) ------------------------------------------------

await step('buildRequestUrl: base + path + query', () => {
  const url = buildRequestUrl('http://127.0.0.1:14508', '/issue-functionality', {
    status: 'PENDING'
  });
  assert.equal(url, 'http://127.0.0.1:14508/issue-functionality?status=PENDING');
});

await step('buildRequestUrl: respeta el basePath del servidor (merchant/v1)', () => {
  const url = buildRequestUrl('http://127.0.0.1:42039/merchant/v1', '/orders', { page: 1 });
  assert.equal(url, 'http://127.0.0.1:42039/merchant/v1/orders?page=1');
});

await step('buildRequestUrl: path absoluto con base terminada en barra', () => {
  assert.equal(buildRequestUrl('http://host:8080/', '/orders', null), 'http://host:8080/orders');
});

await step('buildRequestUrl: un path que es URL completo pisa a la base', () => {
  const url = buildRequestUrl('http://ignored:1/x', 'http://other:2/y', { q: 'z' });
  assert.equal(url, 'http://other:2/y?q=z');
});

await step('buildRequestUrl: conserva la query existente y le suma la nueva', () => {
  const url = buildRequestUrl('http://host:8080/api', '/orders?foo=bar', { x: '1', foo: 'baz' });
  const parsed = new URL(url);
  assert.equal(parsed.searchParams.get('foo'), 'baz');
  assert.equal(parsed.searchParams.get('x'), '1');
});

await step('buildRequestUrl: arrays → parámetros repetidos', () => {
  const url = buildRequestUrl('http://host:8080', '/items', { tag: ['a', 'b'] });
  const parsed = new URL(url);
  assert.deepEqual(parsed.searchParams.getAll('tag'), ['a', 'b']);
});

await step('buildRequestUrl: omite valores null/undefined', () => {
  const url = buildRequestUrl('http://host:8080', '/items', { a: null, b: undefined, c: 'ok' });
  const parsed = new URL(url);
  assert.equal(parsed.searchParams.has('a'), false);
  assert.equal(parsed.searchParams.has('b'), false);
  assert.equal(parsed.searchParams.get('c'), 'ok');
});

// --- isMutatingMethod (puro) ----------------------------------------------

await step('isMutatingMethod: POST/PUT/PATCH/DELETE mutan; GET/OPTIONS no', () => {
  assert.equal(isMutatingMethod('POST'), true);
  assert.equal(isMutatingMethod('put'), true);
  assert.equal(isMutatingMethod('Patch'), true);
  assert.equal(isMutatingMethod('DELETE'), true);
  assert.equal(isMutatingMethod('GET'), false);
  assert.equal(isMutatingMethod('OPTIONS'), false);
  assert.equal(isMutatingMethod(undefined), false);
});

// --- normalizeUrl (puro) ---------------------------------------------------

await step('normalizeUrl: recorta, quita #/ y barras finales', () => {
  assert.equal(normalizeUrl('  http://host:1/swagger/#/  '), 'http://host:1/swagger');
  assert.equal(normalizeUrl('http://host:1/swagger/'), 'http://host:1/swagger');
  assert.equal(normalizeUrl('   '), '');
  assert.equal(normalizeUrl(null), '');
});

// --- persistencia (add/get/update/remove) ----------------------------------

await step('semilla: el store arranca con 7 APIs', () => {
  assert.equal(listApis().length, 7);
});

await step('getApi: encuentra una API semilla por URL (con o sin barra final)', () => {
  const api = getApi('http://127.0.0.1:14508/swagger');
  assert.ok(api, 'debe encontrar la API semilla');
  assert.equal(api.title, 'Acme Full Core');
  assert.equal(api.version, '1.0.0');
  assert.equal(api.paths, 882);
  // Con `#/` y barra final debe resolver al mismo registro normalizado.
  assert.equal(getApi('http://127.0.0.1:14508/swagger/#/').url, api.url);
});

await step('addApi: normaliza la URL y no duplica una existente', () => {
  const added = addApi({ url: '  http://new-host:9000/swagger/#/  ' });
  assert.equal(added.ok, true);
  assert.equal(added.api.url, 'http://new-host:9000/swagger');
  assert.equal(listApis().length, 8);

  const again = addApi({ url: 'http://new-host:9000/swagger/' });
  assert.equal(again.ok, true);
  assert.equal(again.api.url, 'http://new-host:9000/swagger');
  assert.equal(listApis().length, 8, 'no debe duplicar');
});

await step('addApi: rechaza una URL vacía', () => {
  const res = addApi({ url: '   ' });
  assert.equal(res.ok, false);
  assert.ok(res.error);
});

await step('updateApiMeta: pisa solo los campos provistos', () => {
  const updated = updateApiMeta('http://new-host:9000/swagger', {
    title: 'Nueva API',
    version: '2.0.0',
    paths: 42
  });
  assert.equal(updated.ok, true);
  assert.equal(updated.api.title, 'Nueva API');
  assert.equal(updated.api.version, '2.0.0');
  assert.equal(updated.api.paths, 42);
  // Una URL desconocida no se puede actualizar.
  assert.equal(updateApiMeta('http://nope:1/x', { title: 'x' }).ok, false);
});

await step('removeApi: borra existente y reporta las inexistentes', () => {
  const removed = removeApi('http://new-host:9000/swagger/');
  assert.equal(removed.ok, true);
  assert.equal(removed.removed, true);
  assert.equal(listApis().length, 7);
  assert.equal(getApi('http://new-host:9000/swagger'), null);

  const missing = removeApi('http://no-existe:1/x');
  assert.equal(missing.ok, true);
  assert.equal(missing.removed, false);
});

await step('round-trip: lo escrito se relee desde el archivo temporal', () => {
  const raw = JSON.parse(fs.readFileSync(tempStore, 'utf8'));
  assert.ok(Array.isArray(raw));
  assert.equal(raw.length, 7);
  assert.ok(raw.every((api) => typeof api.url === 'string' && api.title !== undefined));
});

// --- executeRequest: validaciones sin red ----------------------------------

await step('executeRequest: rechaza URL vacía sin salir a la red', async () => {
  const res = await executeRequest({ method: 'GET', url: '' });
  assert.equal(res.ok, false);
  assert.ok(res.error);
});

await step('executeRequest: rechaza protocolos no http(s)', async () => {
  const res = await executeRequest({ method: 'GET', url: 'ftp://host/file' });
  assert.equal(res.ok, false);
  assert.match(res.error, /Protocolo/i);
});

await step('executeRequest: rechaza una URL inválida', async () => {
  const res = await executeRequest({ method: 'GET', url: 'no-es-una-url' });
  assert.equal(res.ok, false);
  assert.ok(res.error);
});

// Limpieza best-effort del store temporal.
try {
  fs.rmSync(tempDir, { recursive: true, force: true });
} catch {
  // Sin importancia: es un directorio temporal.
}

console.log(`\nresult: ${failed === 0 ? 'PASS' : 'FAIL'} (${passed} passed, ${failed} failed)`);
process.exit(failed === 0 ? 0 : 1);

/**
 * services.test.js
 * ---------------------------------------------------------------------------
 * Verifica, SIN red, las funciones puras de `bridge/src/services.js`:
 *  1. `candidateSpecUrls`: los dos estilos de base (Swagger UI estándar y ruta
 *     custom con el spec en el nivel padre).
 *  2. `extractSpecUrlFromHtml`: referencia relativa (`./swagger.json`) y
 *     absoluta (`/merchant/v1/swagger.json`).
 *  3. `dereferenceSchema`: `$ref` con `enum`, `$ref` anidado y ciclo
 *     autorreferente (guarda de ciclos).
 *  4. `buildFormModel`: `enum` → `select`, marca de `required` y objeto anidado
 *     → `fieldset`.
 *  5. `summarizeSpec`: título/versión/endpoints de un spec OAS3.
 *
 * Los fixtures imitan las formas REALES de los specs de Acme
 * (`IssueFunctionalityRequest`, `Info`, `AcmeIssueFunctionality`).
 *
 * Uso: `node scripts/services.test.js`
 */
import assert from 'node:assert/strict';

import {
  candidateSpecUrls,
  extractSpecUrlFromHtml,
  summarizeSpec,
  dereferenceSchema,
  buildFormModel
} from '../src/services.js';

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

// --- Fixtures (formas reales de los specs de Acme) -----------------------

const STATUS_ENUM = ['PENDING', 'CANCELED', 'COMPLETED', 'PROGRESS', 'PLANNEDIN', 'PAUSED'];

const spec = {
  openapi: '3.0.0',
  info: { title: 'Acme Full Core', version: '1.0.0' },
  servers: [{ url: 'http://127.0.0.1:14508' }],
  tags: [{ name: 'Issue', description: 'Funcionalidades' }],
  paths: {
    '/issue-functionality': {
      get: {
        tags: ['Issue'],
        summary: 'Lista funcionalidades',
        parameters: [
          { name: 'status', in: 'query', required: false, description: 'Filtra por estado', schema: { type: 'string', enum: STATUS_ENUM } },
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }
        ],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/IssueFunctionalityRequest' } } }
        }
      }
    },
    '/acme': {
      post: {
        tags: ['Acme'],
        summary: 'Crea una funcionalidad',
        requestBody: {
          content: { 'application/json': { schema: { $ref: '#/components/schemas/AcmeIssueFunctionality' } } }
        }
      }
    }
  },
  components: {
    schemas: {
      IssueFunctionalityRequest: {
        type: 'object',
        required: ['name', 'status'],
        properties: {
          name: { type: 'string' },
          description: { type: 'string' },
          status: { type: 'string', enum: STATUS_ENUM },
          title: { type: 'string', description: 'Título legible' },
          tags: { type: 'array', items: { type: 'string' }, description: 'Etiquetas' },
          quantity: { type: 'array', items: { type: 'integer', format: 'int32' } },
          states: { type: 'array', items: { type: 'string', enum: STATUS_ENUM } },
          lines: { type: 'array', items: { $ref: '#/components/schemas/Info' } }
        }
      },
      Info: {
        type: 'object',
        properties: {
          created_by: { type: 'string', format: 'uuid' },
          created_by_email: { type: 'string' },
          created_at: { type: 'string', format: 'date-time' },
          updated_by: { type: 'string', format: 'uuid' },
          updated_by_email: { type: 'string' },
          updated_at: { type: 'string', format: 'date-time' }
        }
      },
      AcmeIssueFunctionality: {
        type: 'object',
        properties: {
          info: { $ref: '#/components/schemas/Info' },
          status: { type: 'string', enum: STATUS_ENUM }
        }
      },
      Node: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          children: { type: 'array', items: { $ref: '#/components/schemas/Node' } }
        }
      }
    }
  }
};

console.log('=== services test: resolver + parser ===\n');

// --- candidateSpecUrls -----------------------------------------------------

step('candidateSpecUrls: base de Swagger UI estándar (<base>/swagger/)', () => {
  const urls = candidateSpecUrls('http://127.0.0.1:14508/swagger/');
  assert.ok(urls.includes('http://127.0.0.1:14508/swagger/swagger.json'));
  assert.ok(urls.includes('http://127.0.0.1:14508/swagger/openapi.json'));
  // El hijo se propone antes que el padre.
  assert.ok(
    urls.indexOf('http://127.0.0.1:14508/swagger/swagger.json') <
      urls.indexOf('http://127.0.0.1:14508/swagger.json')
  );
});

step('candidateSpecUrls: base de ruta custom (spec en el nivel padre)', () => {
  const urls = candidateSpecUrls('http://127.0.0.1:42039/merchant/v1/swagger');
  assert.ok(urls.includes('http://127.0.0.1:42039/merchant/v1/swagger.json'));
  assert.ok(urls.includes('http://127.0.0.1:42039/merchant/v1/openapi.json'));
});

step('candidateSpecUrls: normaliza #/ y barras finales', () => {
  const urls = candidateSpecUrls('http://host:14508/swagger/#/');
  assert.equal(urls[0], 'http://host:14508/swagger/swagger.json');
  assert.ok(urls.every((url) => !url.includes('#') && !url.endsWith('/swagger/')));
  // Sin duplicados.
  assert.equal(new Set(urls).size, urls.length);
});

// --- extractSpecUrlFromHtml ------------------------------------------------

step('extractSpecUrlFromHtml: referencia relativa contra index.html', () => {
  const html = '<script>SwaggerUIBundle({ url: "./swagger.json" });</script>';
  const found = extractSpecUrlFromHtml(html, 'http://host:14508/swagger/index.html');
  assert.equal(found, 'http://host:14508/swagger/swagger.json');
});

step('extractSpecUrlFromHtml: referencia relativa contra una base sin barra final', () => {
  const html = 'url: "./swagger.json"';
  const found = extractSpecUrlFromHtml(html, 'http://host:14508/swagger');
  assert.equal(found, 'http://host:14508/swagger/swagger.json');
});

step('extractSpecUrlFromHtml: referencia absoluta (merchant)', () => {
  const html = '<script>SwaggerUIBundle({ "url": "/merchant/v1/swagger.json" });</script>';
  const found = extractSpecUrlFromHtml(html, 'http://127.0.0.1:42039/merchant/v1/swagger');
  assert.equal(found, 'http://127.0.0.1:42039/merchant/v1/swagger.json');
});

step('extractSpecUrlFromHtml: sin referencias devuelve null', () => {
  assert.equal(extractSpecUrlFromHtml('<html>nada</html>', 'http://host/'), null);
});

// --- dereferenceSchema -----------------------------------------------------

step('dereferenceSchema: $ref con enum', () => {
  const deref = dereferenceSchema(spec, { $ref: '#/components/schemas/IssueFunctionalityRequest' });
  assert.equal(deref.type, 'object');
  assert.deepEqual(deref.properties.status.enum, STATUS_ENUM);
  assert.deepEqual(deref.properties.name, { type: 'string' });
});

step('dereferenceSchema: $ref anidado (AcmeIssueFunctionality.info → Info)', () => {
  const deref = dereferenceSchema(spec, { $ref: '#/components/schemas/AcmeIssueFunctionality' });
  const info = deref.properties.info;
  assert.equal(info.type, 'object');
  assert.equal(info.properties.created_by.type, 'string');
  assert.equal(info.properties.created_by.format, 'uuid');
  assert.equal(info.properties.created_at.format, 'date-time');
  assert.deepEqual(deref.properties.status.enum, STATUS_ENUM);
});

step('dereferenceSchema: ciclo autorreferente se corta con la guarda', () => {
  const deref = dereferenceSchema(spec, { $ref: '#/components/schemas/Node' });
  const items = deref.properties.children.items;
  assert.equal(items.circular, true);
  assert.equal(items.$ref, '#/components/schemas/Node');
  // El primer nivel sí se resolvió.
  assert.equal(deref.properties.name.type, 'string');
});

step('dereferenceSchema: fusiona hermanos de un $ref', () => {
  const deref = dereferenceSchema(spec, {
    $ref: '#/components/schemas/IssueFunctionalityRequest',
    description: 'con hermano'
  });
  assert.equal(deref.description, 'con hermano');
  assert.deepEqual(deref.properties.status.enum, STATUS_ENUM);
});

// --- buildFormModel --------------------------------------------------------

step('buildFormModel: enum → select, required y objeto anidado → fieldset', () => {
  const endpoint = summarizeSpec(spec, 'http://127.0.0.1:14508/swagger/swagger.json').endpoints.find(
    (item) => item.path === '/issue-functionality'
  );
  const form = buildFormModel(spec, endpoint);

  // query: enum → select.
  const queryStatus = form.query.find((field) => field.name === 'status');
  assert.equal(queryStatus.control, 'select');
  assert.equal(queryStatus.enum.length, STATUS_ENUM.length);

  // path: required + uuid.
  const pathId = form.path.find((field) => field.name === 'id');
  assert.equal(pathId.control, 'uuid');
  assert.equal(pathId.required, true);

  // body: required marcado según el schema.
  const bodyName = form.body.find((field) => field.name === 'name');
  const bodyDescription = form.body.find((field) => field.name === 'description');
  assert.equal(bodyName.required, true);
  assert.equal(bodyDescription.required, false);
});

step('buildFormModel: objeto anidado → fieldset recursivo', () => {
  const endpoint = summarizeSpec(spec, 'http://127.0.0.1:14508/swagger/swagger.json').endpoints.find(
    (item) => item.path === '/acme'
  );
  const form = buildFormModel(spec, endpoint, 'POST');
  const info = form.body.find((field) => field.name === 'info');
  assert.equal(info.control, 'fieldset');
  assert.ok(Array.isArray(info.nested));
  const createdBy = info.nested.find((field) => field.name === 'created_by');
  assert.equal(createdBy.control, 'uuid');
  assert.equal(createdBy.required, false);
});

step('buildFormModel: requestBody requerido del IssueFunctionalityRequest', () => {
  const endpoint = {
    method: 'POST',
    params: [],
    requestBody: {
      content: { 'application/json': { schema: { $ref: '#/components/schemas/IssueFunctionalityRequest' } } }
    }
  };
  const form = buildFormModel(spec, endpoint);
  const status = form.body.find((field) => field.name === 'status');
  assert.equal(status.control, 'select');
  assert.equal(status.required, true);
});

step('buildFormModel: description desde el parámetro y desde la propiedad del schema', () => {
  const endpoint = summarizeSpec(spec, 'http://127.0.0.1:14508/swagger/swagger.json').endpoints.find(
    (item) => item.path === '/issue-functionality'
  );
  const form = buildFormModel(spec, endpoint);

  // La descripción del parámetro gana cuando existe.
  const queryStatus = form.query.find((field) => field.name === 'status');
  assert.equal(queryStatus.description, 'Filtra por estado');

  // La descripción de la propiedad del schema se propaga al campo del body.
  const bodyTitle = form.body.find((field) => field.name === 'title');
  assert.equal(bodyTitle.description, 'Título legible');

  // Sin descripción en ninguno de los dos lados → null (clave siempre presente).
  const bodyName = form.body.find((field) => field.name === 'name');
  assert.equal(bodyName.description, null);
});

step('buildFormModel: array expone itemsType/itemsFormat/itemsEnum', () => {
  const endpoint = summarizeSpec(spec, 'http://127.0.0.1:14508/swagger/swagger.json').endpoints.find(
    (item) => item.path === '/issue-functionality'
  );
  const form = buildFormModel(spec, endpoint);

  // array de strings: primitivo, sin nested.
  const tags = form.body.find((field) => field.name === 'tags');
  assert.equal(tags.control, 'list');
  assert.equal(tags.itemsType, 'string');
  assert.equal(tags.itemsFormat, null);
  assert.equal(tags.itemsEnum, null);
  assert.equal(tags.nested, null);

  // array de enteros con formato.
  const quantity = form.body.find((field) => field.name === 'quantity');
  assert.equal(quantity.itemsType, 'integer');
  assert.equal(quantity.itemsFormat, 'int32');

  // array de enum: itemsEnum con los valores reales.
  const states = form.body.find((field) => field.name === 'states');
  assert.equal(states.itemsType, 'string');
  assert.deepEqual(states.itemsEnum, STATUS_ENUM);

  // array de objetos ($ref): itemsType object y nested para recursar.
  const lines = form.body.find((field) => field.name === 'lines');
  assert.equal(lines.itemsType, 'object');
  assert.ok(Array.isArray(lines.nested));
});

// --- summarizeSpec ---------------------------------------------------------

step('summarizeSpec: título, versión, openapi, apiBase, tags y endpoints', () => {
  const summary = summarizeSpec(spec, 'http://127.0.0.1:14508/swagger/swagger.json');
  assert.equal(summary.title, 'Acme Full Core');
  assert.equal(summary.version, '1.0.0');
  assert.equal(summary.openapi, '3.0.0');
  assert.equal(summary.apiBase, 'http://127.0.0.1:14508');
  assert.ok(summary.tags.includes('Issue'));
  assert.ok(summary.tags.includes('Acme'));
  const get = summary.endpoints.find((item) => item.method === 'GET');
  assert.equal(get.path, '/issue-functionality');
  assert.equal(get.summary, 'Lista funcionalidades');
  assert.ok(Array.isArray(get.params));
  assert.ok(get.requestBody);
});

step('summarizeSpec: tolera Swagger 2.0 (openapi vacío + scheme/host/basePath)', () => {
  const swagger2 = {
    swagger: '2.0',
    openapi: '',
    info: { title: 'Merchant', version: 'v1.0.0' },
    schemes: ['http'],
    host: '127.0.0.1:42039',
    basePath: '/merchant/v1',
    paths: {
      '/orders': {
        post: {
          tags: ['orders'],
          parameters: [{ name: 'body', in: 'body', required: true, schema: { type: 'object', properties: { id: { type: 'string' } } } }]
        }
      }
    }
  };
  const summary = summarizeSpec(swagger2, 'http://127.0.0.1:42039/merchant/v1/swagger.json');
  assert.equal(summary.openapi, '2.0');
  assert.equal(summary.apiBase, 'http://127.0.0.1:42039/merchant/v1');
  const post = summary.endpoints.find((item) => item.method === 'POST');
  assert.ok(post.requestBody, 'el parámetro in:body se sintetiza como requestBody');
});

console.log(`\nresult: ${failed === 0 ? 'PASS' : 'FAIL'} (${passed} passed, ${failed} failed)`);
process.exit(failed === 0 ? 0 : 1);

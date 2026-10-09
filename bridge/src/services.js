/**
 * services.js
 * ---------------------------------------------------------------------------
 * Responsabilidad: dar soporte del lado del bridge al panel de Servicios
 * (explorador de APIs OpenAPI/Swagger). Resuelve la URL real del spec a partir
 * de una ruta de Swagger UI, parsea el spec, aplana los `$ref` con guarda de
 * ciclos, arma el modelo del formulario adaptativo y hace el fetch de red con
 * fallbacks y cache SOLO en memoria (nunca en disco).
 *
 * Todas las funciones de parseo son PURAS y testeables sin red
 * (`bridge/scripts/services.test.js`). Únicamente `fetchSpec` toca la red.
 *
 * Patrones de descubrimiento que soporta:
 *  - Swagger UI estándar: `<base>/swagger/` → spec en `<base>/swagger/swagger.json`.
 *  - UI custom / ruta absoluta: `<base>/merchant/v1/swagger` → HTML con
 *    `url: "/merchant/v1/swagger.json"` (el spec vive en el nivel padre).
 */

// Métodos HTTP que reconocemos dentro de un path item.
const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'trace'];

// Cache en memoria (por sesión del bridge). Se descarta al recargar el proceso;
// nunca se persiste en disco. Un `refresh` explícito la ignora.
const SPEC_CACHE_TTL_MS = 5 * 60 * 1000;
const specCache = new Map();

/**
 * Normaliza una URL base de Swagger UI: quita el fragmento (`#/`, `#!/`, …) y
 * las barras finales. Devuelve `''` si no hay una cadena utilizable.
 */
function normalizeBase(baseUrl) {
  if (typeof baseUrl !== 'string') {
    return '';
  }
  let value = baseUrl.trim();
  if (!value) {
    return '';
  }
  value = value.replace(/#.*$/, '');
  value = value.replace(/\/+$/, '');
  return value;
}

/** Devuelve la URL del nivel padre (sin el último segmento de path). */
function parentBase(base) {
  try {
    const url = new URL(base);
    const segments = url.pathname.split('/').filter(Boolean);
    if (segments.length === 0) {
      return '';
    }
    segments.pop();
    url.pathname = '/' + segments.join('/');
    url.search = '';
    url.hash = '';
    return url.toString().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

/** Quita duplicados preservando el orden de aparición. */
function dedupe(list) {
  const seen = new Set();
  const out = [];
  for (const item of list) {
    if (!seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

/**
 * Resuelve una referencia contra el URL de la página. Si la base parece un
 * directorio (su último segmento no tiene extensión) y no termina en barra, la
 * tratamos como carpeta para que `./x.json` resuelva dentro de ella (patrón de
 * Swagger UI estándar). Devuelve `null` si no se puede resolver.
 */
function resolveUrl(ref, pageUrl) {
  if (typeof ref !== 'string' || !ref.trim()) {
    return null;
  }
  try {
    let base = pageUrl;
    if (base) {
      const parsed = new URL(base);
      const lastSegment = parsed.pathname.split('/').pop() || '';
      if (!base.endsWith('/') && !lastSegment.includes('.')) {
        base = base + '/';
      }
    }
    return new URL(ref, base).toString();
  } catch {
    return null;
  }
}

/**
 * Devuelve una lista ORDENADA de URLs candidatas a contener el spec, para una
 * base de Swagger UI. Cubre el estilo estándar (`<base>/swagger/`) y el de ruta
 * absoluta (`<base>/merchant/v1/swagger`). Se prueban primero los JSON directos
 * (hijo y padre) y al final la propia base / su `index.html` como páginas de
 * descubrimiento.
 */
export function candidateSpecUrls(baseUrl) {
  const base = normalizeBase(baseUrl);
  if (!base) {
    return [];
  }
  const parent = parentBase(base);
  const urls = [`${base}/swagger.json`, `${base}/openapi.json`];
  if (parent && parent !== base) {
    urls.push(`${parent}/swagger.json`, `${parent}/openapi.json`);
  }
  urls.push(base, `${base}/index.html`);
  return dedupe(urls);
}

/**
 * Escanea el HTML (o JS de inicialización) de una Swagger UI buscando
 * referencias `url:` y las resuelve contra el URL de la página. Acepta tanto el
 * formato relativo (`./swagger.json`) como el absoluto
 * (`/merchant/v1/swagger.json`). Devuelve el primer URL de spec resuelto o
 * `null`.
 */
export function extractSpecUrlFromHtml(html, pageUrl) {
  if (typeof html !== 'string') {
    return null;
  }
  const matches = [];
  const pattern = /\burl\b["']?\s*:\s*["']([^"']+)["']/gi;
  let match;
  while ((match = pattern.exec(html)) !== null) {
    matches.push(match[1]);
  }
  const resolved = matches.map((ref) => resolveUrl(ref, pageUrl)).filter(Boolean);
  if (resolved.length === 0) {
    return null;
  }
  // Preferimos una referencia que parezca un spec (json/yaml) sobre otra cualquiera.
  const specLike = resolved.find((url) => /\.(json|ya?ml)(\?|#|$)/i.test(url));
  return specLike || resolved[0];
}

/** Resuelve la URL base de la API a partir del spec y su URL de origen. */
function resolveApiBase(spec, sourceUrl) {
  let raw = '';
  if (Array.isArray(spec.servers) && spec.servers[0] && spec.servers[0].url) {
    raw = spec.servers[0].url;
  } else if (spec.host) {
    const scheme = (Array.isArray(spec.schemes) && spec.schemes[0]) || 'http';
    raw = `${scheme}://${spec.host}${spec.basePath || ''}`;
  }
  if (raw) {
    try {
      return new URL(raw, sourceUrl || undefined).toString().replace(/\/+$/, '');
    } catch {
      return raw;
    }
  }
  try {
    return new URL(sourceUrl).origin;
  } catch {
    return '';
  }
}

/**
 * Tolera Swagger 2.0: si no hay `requestBody` (OAS3), sintetiza uno desde el
 * parámetro `in: body` del propio listado de parámetros.
 */
function extractRequestBody(operation, params) {
  if (operation && operation.requestBody) {
    return operation.requestBody;
  }
  const bodyParam = (params || []).find((param) => param && param.in === 'body' && param.schema);
  if (bodyParam) {
    return {
      required: Boolean(bodyParam.required),
      content: { 'application/json': { schema: bodyParam.schema } }
    };
  }
  return null;
}

/**
 * Resume un spec OpenAPI 3.x / Swagger 2.0 a la forma que consume la UI:
 * `{ title, version, openapi, apiBase, tags, endpoints }`. Cada endpoint es
 * `{ method, path, summary, tags, params, requestBody }`.
 */
export function summarizeSpec(spec, sourceUrl) {
  const safeSpec = spec && typeof spec === 'object' ? spec : {};
  const info = safeSpec.info && typeof safeSpec.info === 'object' ? safeSpec.info : {};
  const paths = safeSpec.paths && typeof safeSpec.paths === 'object' ? safeSpec.paths : {};

  const tags = [];
  const tagSeen = new Set();
  const addTag = (name) => {
    if (typeof name === 'string' && name && !tagSeen.has(name)) {
      tagSeen.add(name);
      tags.push(name);
    }
  };
  if (Array.isArray(safeSpec.tags)) {
    for (const tag of safeSpec.tags) {
      if (tag && typeof tag === 'object') {
        addTag(tag.name);
      }
    }
  }

  const endpoints = [];
  for (const [path, pathItem] of Object.entries(paths)) {
    if (!pathItem || typeof pathItem !== 'object') {
      continue;
    }
    const sharedParams = Array.isArray(pathItem.parameters) ? pathItem.parameters : [];
    for (const method of HTTP_METHODS) {
      const operation = pathItem[method];
      if (!operation || typeof operation !== 'object') {
        continue;
      }
      const params = [
        ...sharedParams,
        ...(Array.isArray(operation.parameters) ? operation.parameters : [])
      ];
      const endpointTags = Array.isArray(operation.tags)
        ? operation.tags.filter((tag) => typeof tag === 'string')
        : [];
      endpointTags.forEach(addTag);
      endpoints.push({
        method: method.toUpperCase(),
        path,
        summary: operation.summary || operation.description || '',
        tags: endpointTags,
        params,
        requestBody: extractRequestBody(operation, params)
      });
    }
  }

  return {
    title: info.title || '',
    version: info.version || '',
    openapi: safeSpec.openapi || safeSpec.swagger || '',
    apiBase: resolveApiBase(safeSpec, sourceUrl),
    tags,
    endpoints
  };
}

/** Navega una referencia JSON Pointer (`#/components/schemas/X`) dentro del spec. */
function resolveRef(spec, ref) {
  if (typeof ref !== 'string' || !ref.startsWith('#')) {
    return null;
  }
  const parts = ref
    .slice(1)
    .split('/')
    .filter((segment) => segment !== '')
    .map((segment) => segment.replace(/~1/g, '/').replace(/~0/g, '~'));
  let current = spec;
  for (const part of parts) {
    if (current && typeof current === 'object' && part in current) {
      current = current[part];
    } else {
      return null;
    }
  }
  return current && typeof current === 'object' ? current : null;
}

/**
 * Fusiona dos schemas: las claves del override ganan, pero `required` se une y
 * `properties` se combina. Cubre el "merge enum/type/format/required/properties/
 * items" pedido para allOf y hermanos de `$ref`.
 */
function mergeSchemas(base, override) {
  if (!base || typeof base !== 'object') {
    return override && typeof override === 'object' ? override : {};
  }
  if (!override || typeof override !== 'object') {
    return base;
  }
  const out = { ...base, ...override };
  const required = [
    ...(Array.isArray(base.required) ? base.required : []),
    ...(Array.isArray(override.required) ? override.required : [])
  ];
  if (required.length > 0) {
    out.required = Array.from(new Set(required));
  }
  const hasProperties =
    (base.properties && typeof base.properties === 'object') ||
    (override.properties && typeof override.properties === 'object');
  if (hasProperties) {
    out.properties = { ...(base.properties || {}), ...(override.properties || {}) };
  }
  return out;
}

/**
 * Resuelve `$ref` (`#/components/schemas/X`, `#/definitions/X`) de forma
 * recursiva con GUARDA DE CICLOS. Un ciclo se marca con `{ $ref, circular: true }`
 * en vez de recursar infinitamente. Resuelve `properties`, `items`, `allOf`,
 * `oneOf` y `anyOf`, y fusiona los hermanos de un `$ref`.
 */
export function dereferenceSchema(spec, schema, seen = new Set()) {
  if (!schema || typeof schema !== 'object') {
    return schema ?? null;
  }
  if (Array.isArray(schema)) {
    return schema.map((item) => dereferenceSchema(spec, item, seen));
  }

  // 1) Referencia: resolver, con guarda de ciclos, y fusionar los hermanos.
  if (typeof schema.$ref === 'string') {
    const ref = schema.$ref;
    const siblings = { ...schema };
    delete siblings.$ref;
    if (seen.has(ref)) {
      return { ...siblings, $ref: ref, circular: true };
    }
    const target = resolveRef(spec, ref);
    if (!target) {
      return { ...siblings, $ref: ref, unresolved: true };
    }
    const nextSeen = new Set(seen);
    nextSeen.add(ref);
    const resolvedTarget = dereferenceSchema(spec, target, nextSeen);
    const resolvedSiblings = dereferenceSchema(spec, siblings, seen);
    return mergeSchemas(resolvedTarget, resolvedSiblings);
  }

  const out = { ...schema };

  // 2) Resolver propiedades anidadas.
  if (out.properties && typeof out.properties === 'object') {
    const props = {};
    for (const [key, value] of Object.entries(out.properties)) {
      props[key] = dereferenceSchema(spec, value, seen);
    }
    out.properties = props;
  }
  // 3) Resolver los items de un array.
  if (out.items && typeof out.items === 'object') {
    out.items = dereferenceSchema(spec, out.items, seen);
  }
  // 4) Resolver oneOf/anyOf.
  for (const key of ['oneOf', 'anyOf']) {
    if (Array.isArray(out[key])) {
      out[key] = out[key].map((item) => dereferenceSchema(spec, item, seen));
    }
  }
  // 5) Fusionar allOf (cada miembro resuelto sobre las claves propias).
  if (Array.isArray(out.allOf)) {
    const members = out.allOf.map((member) => dereferenceSchema(spec, member, seen));
    delete out.allOf;
    let merged = out;
    for (const member of members) {
      merged = mergeSchemas(merged, member);
    }
    return merged;
  }
  return out;
}

/**
 * Mapea un schema a un control de formulario:
 *  - enum          → select
 *  - string        → text (uuid → uuid, date-time → datetime, date/password/email)
 *  - integer/number→ number
 *  - boolean       → checkbox
 *  - array         → list
 *  - object/$ref   → fieldset (anidado recursivo)
 */
function controlFor(schema) {
  const target = schema && typeof schema === 'object' ? schema : {};
  if (Array.isArray(target.enum) && target.enum.length > 0) {
    return 'select';
  }
  const type = target.type;
  if (type === 'string') {
    if (target.format === 'uuid') return 'uuid';
    if (target.format === 'date-time') return 'datetime';
    if (target.format === 'date') return 'date';
    if (target.format === 'password') return 'password';
    if (target.format === 'email') return 'email';
    return 'text';
  }
  if (type === 'integer' || type === 'number') return 'number';
  if (type === 'boolean') return 'checkbox';
  if (type === 'array') return 'list';
  if (type === 'object' || target.properties || target.$ref) return 'fieldset';
  return 'text';
}

/** Devuelve un string no vacío o `null` (para normalizar `description`). */
function stringOrNull(value) {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/**
 * Describe un campo del formulario, recursando objetos y arrays de objetos.
 * Expone además los DATOS DEL SCHEMA que la UI necesita para mostrarlos:
 *  - `description`: texto humano (del parámetro o de la propiedad del schema).
 *  - `itemsType`/`itemsFormat`/`itemsEnum`: el tipo del ELEMENTO de un `array`
 *    (para que la UI muestre `array<string>` y use un input numérico cuando
 *    corresponde). El `nested` sigue siendo la estructura de un item objeto.
 * No se cambian las claves ni los `control` existentes.
 */
function describeField(spec, schema, name, location, required, seen, paramDescription) {
  const target = schema && typeof schema === 'object' ? schema : {};
  const type = target.type || (target.properties ? 'object' : null);
  const control = controlFor(target);
  const description = stringOrNull(paramDescription) || stringOrNull(target.description);
  let nested = null;
  let itemsType = null;
  let itemsFormat = null;
  let itemsEnum = null;
  if (!target.circular) {
    if (control === 'fieldset') {
      nested = describeProperties(spec, target, location, seen, target.required || []);
    } else if (control === 'list') {
      const item = dereferenceSchema(spec, target.items || {}, seen);
      if (item && typeof item === 'object') {
        // El tipo del item: `object` cubre items `$ref` (aun cortados por ciclo).
        itemsType = item.type || (item.properties || item.$ref ? 'object' : null);
        itemsFormat = item.format || null;
        itemsEnum = Array.isArray(item.enum) ? item.enum : null;
        const itemIsObject =
          !item.circular && (item.type === 'object' || item.properties);
        if (itemIsObject) {
          nested = describeProperties(spec, item, location, seen, item.required || []);
        }
      }
    }
  }
  return {
    name,
    in: location,
    type,
    format: target.format || null,
    description,
    itemsType,
    itemsFormat,
    itemsEnum,
    required: Boolean(required),
    enum: Array.isArray(target.enum) ? target.enum : null,
    control,
    nested
  };
}

/** Arma la lista de campos a partir de las `properties` de un objeto. */
function describeProperties(spec, schema, location, seen, requiredNames) {
  const properties = schema && typeof schema === 'object' && schema.properties ? schema.properties : {};
  const requiredList = Array.isArray(requiredNames) ? requiredNames : [];
  const fields = [];
  for (const [name, propertySchema] of Object.entries(properties)) {
    const resolved = dereferenceSchema(spec, propertySchema, seen);
    fields.push(describeField(spec, resolved, name, location, requiredList.includes(name), seen));
  }
  return fields;
}

/**
 * Construye el modelo del formulario adaptativo de un endpoint: secciones
 * separadas por `query`/`path`/`header`/`cookie` y `body`. Cada campo es
 * `{ name, in, type, format, description, itemsType, itemsFormat, itemsEnum,
 * required, enum, control, nested }` y los objetos se anidan recursivamente en
 * `nested`.
 *
 * `endpoint` puede ser el objeto que devuelve `summarizeSpec` (usa `params` y
 * `requestBody`) o un path item + `method` (baja a la operación del método).
 */
export function buildFormModel(spec, endpoint, method) {
  const source = endpoint && typeof endpoint === 'object' ? endpoint : {};
  const resolvedMethod = String(method || source.method || '').toUpperCase();
  let operation = source;
  if (resolvedMethod && source[resolvedMethod.toLowerCase()] && !source.params && !source.requestBody) {
    operation = source[resolvedMethod.toLowerCase()];
  }

  const sections = { query: [], path: [], header: [], cookie: [], body: [] };
  const params = Array.isArray(operation.params)
    ? operation.params
    : Array.isArray(operation.parameters)
      ? operation.parameters
      : [];

  for (const rawParam of params) {
    const param = dereferenceSchema(spec, rawParam);
    if (!param || typeof param !== 'object' || !param.name) {
      continue;
    }
    const location = String(param.in || 'query').toLowerCase();
    // Swagger 2.0: un parámetro `in: body` es el requestBody.
    if (location === 'body') {
      const schema = dereferenceSchema(spec, param.schema || {});
      sections.body = describeProperties(spec, schema, 'body', new Set(), schema.required || []);
      continue;
    }
    // Swagger 2.0: `in: formData` se trata como campo del cuerpo.
    if (location === 'formdata') {
      const schema = dereferenceSchema(spec, param.schema || param);
      sections.body.push(
        describeField(spec, schema, param.name, 'body', param.required, new Set(), param.description)
      );
      continue;
    }
    if (!Object.prototype.hasOwnProperty.call(sections, location)) {
      continue;
    }
    // OAS3 lleva el tipo en `schema`; Swagger 2.0 en el propio parámetro.
    const schema = dereferenceSchema(spec, param.schema || param);
    sections[location].push(
      describeField(spec, schema, param.name, location, param.required, new Set(), param.description)
    );
  }

  // OAS3: requestBody con `content`. Priorizamos application/json.
  if (operation.requestBody) {
    const body = dereferenceSchema(spec, operation.requestBody);
    const content = body && body.content && typeof body.content === 'object' ? body.content : {};
    const media = content['application/json'] || content[Object.keys(content)[0]] || null;
    const schema = media && media.schema ? dereferenceSchema(spec, media.schema) : null;
    if (schema && typeof schema === 'object') {
      sections.body = describeProperties(spec, schema, 'body', new Set(), schema.required || []);
    }
  }

  return sections;
}

/** Decodifica el cuerpo de una respuesta como bytes UTF-8. */
async function decodeResponseText(response) {
  const buffer = Buffer.from(await response.arrayBuffer());
  return new TextDecoder('utf-8').decode(buffer);
}

/** ¿El valor parseado parece un spec OpenAPI/Swagger? */
function looksLikeSpec(parsed) {
  return Boolean(parsed && typeof parsed === 'object' && (parsed.openapi || parsed.swagger || parsed.paths));
}

/**
 * Descubre y trae el spec desde una base de Swagger UI, probando los candidatos
 * en orden. Si un candidato es una página HTML, extrae su `url:` y sigue. Usa
 * una cache EN MEMORIA por URL base (sin persistencia); `refresh: true` la
 * ignora y vuelve a bajar. Devuelve `{ ok, sourceUrl, spec }`.
 */
export async function fetchSpec(baseUrl, options = {}) {
  const { refresh = false } = options || {};
  const key = normalizeBase(baseUrl);
  if (!key) {
    throw new Error('URL base inválida');
  }

  if (!refresh) {
    const cached = specCache.get(key);
    if (cached && Date.now() - cached.ts < SPEC_CACHE_TTL_MS) {
      return { ok: true, cached: true, sourceUrl: cached.value.sourceUrl, spec: cached.value.spec };
    }
  }

  const candidates = candidateSpecUrls(baseUrl);
  let lastError = null;

  for (const url of candidates) {
    try {
      const response = await fetch(url, { redirect: 'follow' });
      if (!response.ok) {
        continue;
      }
      const text = await decodeResponseText(response);
      const trimmed = text.trim();
      if (!trimmed) {
        continue;
      }

      // ¿El candidato ya es el spec en JSON?
      if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
        let parsed = null;
        try {
          parsed = JSON.parse(trimmed);
        } catch {
          parsed = null;
        }
        if (looksLikeSpec(parsed)) {
          const value = { sourceUrl: response.url || url, spec: parsed };
          specCache.set(key, { ts: Date.now(), value });
          return { ok: true, cached: false, sourceUrl: value.sourceUrl, spec: parsed };
        }
      }

      // ¿Es una página de Swagger UI? Buscamos su `url:` y probamos el spec.
      const discovered = extractSpecUrlFromHtml(text, response.url || url);
      if (discovered) {
        const specResponse = await fetch(discovered, { redirect: 'follow' });
        if (specResponse.ok) {
          const specText = await decodeResponseText(specResponse);
          let parsed = null;
          try {
            parsed = JSON.parse(specText.trim());
          } catch {
            parsed = null;
          }
          if (looksLikeSpec(parsed)) {
            const value = { sourceUrl: specResponse.url || discovered, spec: parsed };
            specCache.set(key, { ts: Date.now(), value });
            return { ok: true, cached: false, sourceUrl: value.sourceUrl, spec: parsed };
          }
        }
      }
    } catch (err) {
      lastError = err;
    }
  }

  throw new Error(
    lastError
      ? `No se pudo obtener el spec: ${lastError.message}`
      : `No se encontró un spec válido en ${baseUrl}`
  );
}

export default {
  candidateSpecUrls,
  extractSpecUrlFromHtml,
  summarizeSpec,
  dereferenceSchema,
  buildFormModel,
  fetchSpec
};

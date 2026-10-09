/**
 * serviceApis.js
 * ---------------------------------------------------------------------------
 * Responsabilidad: persistir la lista de APIs Swagger/OpenAPI que administra el
 * panel de Servicios (`bridge/data/service-apis.json`, NO versionado) y aportar
 * las utilidades PURAS que usa el proxy de prueba: armar la URL final de un
 * request y decidir si un método "modifica" (pide confirmación).
 *
 * Persistencia BEST-EFFORT: nunca lanza; si el disco falla, la sesión sigue con
 * la copia en memoria. El archivo se siembra con 7 APIs conocidas la primera vez
 * (o si el archivo no existe / no es un JSON válido). Un archivo con `[]` NO se
 * re-siembra: respeta que el usuario haya borrado todo.
 *
 * `executeRequest` es la única función que toca la red: usa el `fetch` global
 * con `AbortController` (timeout por defecto 20 s) y NUNCA lanza; los fallos se
 * devuelven como `{ ok:false, error }`.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

// Ruta por defecto del store. La variable `SERVICE_APIS_FILE` permite aislar los
// tests sin tocar el archivo real de bridge/data/.
const DEFAULT_DATA_FILE = path.join(here, '..', 'data', 'service-apis.json');

/** Resuelve la ruta del store (override por entorno para tests). */
function resolveDataFile() {
  return process.env.SERVICE_APIS_FILE || DEFAULT_DATA_FILE;
}

// Semilla de APIs conocidas (verificadas): se cargan la primera vez.
const SEED_APIS = [
  { url: 'http://127.0.0.1:14508/swagger/', title: 'Acme Full Core', version: '1.0.0', paths: 882 },
  { url: 'http://127.0.0.1:8442/swagger/', title: 'Acme Full Collection Managment', version: '1.0.1', paths: 1741 },
  { url: 'http://127.0.0.1:42039/merchant/v1/swagger', title: 'AcmePay Merchant', version: 'v1.0.0', paths: 117 },
  { url: 'http://127.0.0.1:13014/swagger/', title: 'Acme Full Order Managment', version: '1.0.1', paths: 609 },
  { url: 'http://127.0.0.1:8500/swagger/', title: 'Acme Full Message Managment', version: '1.0.0', paths: 783 },
  { url: 'http://127.0.0.1:14501/swagger/', title: 'Acme Full Common Config Dev', version: '1.0.0', paths: 839 },
  { url: 'http://127.0.0.1:8443/swagger/', title: 'Acme Full Dev', version: '1.0.1', paths: 2445 }
];

/**
 * Normaliza una URL de API: recorta espacios, quita el fragmento (`#/`, `#!`)
 * y las barras finales, para que la misma API tenga UNA sola clave aunque se
 * cargue con o sin `/#/`. Devuelve `''` si no hay una cadena utilizable.
 */
export function normalizeUrl(url) {
  if (typeof url !== 'string') {
    return '';
  }
  let value = url.trim();
  if (!value) {
    return '';
  }
  value = value.replace(/#.*$/, '');
  value = value.replace(/\/+$/, '');
  return value;
}

// Cache en memoria del archivo de APIs.
let store = null;

/** Copia normalizada de la semilla. */
function seedStore() {
  return SEED_APIS.map((api) => ({ ...api, url: normalizeUrl(api.url) }));
}

/** Carga (una vez) el archivo de APIs; siembra si no existe o es inválido. */
function load() {
  if (store) {
    return store;
  }
  try {
    const parsed = JSON.parse(readFileSync(resolveDataFile(), 'utf8'));
    store = Array.isArray(parsed) ? parsed : null;
  } catch {
    store = null;
  }
  if (!Array.isArray(store)) {
    store = seedStore();
    persist();
  }
  return store;
}

/** Persiste el archivo (best-effort). */
function persist() {
  try {
    const file = resolveDataFile();
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(store, null, 2), 'utf8');
  } catch {
    // Persistencia best-effort: la sesión sigue aunque falle.
  }
}

/** Copia de una entrada para no exponer el objeto cacheado. */
function cloneApi(api) {
  return api ? { ...api } : null;
}

/** Lista todas las APIs (copia del store). */
export function listApis() {
  return load().map(cloneApi);
}

/** Devuelve una API por su URL (normalizada) o `null`. */
export function getApi(url) {
  const key = normalizeUrl(url);
  if (!key) {
    return null;
  }
  const found = load().find((api) => api.url === key);
  return cloneApi(found);
}

/**
 * Agrega una API por su ruta de Swagger UI. Si ya existe (misma URL normalizada)
 * no la duplica: devuelve la existente. Los metadatos son opcionales y se
 * completan luego con `updateApiMeta`.
 * @returns {{ok:true, api:object}|{ok:false, error:string}}
 */
export function addApi({ url, title, version, paths } = {}) {
  const key = normalizeUrl(url);
  if (!key) {
    return { ok: false, error: 'La URL es obligatoria' };
  }
  const data = load();
  const existing = data.find((api) => api.url === key);
  if (existing) {
    return { ok: true, api: cloneApi(existing) };
  }
  const api = {
    url: key,
    title: typeof title === 'string' ? title.trim() : '',
    version: typeof version === 'string' ? version.trim() : '',
    paths: Number.isFinite(Number(paths)) ? Math.max(0, Math.floor(Number(paths))) : 0
  };
  data.push(api);
  persist();
  return { ok: true, api: cloneApi(api) };
}

/**
 * Actualiza los metadatos de una API existente (título/versión/cantidad de
 * endpoints). Solo pisa los campos provistos y no vacíos; conserva el resto.
 * @returns {{ok:true, api:object}|{ok:false, error:string}}
 */
export function updateApiMeta(url, { title, version, paths } = {}) {
  const key = normalizeUrl(url);
  if (!key) {
    return { ok: false, error: 'La URL es obligatoria' };
  }
  const data = load();
  const api = data.find((entry) => entry.url === key);
  if (!api) {
    return { ok: false, error: `API no encontrada: ${key}` };
  }
  if (typeof title === 'string' && title.trim()) {
    api.title = title.trim();
  }
  if (typeof version === 'string' && version.trim()) {
    api.version = version.trim();
  }
  if (Number.isFinite(Number(paths)) && Number(paths) > 0) {
    api.paths = Math.floor(Number(paths));
  }
  persist();
  return { ok: true, api: cloneApi(api) };
}

/**
 * Elimina una API por su URL.
 * @returns {{ok:true, removed:boolean}|{ok:false, error:string}}
 */
export function removeApi(url) {
  const key = normalizeUrl(url);
  if (!key) {
    return { ok: false, error: 'La URL es obligatoria' };
  }
  const data = load();
  const before = data.length;
  const next = data.filter((api) => api.url !== key);
  store = next;
  persist();
  return { ok: true, removed: next.length < before };
}

/**
 * Combina una base (`http://host:port`) + path + query en un URL completo. PURA.
 * - Un `path` que ya es un URL absoluto (http/https) pisa a la base.
 * - El `path` absoluto (`/x`) se une a la base respetando su basePath
 *   (`.../merchant/v1` + `/orders` → `.../merchant/v1/orders`).
 * - Una query existente (en la base o en el path) se conserva y se le suman las
 *   claves del objeto `query` (arrays → parámetros repetidos).
 */
export function buildRequestUrl(baseUrl, path, query) {
  const base = typeof baseUrl === 'string' ? baseUrl.trim() : '';
  const rawPath = typeof path === 'string' ? path.trim() : '';

  let combined;
  if (/^https?:\/\//i.test(rawPath)) {
    combined = rawPath;
  } else {
    const cleanBase = base.replace(/\/+$/, '');
    const cleanPath = rawPath.replace(/^\/+/, '');
    if (cleanBase && cleanPath) {
      combined = `${cleanBase}/${cleanPath}`;
    } else if (cleanBase) {
      combined = cleanBase;
    } else {
      combined = rawPath;
    }
  }

  let parsed = null;
  try {
    parsed = new URL(combined);
  } catch {
    parsed = null;
  }

  if (!parsed) {
    // Base relativa o vacía: agregamos la query a mano, preservando la existente.
    const entries = queryEntries(query);
    if (entries.length === 0) {
      return combined;
    }
    const joiner = combined.includes('?') ? '&' : '?';
    return combined + joiner + entries.join('&');
  }

  applyQuery(parsed, query);
  return parsed.toString();
}

/** Serializa un objeto de query como lista de pares `clave=valor` codificados. */
function queryEntries(query) {
  const out = [];
  if (!query || typeof query !== 'object') {
    return out;
  }
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null) {
      continue;
    }
    const values = Array.isArray(value) ? value : [value];
    for (const item of values) {
      if (item === undefined || item === null) {
        continue;
      }
      out.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(item))}`);
    }
  }
  return out;
}

/** Vuelca un objeto de query sobre un `URL` (arrays → parámetros repetidos). */
function applyQuery(parsed, query) {
  if (!query || typeof query !== 'object') {
    return;
  }
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null) {
      continue;
    }
    if (Array.isArray(value)) {
      parsed.searchParams.delete(key);
      for (const item of value) {
        if (item !== undefined && item !== null) {
          parsed.searchParams.append(key, String(item));
        }
      }
    } else {
      parsed.searchParams.set(key, String(value));
    }
  }
}

/** ¿El método HTTP modifica el estado? (POST/PUT/PATCH/DELETE). PURA. */
export function isMutatingMethod(method) {
  const verb = typeof method === 'string' ? method.trim().toUpperCase() : '';
  return ['POST', 'PUT', 'PATCH', 'DELETE'].includes(verb);
}

// Timeout por defecto del proxy (ms).
const DEFAULT_TIMEOUT_MS = 20000;

/**
 * Ejecuta un request REAL desde el bridge (evita el CORS del navegador). PURA de
 * efectos locales: solo usa el `fetch` global con `AbortController`. NUNCA lanza;
 * devuelve `{ ok, status, timeMs, headers, body }` (body parseado como JSON si se
 * puede, si no como texto) o `{ ok:false, error }`.
 */
export async function executeRequest({ method, url, headers, body, timeoutMs } = {}) {
  const started = Date.now();
  let timer = null;
  try {
    const target = typeof url === 'string' ? url.trim() : '';
    if (!target) {
      return { ok: false, error: 'La URL es obligatoria' };
    }

    let parsed;
    try {
      parsed = new URL(target);
    } catch {
      return { ok: false, error: `URL inválida: ${target}` };
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, error: `Protocolo no soportado: ${parsed.protocol}` };
    }

    const verb = typeof method === 'string' && method.trim() ? method.trim().toUpperCase() : 'GET';
    const headerMap = headers && typeof headers === 'object' ? { ...headers } : {};
    const timeout =
      Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0
        ? Number(timeoutMs)
        : DEFAULT_TIMEOUT_MS;

    const controller = new AbortController();
    timer = setTimeout(() => controller.abort(), timeout);

    const init = { method: verb, headers: headerMap, redirect: 'follow', signal: controller.signal };
    if (body !== undefined && body !== null && verb !== 'GET' && verb !== 'HEAD') {
      if (typeof body === 'string') {
        init.body = body;
      } else {
        init.body = JSON.stringify(body);
        const hasContentType = Object.keys(headerMap).some(
          (key) => key.toLowerCase() === 'content-type'
        );
        if (!hasContentType) {
          init.headers['Content-Type'] = 'application/json';
        }
      }
    }

    try {
      const response = await fetch(parsed.toString(), init);
      const timeMs = Date.now() - started;
      const text = await response.text();
      let responseBody = text;
      try {
        responseBody = text ? JSON.parse(text) : null;
      } catch {
        responseBody = text;
      }
      const responseHeaders = Object.fromEntries(response.headers.entries());
      return {
        ok: response.ok,
        status: response.status,
        timeMs,
        headers: responseHeaders,
        body: responseBody
      };
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    const timeMs = Date.now() - started;
    if (err && err.name === 'AbortError') {
      return { ok: false, timeMs, error: 'Tiempo de espera agotado' };
    }
    return { ok: false, timeMs, error: err && err.message ? err.message : 'Error de red' };
  }
}

export default {
  normalizeUrl,
  listApis,
  getApi,
  addApi,
  updateApiMeta,
  removeApi,
  buildRequestUrl,
  isMutatingMethod,
  executeRequest
};

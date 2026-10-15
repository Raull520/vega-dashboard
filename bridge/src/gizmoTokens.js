/**
 * gizmoTokens.js
 * ---------------------------------------------------------------------------
 * Responsabilidad: persistir el token VIVO del entorno de Acme (APP) en
 * `bridge/data/gizmo-tokens.json` y mantener `process.env` sincronizado para que
 * los procesos hijos de `opencode` hereden el token fresco sin reiniciar el
 * bridge.
 *
 * Cadena de resolución del token (de mayor a menor prioridad):
 *   1. variable de entorno externa (override de operaciones);
 *   2. store local `bridge/data/gizmo-tokens.json` (el token vivo);
 *   3. token por defecto del archivo del agente (lo resuelve `gizmo.js`).
 *
 * El archivo NO se versiona (está en `.gitignore`). Nunca se registran ni se
 * devuelven los valores: `tokenStatus()` solo expone booleanos.
 *
 * Una clave ajena en el store (por ejemplo `DEMO`, de una versión anterior) se
 * IGNORA en vez de romper: solo se leen los entornos de `ENV_NAMES`.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

// Ruta por defecto del store. `GIZMO_TOKENS_FILE` permite aislar los tests sin
// tocar el store real.
const DEFAULT_DATA_FILE = path.join(here, '..', 'data', 'gizmo-tokens.json');

/** Resuelve la ruta del store (override por entorno para tests). */
function resolveDataFile() {
  return process.env.GIZMO_TOKENS_FILE || DEFAULT_DATA_FILE;
}

// Nombres de entorno válidos (los mismos que usa gizmo.js). Hoy hay uno solo:
// Acme dejó de recibir tareas en DEMO, así que la instancia de desarrollo se
// retiró del sistema.
const ENV_NAMES = ['APP'];

// Variables de entorno externas capturadas al cargar el módulo. Si el operador
// las definió, GANAN sobre el store: applyToEnv nunca las pisa.
const ORIGINAL_ENV = {
  APP: process.env.GIZMO_APP_TOKEN || ''
};

/** Devuelve la clave de `process.env` que corresponde a un entorno. */
function envKey(name) {
  return name === 'APP' ? 'GIZMO_APP_TOKEN' : '';
}

// Cache en memoria del archivo de tokens.
let store = null;

/** Carga (una vez) el archivo de tokens. Nunca lanza. */
function load() {
  if (store) {
    return store;
  }
  try {
    const parsed = JSON.parse(readFileSync(resolveDataFile(), 'utf8'));
    store = parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    store = {};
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

/**
 * Devuelve el token guardado en el store para un entorno, o `null` si no hay.
 * Nunca lo imprime.
 */
export function getStoredToken(name) {
  if (!ENV_NAMES.includes(name)) {
    return null;
  }
  const value = load()[name];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/**
 * Guarda el token de un entorno en el store y lo aplica a `process.env`.
 * @returns {{ok:true, environment:string}|{ok:false, error:string}}
 */
export function setStoredToken(name, token) {
  if (!ENV_NAMES.includes(name)) {
    return { ok: false, error: `Entorno no válido: ${name}` };
  }
  const clean = typeof token === 'string' ? token.trim() : '';
  if (!clean) {
    return { ok: false, error: 'El token está vacío' };
  }
  const data = load();
  data[name] = clean;
  persist();
  applyToEnv();
  return { ok: true, environment: name };
}

/**
 * Sincroniza `process.env` con la cadena de resolución: la variable externa
 * capturada al cargar GANA; si no había, se usa el valor del store. Así los
 * procesos hijos heredan el token vivo sin reiniciar el bridge.
 */
export function applyToEnv() {
  for (const name of ENV_NAMES) {
    const key = envKey(name);
    if (ORIGINAL_ENV[name]) {
      // Override externo: siempre gana y no se sobrescribe.
      process.env[key] = ORIGINAL_ENV[name];
      continue;
    }
    const stored = getStoredToken(name);
    if (stored) {
      process.env[key] = stored;
    }
  }
}

/**
 * Estado de configuración por entorno. Devuelve SOLO booleanos (nunca los
 * valores): `true` si hay un token en la variable externa o en el store local.
 * @returns {{APP:boolean}}
 */
export function tokenStatus() {
  const status = {};
  for (const name of ENV_NAMES) {
    status[name] = Boolean(ORIGINAL_ENV[name] || getStoredToken(name));
  }
  return status;
}

export default { getStoredToken, setStoredToken, applyToEnv, tokenStatus };

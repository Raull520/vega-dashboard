/**
 * moduleModels.js
 * ---------------------------------------------------------------------------
 * Responsabilidad: persistir la elección de modelo/variante por OBJETIVO
 * (módulo, `__gizmo__`, etc.) en `bridge/data/module-models.json`, validada
 * contra el catálogo. Así cada proyecto puede usar una IA distinta y la elección
 * sobrevive al reinicio del bridge.
 *
 * El archivo NO se versiona (está en `.gitignore`). Nunca guarda credenciales.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isValidModel, isValidVariant } from './models.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(here, '..', 'data');
const DATA_FILE = path.join(DATA_DIR, 'module-models.json');

// Cache en memoria del archivo de elecciones.
let store = null;

/** Carga (una vez) el archivo de elecciones. Nunca lanza. */
function load() {
  if (store) {
    return store;
  }
  try {
    const parsed = JSON.parse(readFileSync(DATA_FILE, 'utf8'));
    store = parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    store = {};
  }
  return store;
}

/** Persiste el archivo (best-effort). */
function persist() {
  try {
    mkdirSync(DATA_DIR, { recursive: true });
    writeFileSync(DATA_FILE, JSON.stringify(store, null, 2), 'utf8');
  } catch {
    // Persistencia best-effort: la sesión sigue aunque falle.
  }
}

/**
 * Devuelve la elección guardada para un objetivo, o `null` si no hay.
 * @returns {{model:string, variant:string}|null}
 */
export function getModelChoice(targetId) {
  const data = load();
  const entry = data[targetId];
  if (!entry || typeof entry !== 'object') {
    return null;
  }
  return { model: entry.model || '', variant: entry.variant || '' };
}

/**
 * Guarda la elección de modelo/variante para un objetivo, validándola contra el
 * catálogo. Un `model` vacío borra la elección (vuelve al default del agente).
 * @returns {{ok:true, choice:{model:string,variant:string}}|{ok:false,error:string}}
 */
export function setModelChoice(targetId, { model, variant } = {}) {
  if (typeof targetId !== 'string' || targetId.trim() === '') {
    return { ok: false, error: 'targetId is required' };
  }
  const cleanModel = typeof model === 'string' ? model.trim() : '';
  const cleanVariant = typeof variant === 'string' ? variant.trim() : '';

  if (cleanModel && !isValidModel(cleanModel)) {
    return { ok: false, error: `Modelo no válido: ${cleanModel}` };
  }
  if (cleanModel && !isValidVariant(cleanModel, cleanVariant)) {
    return { ok: false, error: `Variante no válida para ${cleanModel}: ${cleanVariant}` };
  }

  const data = load();
  if (cleanModel) {
    data[targetId] = { model: cleanModel, variant: cleanVariant };
  } else {
    delete data[targetId];
  }
  persist();
  return { ok: true, choice: { model: cleanModel, variant: cleanVariant } };
}

/** Devuelve una copia de todas las elecciones guardadas. */
export function allModelChoices() {
  return { ...load() };
}

export default { getModelChoice, setModelChoice, allModelChoices };

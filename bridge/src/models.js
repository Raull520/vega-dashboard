/**
 * models.js
 * ---------------------------------------------------------------------------
 * Responsabilidad: leer el catálogo de modelos y variantes que usa OpenCode
 * (`~/.gentle-ai/cache/model-variants.json`, override con `VEGA_MODELS_FILE`) y
 * ofrecer helpers para validar una elección de modelo/variante.
 *
 * Forma del archivo: `{ "<provider>": { "<model>": ["high","low",...] } }`.
 * Solo leemos; nunca exponemos credenciales ni tokens.
 */
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Ruta por defecto del catálogo (cache de gentle-ai).
const DEFAULT_CATALOG_FILE = path.join(
  os.homedir(),
  '.gentle-ai',
  'cache',
  'model-variants.json'
);

// Providers que exponemos en el selector. Por defecto solo `opencode-go` (el que
// usa el usuario); se puede ampliar con VEGA_MODELS_PROVIDERS (coma-separado).
const PROVIDER_ALLOWLIST = (process.env.VEGA_MODELS_PROVIDERS || 'opencode-go')
  .split(',')
  .map((provider) => provider.trim().toLowerCase())
  .filter(Boolean);

// Cache en memoria: se lee una vez y se reusa (el archivo cambia poco).
let catalogCache = null;

/**
 * Lee y normaliza el catálogo a una lista plana:
 * `[{ provider, model, id: "provider/model", variants: [...] }]`.
 * Devuelve `[]` ante cualquier problema (nunca lanza).
 */
export function readModelCatalog() {
  if (catalogCache) {
    return catalogCache;
  }
  const file = process.env.VEGA_MODELS_FILE || DEFAULT_CATALOG_FILE;
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    catalogCache = [];
    return catalogCache;
  }

  const out = [];
  for (const [provider, models] of Object.entries(parsed || {})) {
    if (!models || typeof models !== 'object') {
      continue;
    }
    if (PROVIDER_ALLOWLIST.length > 0 && !PROVIDER_ALLOWLIST.includes(provider.toLowerCase())) {
      continue;
    }
    for (const [model, variants] of Object.entries(models)) {
      out.push({
        provider,
        model,
        id: `${provider}/${model}`,
        variants: Array.isArray(variants)
          ? variants.filter((variant) => typeof variant === 'string')
          : []
      });
    }
  }
  catalogCache = out;
  return catalogCache;
}

/** ¿El id `provider/model` existe en el catálogo? */
export function isValidModel(id) {
  if (typeof id !== 'string' || id.trim() === '') {
    return false;
  }
  const target = id.trim().toLowerCase();
  return readModelCatalog().some((entry) => entry.id.toLowerCase() === target);
}

/**
 * ¿La variante es válida para ese modelo? Una variante vacía se acepta (usa el
 * default del modelo/agente).
 */
export function isValidVariant(id, variant) {
  if (typeof variant !== 'string' || variant.trim() === '') {
    return true;
  }
  const target = String(id || '').trim().toLowerCase();
  const entry = readModelCatalog().find((item) => item.id.toLowerCase() === target);
  if (!entry) {
    return false;
  }
  return entry.variants.some((value) => value.toLowerCase() === variant.trim().toLowerCase());
}

export default readModelCatalog;

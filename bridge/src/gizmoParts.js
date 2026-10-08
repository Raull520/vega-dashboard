/**
 * gizmoParts.js
 * ---------------------------------------------------------------------------
 * Responsabilidad: convertir de forma PURA las `part` del JSONL de opencode
 * (`opencode run --format json`) en líneas de texto para dos streams:
 *
 *  - `thought`: el razonamiento (`reasoning`) y las tool calls (`tool`) del
 *    agente, que el frontend agrupa en un bloque colapsable ("Pensamiento").
 *  - `system`: una línea VISIBLE cuando una tool falló, para que el fallo no
 *    quede oculto dentro del bloque colapsable.
 *
 * No toca procesos, red ni estado: son funciones puras y fáciles de testear.
 */

// Límite de recorte SOLO para la línea compacta de error de una tool. El
// razonamiento (`reasoning`) se emite ÍNTEGRO: el bloque "Pensamiento" es
// colapsable, así que el frontend controla cómo mostrarlo.
const MAX_ERROR_CHARS = 300;

/** Colapsa cualquier secuencia de espacios/saltos a UN solo espacio. */
function collapseToSingleLine(text) {
  return String(text).replace(/\s+/g, ' ').trim();
}

/** Recorta un texto ya colapsado a `max` caracteres (agrega "…" si recorta). */
function truncate(text, max) {
  if (text.length <= max) {
    return text;
  }
  return text.slice(0, max) + '…';
}

/** Detalle de error "corto": colapsado a una línea y recortado. */
function shortError(error) {
  if (typeof error !== 'string' || error.trim() === '') {
    return '';
  }
  return truncate(collapseToSingleLine(error), MAX_ERROR_CHARS);
}

/** Nombre de tool seguro para mostrar (nunca vacío). */
function toolName(part) {
  return typeof part?.tool === 'string' && part.tool.trim() !== '' ? part.tool : '?';
}

/**
 * Devuelve la línea de "pensamiento" (`stream: 'thought'`) de una `part`, o
 * `null` si la parte no es razonamiento ni una tool call.
 *
 * - `reasoning` con `text` → `+ Thought: <texto completo en una línea>` (sin
 *   recorte: solo colapsa los saltos/espacios a uno).
 * - `tool` → `⊙ <tool> · <status>` y, si `state.status === 'error'`, agrega
 *   ` — error: <error corto>`.
 *
 * @param {object} part
 * @returns {string|null}
 */
export function thoughtLineForPart(part) {
  if (!part || typeof part !== 'object') {
    return null;
  }

  if (part.type === 'reasoning') {
    if (typeof part.text !== 'string' || part.text.trim() === '') {
      return null;
    }
    const text = collapseToSingleLine(part.text);
    return `+ Thought: ${text}`;
  }

  if (part.type === 'tool') {
    const status =
      typeof part.state?.status === 'string' && part.state.status !== ''
        ? part.state.status
        : 'unknown';
    let line = `⊙ ${toolName(part)} · ${status}`;
    if (part.state?.status === 'error') {
      const error = shortError(part.state?.error);
      if (error) {
        line += ` — error: ${error}`;
      }
    }
    return line;
  }

  return null;
}

/**
 * Devuelve una línea VISIBLE (`stream: 'system'`) cuando una tool falló, o
 * `null` si la parte no es una tool en estado `error`.
 *
 * Formato: `⚠ Herramienta <tool> falló: <error corto>`.
 *
 * @param {object} part
 * @returns {string|null}
 */
export function toolErrorLine(part) {
  if (!part || typeof part !== 'object' || part.type !== 'tool') {
    return null;
  }
  if (part.state?.status !== 'error') {
    return null;
  }
  const error = shortError(part.state?.error) || 'error desconocido';
  return `⚠ Herramienta ${toolName(part)} falló: ${error}`;
}

/**
 * Nombre descriptivo de una delegación `task` (nunca vacío):
 * `state.input.description`, `state.title` o el literal `'Subagente'`.
 */
function subagentDescription(state) {
  for (const value of [state?.input?.description, state?.title]) {
    if (typeof value === 'string' && value.trim() !== '') {
      return value.trim();
    }
  }
  return 'Subagente';
}

/**
 * Convierte una `part` de tipo tool `task` (una delegación a un subagente) en el
 * objeto plano que viaja en el evento WS `subagent`, o `null` si la parte no es
 * una delegación. Es total y defensiva: los campos faltantes quedan en `null` y
 * nunca lanza.
 *
 * @param {object} part
 * @param {string} targetId Objetivo (proyecto o `__gizmo__`) que corre el turno.
 * @returns {object|null}
 */
export function subagentFromPart(part, targetId) {
  if (!part || typeof part !== 'object' || part.type !== 'tool' || part.tool !== 'task') {
    return null;
  }
  const state = part.state || {};
  const metadata = state.metadata || {};
  return {
    targetId,
    // Clave estable para el upsert del frontend: el `callID` del tool call; si
    // no viniera, la sesión del subagente.
    key: part.callID || metadata.sessionId || null,
    sessionId: metadata.sessionId ?? null,
    description: subagentDescription(state),
    subagentType: state.input?.subagent_type ?? null,
    model: metadata.model ?? null,
    status: state.status ?? null,
    start: state.time?.start ?? null,
    end: state.time?.end ?? null,
    output: state.output ?? null
  };
}

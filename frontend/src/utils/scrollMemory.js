/**
 * scrollMemory.js
 * ---------------------------------------------------------------------------
 * Responsabilidad: recordar, por objetivo (key), dónde dejó el usuario el
 * scroll de una conversación. Con eso:
 *  1. el auto-scroll NO le mueve la vista cuando hay mensajes nuevos (solo
 *     sigue al fondo si el usuario ya estaba ahí);
 *  2. la posición vuelve sola cuando el componente se remonta (modo foco,
 *     cambio de panel, re-render de la grilla).
 *
 * Guardamos la DISTANCIA AL FONDO (`scrollHeight - scrollTop - clientHeight`),
 * no el `scrollTop` absoluto: así la vista se conserva aunque cambie el alto
 * del contenedor (tarjeta de la grilla vs. modo foco) o crezca la conversación
 * con mensajes nuevos.
 *
 * Módulo PURO (sin Vue ni DOM) para poder testearlo en Node.
 */

// Distancia al fondo (px) dentro de la cual consideramos que el usuario está
// "pegado" al final: ahí SÍ queremos que el auto-scroll lo siga.
export const BOTTOM_THRESHOLD = 32;

// Memoria por objetivo. Vive a nivel de módulo: sobrevive al montaje y
// desmontaje de los componentes (que es justo lo que hay que recordar).
const memory = new Map();

/** ¿El usuario está pegado al fondo (o casi)? */
export function isAtBottom(offset, threshold = BOTTOM_THRESHOLD) {
  return offset <= Math.max(0, threshold);
}

/**
 * Traduce las medidas del contenedor a la distancia al fondo, con piso en 0
 * (si el usuario scrolleó más allá del final, la distancia es 0).
 */
export function offsetFromBottom({ scrollHeight = 0, scrollTop = 0, clientHeight = 0 } = {}) {
  return Math.max(0, scrollHeight - scrollTop - clientHeight);
}

/** Guarda la posición de un objetivo (`0` = pegado al fondo). */
export function rememberScroll(key, offset) {
  if (!key) {
    return;
  }
  const value = Number(offset);
  memory.set(key, Number.isFinite(value) ? Math.max(0, value) : 0);
}

/** Lee la posición recordada de un objetivo (`null` si nunca se guardó). */
export function readScrollMemory(key) {
  if (!key || !memory.has(key)) {
    return null;
  }
  return memory.get(key);
}

/** Olvida la posición de un objetivo (por ejemplo, al limpiar la conversación). */
export function forgetScroll(key) {
  if (key) {
    memory.delete(key);
  }
}

/**
 * Calcula el `scrollTop` con el que restaurar la conversación.
 * Devuelve `null` cuando corresponde ir al FONDO: nunca se guardó posición o
 * el usuario había quedado pegado al final (que es el comportamiento por
 * defecto).
 */
export function resolveRestoreScroll(key, { scrollHeight = 0, clientHeight = 0 } = {}) {
  const saved = readScrollMemory(key);
  if (saved === null || isAtBottom(saved)) {
    return null;
  }
  return Math.max(0, scrollHeight - clientHeight - saved);
}

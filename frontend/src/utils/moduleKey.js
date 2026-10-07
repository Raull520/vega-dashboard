/**
 * moduleKey.js
 * ---------------------------------------------------------------------------
 * Responsabilidad: normalizar el nombre/identificador de un módulo a una clave
 * comparable. La MISMA app puede aparecer con distinto casing según la fuente
 * (las tareas de Gizmo vienen en MAYÚSCULAS, la carpeta del html en
 * minúsculas), así que la clave es el valor en minúsculas y sin espacios
 * extremos.
 *
 * El panel Módulos la usa para tratar como "el mismo módulo" a la entrada de
 * "con tareas", a la de "sin tareas" y al proyecto ya cargado, y así bloquear
 * duplicados entre apartados y entre entornos (DEMO/APP).
 */

/**
 * Devuelve la clave normalizada de un módulo (o `''` si no hay valor).
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeModuleKey(value) {
  return String(value ?? '').trim().toLowerCase();
}

export default normalizeModuleKey;

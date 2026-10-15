/**
 * taskLabels.js
 * ---------------------------------------------------------------------------
 * Responsabilidad: traducir al español las etiquetas crudas que devuelve la API
 * de Acme (estados y tipos de incidencia). La lógica interna sigue usando
 * los valores crudos (`PENDING`, `FAILED_TESTING`, ...); acá solo se decide qué
 * texto ve el usuario.
 */

// Estado de tarea -> etiqueta visible.
const STATUS_LABELS = {
  PENDING: 'Pendiente',
  FAILED_TESTING: 'Prueba fallida'
};

// Tipo de incidencia -> etiqueta visible.
const TYPE_LABELS = {
  BUG: 'Error',
  NEW: 'Nuevo',
  IMPROVEMENT: 'Mejora'
};

/** Etiqueta en español de un estado (cae al valor crudo si es desconocido). */
export function taskStatusLabel(status) {
  if (!status) {
    return '—';
  }
  return STATUS_LABELS[status] || status;
}

/** Etiqueta en español de un tipo de incidencia (cae al crudo si es desconocido). */
export function taskTypeLabel(type) {
  if (!type) {
    return '—';
  }
  return TYPE_LABELS[type] || type;
}

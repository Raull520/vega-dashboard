<script setup>
/**
 * StatusBadge.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: mostrar una etiqueta de color con el estado de un proyecto.
 * Traduce el estado técnico (idle, active, ...) a un texto en español y agrega
 * un icono de Font Awesome como refuerzo visual.
 *
 * Nota de paleta: el único color fuera de la paleta oficial es el rojo del
 * estado `error` (excepción semántica de peligro). Todo lo demás usa
 * night/navy/mid/steel/sky/ice.
 */

import { computed } from 'vue';

const props = defineProps({
  status: {
    type: String,
    default: 'idle'
  }
});

// Clases de color por estado. Pensadas para leerse sobre superficies blancas:
// fondos claros con texto `navy`/`mid`, o pastillas rellenas con texto blanco.
const STYLES = {
  idle: 'bg-ice/70 text-navy border-sky',
  active: 'bg-steel text-white border-steel',
  'gentle-running': 'bg-navy text-white border-navy vega-pulse',
  error: 'bg-red-100 text-red-700 border-red-300',
  stopped: 'bg-sky/20 text-mid border-sky/50'
};

// Texto visible en español por estado.
const LABELS = {
  idle: 'Inactivo',
  active: 'Activo',
  'gentle-running': 'Gentle-ai en ejecución',
  error: 'Error',
  stopped: 'Detenido'
};

// Icono de Font Awesome por estado.
const ICONS = {
  idle: 'fa-power-off',
  active: 'fa-cube',
  'gentle-running': 'fa-robot',
  error: 'fa-triangle-exclamation',
  stopped: 'fa-circle-stop'
};

// Descripción corta (tooltip) que explica cada estado.
const TOOLTIPS = {
  idle: 'Inactivo: el proyecto no está activado.',
  active: 'Activo: el proyecto está reservado y listo para recibir instrucciones.',
  'gentle-running': 'Gentle-ai en ejecución: hay un proceso trabajando ahora.',
  error: 'Error: la última ejecución falló.',
  stopped: 'Detenido: el proyecto se desactivó.'
};

const classes = computed(() => STYLES[props.status] || STYLES.idle);
const label = computed(() => LABELS[props.status] || props.status);
const icon = computed(() => ICONS[props.status] || 'fa-circle');
const tooltip = computed(() => TOOLTIPS[props.status] || '');
</script>

<template>
  <span
    class="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
    :class="classes"
    :title="tooltip"
  >
    <i class="fa-solid text-[9px]" :class="icon" aria-hidden="true"></i>
    {{ label }}
  </span>
</template>

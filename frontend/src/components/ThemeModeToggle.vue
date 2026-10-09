<script setup>
/**
 * ThemeModeToggle.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: ser el toggle compacto de MODO (claro / oscuro) que vive en
 * la cabecera del panel "Configuración visual". Es un control segmentado de dos
 * botones con icono; el modo lo aplica y persiste `useTheme()`.
 *
 * Es autónomo (no recibe props ni emite eventos): lee y cambia el tema
 * compartido. Así la cabecera del panel sólo tiene que montarlo.
 */
import { useTheme } from '../composables/useTheme.js';

const { mode, setMode } = useTheme();

// Modos sobre la paleta elegida (icono + etiqueta corta).
const MODES = [
  { id: 'light', label: 'Claro', icon: 'fa-sun' },
  { id: 'dark', label: 'Oscuro', icon: 'fa-moon' }
];
</script>

<template>
  <div
    class="flex items-center gap-0.5 rounded-lg border border-sky/60 bg-ice/50 p-0.5"
    role="group"
    aria-label="Modo de color"
  >
    <button
      v-for="option in MODES"
      :key="option.id"
      type="button"
      class="flex items-center gap-1.5 rounded-md px-2.5 py-1 text-sm font-semibold transition"
      :class="mode === option.id ? 'bg-navy text-white' : 'text-mid hover:bg-white'"
      :title="option.label"
      :aria-pressed="mode === option.id"
      @click="setMode(option.id)"
    >
      <i class="fa-solid text-sm" :class="option.icon" aria-hidden="true"></i>
      {{ option.label }}
    </button>
  </div>
</template>

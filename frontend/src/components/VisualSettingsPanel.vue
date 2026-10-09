<script setup>
/**
 * VisualSettingsPanel.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: ser el panel de "Configuración visual". Ofrece elegir la
 * PALETA de colores. El MODO (claro/oscuro) vive ahora en la cabecera del panel
 * (`ThemeModeToggle.vue`), por eso este componente sólo lista las paletas.
 *
 * Las paletas viven en `utils/palettes.js` (fuente única que comparte con
 * useTheme). El tema lo aplica `useTheme()`, que escribe
 * `data-theme="<paleta>-<modo>"` en <html> y lo persiste en localStorage.
 */
import { useTheme } from '../composables/useTheme.js';
import { PALETTES } from '../utils/palettes.js';

const { palette, setPalette } = useTheme();
</script>

<template>
  <div class="h-full overflow-y-auto p-3">
    <p class="mb-2 text-xs text-mid">
      Elegí la paleta. El modo (claro/oscuro) se cambia arriba. Cada paleta tiene
      su propia versión clara y oscura.
    </p>

    <h3 class="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-steel">Paleta</h3>
    <div class="grid grid-cols-2 gap-2 sm:grid-cols-3">
      <button
        v-for="option in PALETTES"
        :key="option.id"
        type="button"
        class="flex flex-col gap-2 rounded-lg border p-2.5 text-left transition"
        :class="
          palette === option.id
            ? 'border-navy bg-ice/60 ring-1 ring-navy'
            : 'border-sky/60 hover:bg-mist'
        "
        :aria-pressed="palette === option.id"
        :title="option.label"
        @click="setPalette(option.id)"
      >
        <span class="flex items-center gap-2">
          <i
            class="fa-solid fa-swatchbook text-sm"
            :class="palette === option.id ? 'text-navy' : 'text-steel'"
            aria-hidden="true"
          ></i>
          <span class="truncate text-xs font-semibold text-night">{{ option.label }}</span>
        </span>

        <!-- Muestra de la paleta: tres tonos representativos. -->
        <span class="flex gap-1" aria-hidden="true">
          <span
            v-for="(color, index) in option.swatch"
            :key="index"
            class="h-4 flex-1 rounded-sm border border-sky/40"
            :style="{ backgroundColor: color }"
          ></span>
        </span>
      </button>
    </div>
  </div>
</template>

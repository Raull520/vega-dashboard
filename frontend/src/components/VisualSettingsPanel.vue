<script setup>
/**
 * VisualSettingsPanel.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: ser el panel de "Configuración visual". Por ahora ofrece
 * elegir la PALETA de colores (la actual, azul, o la nueva, teal) y el MODO
 * (claro u oscuro). Está pensado para crecer: más adelante se sumarán más
 * opciones de estilo (densidad, acentos, etc.).
 *
 * El tema lo aplica `useTheme()`, que escribe `data-theme="<paleta>-<modo>"` en
 * <html> y lo persiste en localStorage; este componente sólo muestra las
 * opciones y llama a `setPalette` / `setMode`.
 */
import { useTheme } from '../composables/useTheme.js';

const { palette, mode, setPalette, setMode } = useTheme();

// Paletas disponibles. `swatch` es una muestra de tres tonos representativos.
const PALETTES = [
  {
    id: 'blue',
    label: 'Paleta actual',
    description: 'Azul, la de siempre.',
    swatch: ['#c1e8ff', '#5483b3', '#021024']
  },
  {
    id: 'teal',
    label: 'Paleta nueva',
    description: 'Verde azulado.',
    swatch: ['#6ba3be', '#0c969c', '#031716']
  }
];

// Modos (claro / oscuro) sobre la paleta elegida.
const MODES = [
  { id: 'light', label: 'Claro', icon: 'fa-sun' },
  { id: 'dark', label: 'Oscuro', icon: 'fa-moon' }
];
</script>

<template>
  <div class="h-full overflow-y-auto p-3">
    <p class="mb-3 text-xs text-mid">
      Elegí la paleta y el modo. Pronto vamos a sumar más opciones de estilo.
    </p>

    <h3 class="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-steel">Paleta</h3>
    <div class="mb-4 grid grid-cols-2 gap-2">
      <button
        v-for="option in PALETTES"
        :key="option.id"
        type="button"
        class="flex flex-col gap-2 rounded-lg border p-3 text-left transition"
        :class="
          palette === option.id
            ? 'border-navy bg-ice/60 ring-1 ring-navy'
            : 'border-sky/60 hover:bg-mist'
        "
        :aria-pressed="palette === option.id"
        @click="setPalette(option.id)"
      >
        <span class="flex items-center gap-2">
          <i
            class="fa-solid fa-swatchbook text-sm"
            :class="palette === option.id ? 'text-navy' : 'text-steel'"
            aria-hidden="true"
          ></i>
          <span class="text-sm font-semibold text-night">{{ option.label }}</span>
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

        <span class="text-[11px] text-mid">{{ option.description }}</span>
      </button>
    </div>

    <h3 class="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-steel">Modo</h3>
    <div class="grid grid-cols-2 gap-2">
      <button
        v-for="option in MODES"
        :key="option.id"
        type="button"
        class="flex items-center justify-center gap-2 rounded-lg border p-3 text-sm font-semibold transition"
        :class="
          mode === option.id
            ? 'border-navy bg-ice/60 text-navy ring-1 ring-navy'
            : 'border-sky/60 text-mid hover:bg-mist'
        "
        :aria-pressed="mode === option.id"
        @click="setMode(option.id)"
      >
        <i class="fa-solid text-sm" :class="option.icon" aria-hidden="true"></i>
        {{ option.label }}
      </button>
    </div>
  </div>
</template>

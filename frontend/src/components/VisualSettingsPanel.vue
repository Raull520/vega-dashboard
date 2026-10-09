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
import { computed, ref } from 'vue';
import { useTheme } from '../composables/useTheme.js';
import { PALETTES } from '../utils/palettes.js';

const { palette, setPalette } = useTheme();

// Buscador por NOMBRE de paleta: filtra la lista mientras se escribe. Se normaliza
// el texto (minusculas y sin acentos) para que "rose" encuentre "Rose Pine".
const query = ref('');
const normalize = (text) =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
const filtered = computed(() => {
  const term = normalize(query.value.trim());
  if (!term) return PALETTES;
  return PALETTES.filter((option) => normalize(option.label).includes(term));
});
</script>

<template>
  <div class="h-full overflow-y-auto p-3">
    <p class="mb-2 text-xs text-mid">
      Elegí la paleta. El modo (claro/oscuro) se cambia arriba. Cada paleta tiene
      su propia versión clara y oscura.
    </p>

    <h3 class="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-steel">Paleta</h3>

    <!-- Buscador por nombre: filtra las paletas en vivo. -->
    <label class="relative mb-2 flex items-center">
      <i
        class="fa-solid fa-magnifying-glass pointer-events-none absolute left-2.5 text-xs text-steel"
        aria-hidden="true"
      ></i>
      <input
        v-model="query"
        type="search"
        class="w-full rounded-lg border border-sky/60 bg-ice/40 py-1.5 pl-8 pr-2 text-xs text-night placeholder:text-mid focus:border-steel focus:outline-none"
        placeholder="Buscar paleta…"
        aria-label="Buscar paleta por nombre"
      />
    </label>

    <p v-if="query && filtered.length" class="mb-1.5 text-[11px] text-mid">
      {{ filtered.length }} de {{ PALETTES.length }}
    </p>

    <p
      v-if="!filtered.length"
      class="rounded-lg border border-sky/50 bg-mist px-3 py-4 text-center text-xs text-mid"
    >
      No hay paletas que coincidan con “{{ query }}”.
    </p>

    <div v-else class="grid grid-cols-5 gap-2">
      <button
        v-for="option in filtered"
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

        <!-- Muestra de la paleta: las 9 principales (rampa de 6 + acentos secundarios). -->
        <span class="flex gap-0.5" aria-hidden="true">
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

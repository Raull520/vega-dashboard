<script setup>
/**
 * ThoughtBlock.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: mostrar el "pensamiento" del agente (razonamiento `+ Thought:`
 * y tool calls `⊙`) como un bloque COLAPSABLE, cerrado por defecto. Así queda
 * disponible pero no estorba la lectura de la conversación o de la consola.
 *
 * Recibe líneas del stream `thought` y las normaliza: acepta tanto strings como
 * objetos `{ line, ts }`. Es una superficie CLARA (tema del proyecto), compacta
 * y sin dependencias externas.
 */
import { computed, ref } from 'vue';

const props = defineProps({
  // Líneas de pensamiento: `string[]` u `{ line, ts }[]`.
  lines: {
    type: Array,
    default: () => []
  }
});

// Cerrado por defecto: el bloque existe pero no estorba.
const open = ref(false);

// Normalizamos cada entrada a `{ line, ts }` (ts opcional) para render uniforme.
const items = computed(() =>
  props.lines.map((entry) =>
    typeof entry === 'string'
      ? { line: entry, ts: null }
      : { line: String(entry?.line ?? ''), ts: entry?.ts ?? null }
  )
);

// Cantidad de líneas para la etiqueta del encabezado.
const count = computed(() => items.value.length);

/** Convierte el timestamp a una hora legible (si existe). */
function formatTime(ts) {
  if (!ts) {
    return '';
  }
  return new Date(ts).toLocaleTimeString();
}
</script>

<template>
  <div class="mb-1.5 overflow-hidden rounded-lg border border-sky/60 bg-ice/60">
    <!-- Encabezado plegable: click para expandir/contraer. -->
    <button
      type="button"
      class="flex w-full items-center gap-1.5 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-mid transition hover:text-navy"
      :aria-expanded="open"
      @click="open = !open"
    >
      <i
        class="fa-solid text-[9px] text-steel"
        :class="open ? 'fa-chevron-down' : 'fa-chevron-right'"
        aria-hidden="true"
      ></i>
      Pensamiento · {{ count }} líneas
    </button>

    <!-- Cuerpo: líneas monoespaciadas, atenuadas, con el espaciado preservado. -->
    <div v-show="open" class="border-t border-sky/50 bg-mist px-2.5 py-1.5">
      <p
        v-for="(item, index) in items"
        :key="index"
        class="console-font whitespace-pre-wrap break-words text-[11px] leading-relaxed text-mid"
      >
        <span class="mr-2 text-steel/60">{{ formatTime(item.ts) }}</span>{{ item.line }}
      </p>
    </div>
  </div>
</template>

<script setup>
/**
 * ConsoleDrawer.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: mostrar la salida (logs) de un proyecto en un panel
 * plegable y auto-scroll al final cuando llegan líneas nuevas.
 *
 * La terminal usa tipografía monoespaciada y colorea cada línea según su
 * stream: stdout (ice), stderr (rojo, excepción semántica) y gentle (sky). Las
 * líneas de pensamiento (`thought`) se agrupan en un bloque colapsable
 * (`ThoughtBlock.vue`).
 *
 * Nota de tema: este panel es la ÚNICA superficie que permanece oscura en el
 * tema claro. Es un acento intencional para leer logs monoespaciados, por eso
 * se mantiene `night` de fondo con texto `ice`, bien delimitado por su borde.
 */
import { computed, nextTick, ref, watch } from 'vue';
import ThoughtBlock from './ThoughtBlock.vue';

const props = defineProps({
  logs: {
    type: Array,
    default: () => []
  },
  // Cuando `fill` es true, la consola crece hasta llenar a su padre (en vez de
  // usar una altura fija) y el panel de logs scrollea internamente.
  fill: {
    type: Boolean,
    default: false
  }
});

const emit = defineEmits(['clear']);
// El panel arranca abierto y guardamos una referencia al contenedor scrolleable.
const open = ref(true);
const scroller = ref(null);

const hasLogs = computed(() => props.logs.length > 0);

/**
 * Agrupa corridas CONTIGUAS del stream `thought` en un segmento `thought` (que
 * se renderiza con `ThoughtBlock`). El resto de las líneas se renderiza igual
 * que siempre. Un segmento se cierra cuando aparece una línea de otro stream.
 * Forma: `[{ kind: 'thought', lines } | { kind: 'line', entry }]`.
 */
const segments = computed(() => {
  const result = [];
  for (const entry of props.logs) {
    const last = result[result.length - 1];
    if (entry?.stream === 'thought') {
      if (last && last.kind === 'thought') {
        last.lines.push(entry.line);
      } else {
        result.push({ kind: 'thought', lines: [entry.line] });
      }
    } else {
      result.push({ kind: 'line', entry });
    }
  }
  return result;
});

// Color del texto según el stream: normal, error o gentle-ai.
const STREAM_CLASSES = {
  stdout: 'text-ice',
  stderr: 'text-red-400',
  gentle: 'text-sky'
};

function lineClass(stream) {
  return STREAM_CLASSES[stream] || 'text-ice';
}

// Convierte el timestamp a una hora legible.
function formatTime(ts) {
  if (!ts) {
    return '';
  }
  return new Date(ts).toLocaleTimeString();
}

// Cuando llega una línea nueva, bajamos el scroll al final.
watch(
  () => props.logs.length,
  async () => {
    if (!open.value) {
      return;
    }
    await nextTick();
    if (scroller.value) {
      scroller.value.scrollTop = scroller.value.scrollHeight;
    }
  }
);
</script>

<template>
  <div
    class="flex flex-col overflow-hidden rounded-lg border border-steel/50 bg-night"
    :class="fill && open ? 'h-full' : ''"
  >
    <div class="flex items-center justify-between border-b border-steel/40 bg-navy/70 px-3 py-1.5">
      <!-- Botón para plegar/desplegar la consola. -->
      <button
        type="button"
        class="flex items-center gap-1.5 text-xs font-semibold text-sky transition hover:text-ice"
        :aria-label="open ? 'Ocultar consola' : 'Mostrar consola'"
        @click="open = !open"
      >
        <i class="fa-solid fa-terminal text-[10px] text-steel" aria-hidden="true"></i>
        <i class="fa-solid text-[9px]" :class="open ? 'fa-chevron-up' : 'fa-chevron-down'" aria-hidden="true"></i>
        Consola
        <span class="text-sky/50">({{ logs.length }})</span>
      </button>
      <!-- Botón para limpiar la consola. -->
      <button
        type="button"
        class="flex items-center gap-1 rounded border border-steel/50 px-2 py-0.5 text-[10px] uppercase tracking-wide text-sky transition hover:border-steel hover:text-ice"
        title="Limpiar la consola"
        aria-label="Limpiar la consola"
        @click="emit('clear')"
      >
        <i class="fa-solid fa-broom text-[9px]" aria-hidden="true"></i>
        Limpiar
      </button>
    </div>

    <div
      v-show="open"
      ref="scroller"
      class="console-font overflow-y-auto px-3 py-2 text-xs leading-relaxed"
      :class="fill ? 'min-h-0 flex-1' : 'max-h-56'"
    >
      <p v-if="!hasLogs" class="text-sky/40">Aún no hay salida.</p>
      <template v-for="(segment, index) in segments" :key="index">
        <!-- Pensamiento del agente: bloque colapsable (surface clara). -->
        <ThoughtBlock v-if="segment.kind === 'thought'" :lines="segment.lines" />
        <!-- Cualquier otra línea: exactamente como antes. -->
        <p v-else class="whitespace-pre-wrap break-words" :class="lineClass(segment.entry.stream)">
          <span class="mr-2 text-sky/40">{{ formatTime(segment.entry.ts) }}</span>{{ segment.entry.line }}
        </p>
      </template>
    </div>
  </div>
</template>

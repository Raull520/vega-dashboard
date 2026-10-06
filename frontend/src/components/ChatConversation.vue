<script setup>
/**
 * ChatConversation.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: mostrar una conversación estilo WhatsApp en una superficie
 * CLARA (no la terminal oscura). Cada mensaje se estiliza según su `stream`:
 *  - `user`   → burbuja a la derecha (lo que escribió el usuario).
 *  - `gizmo`  → burbuja a la izquierda (el texto de Gizmo).
 *  - `system` → línea centrada y atenuada (mensajes de ciclo de vida).
 *  - `debug`/`stdout`/`stderr` → detalle atenuado, visible solo con `showDebug`.
 *
 * Los mensajes consecutivos del mismo stream se funden en una sola burbuja
 * (unidas con saltos de línea) para no fragmentar la lectura. El primer
 * timestamp del grupo se muestra como etiqueta de hora.
 *
 * Auto-scroll al fondo cuando cambia la cantidad de mensajes.
 */
import { computed, nextTick, ref, watch } from 'vue';

const props = defineProps({
  // Lista de entradas `{ stream, line, ts }` del objetivo actual.
  messages: {
    type: Array,
    default: () => []
  },
  // ¿Mostrar las líneas de detalle (debug/stdout/stderr)? Por defecto no.
  showDebug: {
    type: Boolean,
    default: false
  },
  // Cuando `fill` es true, la conversación crece hasta llenar a su padre (en
  // vez de usar una altura fija) y scrollea internamente.
  fill: {
    type: Boolean,
    default: false
  }
});

// Contenedor scrolleable para el auto-scroll.
const scroller = ref(null);

// Streams que son "detalle" y solo se ven con `showDebug`.
const DETAIL_STREAMS = ['debug', 'stdout', 'stderr'];

/**
 * Agrupa los mensajes consecutivos del mismo stream en un solo bloque.
 * Los streams de detalle se omiten salvo que `showDebug` esté activo.
 * Devuelve `[{ stream, lines: [...], ts }]`.
 */
const groups = computed(() => {
  const result = [];
  for (const message of props.messages) {
    const stream = message?.stream || 'stdout';
    if (DETAIL_STREAMS.includes(stream) && !props.showDebug) {
      continue;
    }
    const last = result[result.length - 1];
    if (last && last.stream === stream) {
      last.lines.push(message.line);
    } else {
      result.push({ stream, lines: [message.line], ts: message.ts });
    }
  }
  return result;
});

/** Convierte el timestamp a una hora legible HH:MM. */
function formatTime(ts) {
  if (!ts) {
    return '';
  }
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

// Al llegar mensajes nuevos (o al mostrar/ocultar el detalle), bajamos el
// scroll al final.
watch(
  () => [props.messages.length, props.showDebug],
  async () => {
    await nextTick();
    if (scroller.value) {
      scroller.value.scrollTop = scroller.value.scrollHeight;
    }
  }
);
</script>

<template>
  <div
    ref="scroller"
    class="overflow-y-auto rounded-lg border border-sky/50 bg-ice/40 px-3 py-3"
    :class="fill ? 'h-full min-h-0' : 'max-h-[60vh] min-h-[120px]'"
  >
    <p v-if="groups.length === 0" class="text-center text-[11px] text-steel">Aún no hay mensajes.</p>

    <template v-for="(group, index) in groups" :key="index">
      <!-- Mensaje del usuario: burbuja a la derecha. -->
      <div v-if="group.stream === 'user'" class="mb-2 flex justify-end">
        <div class="max-w-[75%] rounded-2xl rounded-br-sm bg-navy px-3 py-1.5 text-white shadow-sm">
          <p class="console-font whitespace-pre-wrap break-words text-xs">{{ group.lines.join('\n') }}</p>
          <p class="mt-0.5 text-right text-[9px] text-white/60">{{ formatTime(group.ts) }}</p>
        </div>
      </div>

      <!-- Texto de Gizmo: burbuja a la izquierda. -->
      <div v-else-if="group.stream === 'gizmo'" class="mb-2 flex justify-start">
        <div class="max-w-[75%] rounded-2xl rounded-bl-sm border border-sky/60 bg-white px-3 py-1.5 text-night shadow-sm">
          <p class="console-font whitespace-pre-wrap break-words text-xs">{{ group.lines.join('\n') }}</p>
          <p class="mt-0.5 text-left text-[9px] text-steel">{{ formatTime(group.ts) }}</p>
        </div>
      </div>

      <!-- Mensaje de sistema: centrado, atenuado, sin burbuja. -->
      <p
        v-else-if="group.stream === 'system'"
        class="mb-1.5 text-center text-[10px] leading-snug text-steel"
      >
        <span class="console-font whitespace-pre-wrap break-words">{{ group.lines.join('\n') }}</span>
      </p>

      <!-- Detalle interno (solo con showDebug): línea atenuada. -->
      <p
        v-else
        class="console-font mb-1 whitespace-pre-wrap break-words text-[11px]"
        :class="group.stream === 'stderr' ? 'text-red-400/80' : 'text-sky/70'"
      >
        <span class="mr-2 text-sky/40">{{ formatTime(group.ts) }}</span>{{ group.lines.join('\n') }}
      </p>
    </template>
  </div>
</template>

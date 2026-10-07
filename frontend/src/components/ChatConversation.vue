<script setup>
/**
 * ChatConversation.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: mostrar una conversación estilo WhatsApp en una superficie
 * CLARA (no la terminal oscura). Cada mensaje se estiliza según su `stream`:
 *  - `user`   → burbuja a la derecha (lo que escribió el usuario).
 *  - `gizmo`  → burbuja a la izquierda (el texto de Gizmo, con formato suave).
 *  - `system` → línea centrada y atenuada (mensajes de ciclo de vida).
 *  - `debug`/`stdout`/`stderr` → detalle atenuado, visible solo con `showDebug`.
 *
 * Los mensajes consecutivos del mismo stream se funden en una sola burbuja
 * (unidas con saltos de línea) para no fragmentar la lectura. Las líneas de
 * detalle idénticas y consecutivas se colapsan con un sufijo `×N`. A TODOS los
 * textos se les quitan los códigos de escape ANSI.
 *
 * Si hay una pregunta pendiente (`question`) se muestra su TEXTO en un bloque
 * "Pregunta pendiente"; si trae una lista numerada, sus ítems se muestran como
 * botones (y el texto no los repite). Si no hay pregunta, la última respuesta de
 * Gizmo que termina en lista numerada también ofrece botones. Al hacer click en
 * un botón se emite `answer`.
 *
 * Auto-scroll al fondo cuando cambia la cantidad de mensajes.
 */
import { computed, nextTick, ref, watch } from 'vue';
import { extractNumberedOptions, formatMessageHtml, stripAnsi } from '../utils/messageFormat.js';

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
  },
  // Pregunta pendiente del worker (si está esperando una decisión). Si trae
  // una lista numerada, sus ítems se muestran como botones.
  question: {
    type: String,
    default: ''
  }
});

const emit = defineEmits(['answer']);

// Contenedor scrolleable para el auto-scroll.
const scroller = ref(null);

// Streams que son "detalle" y solo se ven con `showDebug`.
const DETAIL_STREAMS = ['debug', 'stdout', 'stderr'];

/** Colapsa líneas idénticas y consecutivas en `{ text, count }`. */
function collapseLines(lines) {
  const entries = [];
  for (const line of lines) {
    const last = entries[entries.length - 1];
    if (last && last.text === line) {
      last.count += 1;
    } else {
      entries.push({ text: line, count: 1 });
    }
  }
  return entries;
}

/**
 * Agrupa los mensajes consecutivos del mismo stream en un solo bloque y quita
 * el ANSI de cada línea. Los streams de detalle se omiten salvo que `showDebug`
 * esté activo y se colapsan sus líneas repetidas. Devuelve
 * `[{ stream, lines, entries?, ts }]`.
 */
const groups = computed(() => {
  const result = [];
  for (const message of props.messages) {
    const stream = message?.stream || 'stdout';
    if (DETAIL_STREAMS.includes(stream) && !props.showDebug) {
      continue;
    }
    const line = stripAnsi(message.line);
    const incoming = Array.isArray(message.attachments) ? message.attachments : [];
    const last = result[result.length - 1];
    // Los mensajes del usuario NO se funden entre sí: cada envío es una burbuja
    // propia (estilo WhatsApp). El resto de streams sí se agrupa por bloque.
    if (last && last.stream === stream && stream !== 'user') {
      last.lines.push(line);
      if (incoming.length > 0) {
        last.attachments = [...(last.attachments || []), ...incoming];
      }
    } else {
      result.push({ stream, lines: [line], ts: message.ts, attachments: [...incoming] });
    }
  }
  return result.map((group) =>
    DETAIL_STREAMS.includes(group.stream)
      ? { ...group, entries: collapseLines(group.lines) }
      : group
  );
});

// Opciones de la pregunta pendiente del worker (si trae una lista numerada).
const questionOptions = computed(() => extractNumberedOptions(props.question));

// Texto de la pregunta pendiente SIN las líneas de opciones: las opciones ya se
// muestran como botones abajo, así que acá va solo la prosa para no duplicar.
// Sin esto, una pregunta que llega por el marcador `[[VEGA_QUESTION]]` (cuyas
// líneas son protocolo y no se muestran) quedaba invisible.
const questionText = computed(() => {
  const raw = String(props.question || '').trim();
  if (!raw) {
    return '';
  }
  if (questionOptions.value.length < 2) {
    return raw;
  }
  return raw
    .split('\n')
    .filter((line) => !/^\s*\d+[.)]\s+/.test(line))
    .join('\n')
    .trim();
});

// Opciones del último mensaje de Gizmo (solo si TERMINA en lista numerada).
const messageOptions = computed(() => {
  for (let index = props.messages.length - 1; index >= 0; index -= 1) {
    const message = props.messages[index];
    if (message?.stream === 'gizmo') {
      return extractNumberedOptions(message.line, { trailingOnly: true });
    }
  }
  return [];
});

// Botones a mostrar: prioriza la pregunta pendiente; si no, la última respuesta.
const actionOptions = computed(() =>
  questionOptions.value.length >= 2 ? questionOptions.value : messageOptions.value
);

/** Envía la opción elegida como respuesta al padre. */
function chooseOption(option) {
  emit('answer', option);
}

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
  () => [props.messages.length, props.showDebug, actionOptions.value.length, questionText.value],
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
          <!-- Miniaturas numeradas: el número indica el orden en que viajan a
               Gizmo (1, 2, 3…), así el usuario sabe cómo se procesan. -->
          <div v-if="group.attachments?.length" class="mb-1 flex flex-wrap justify-end gap-1.5">
            <div
              v-for="(attachment, attachmentIndex) in group.attachments"
              :key="attachmentIndex"
              class="relative"
            >
              <img
                :src="attachment.src"
                :alt="attachment.name"
                :title="`${attachmentIndex + 1}. ${attachment.name}`"
                class="max-h-40 max-w-[200px] rounded-lg border border-white/20 object-contain"
              />
              <span
                class="absolute left-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-night/80 text-[10px] font-semibold text-white ring-1 ring-white/40"
              >{{ attachmentIndex + 1 }}</span>
            </div>
          </div>
          <div
            v-if="group.lines.join('\n').trim()"
            class="console-font break-words text-xs leading-relaxed [&_code]:bg-white/15 [&_code]:text-white [&_strong]:text-white"
            v-html="formatMessageHtml(group.lines.join('\n'))"
          ></div>
          <p class="mt-0.5 text-right text-[9px] text-white/60">{{ formatTime(group.ts) }}</p>
        </div>
      </div>

      <!-- Texto de Gizmo: burbuja a la izquierda con formato suave. -->
      <div v-else-if="group.stream === 'gizmo'" class="mb-2 flex justify-start">
        <div
          class="max-w-[85%] rounded-2xl rounded-bl-sm border border-sky/60 bg-white px-3 py-1.5 text-xs leading-relaxed text-night shadow-sm"
          v-html="formatMessageHtml(group.lines.join('\n'))"
        ></div>
      </div>

      <!-- Mensaje de sistema: centrado, atenuado, sin burbuja. -->
      <p
        v-else-if="group.stream === 'system'"
        class="mb-1.5 text-center text-[10px] leading-snug text-steel"
      >
        <span class="console-font whitespace-pre-wrap break-words">{{ group.lines.join('\n') }}</span>
      </p>

      <!-- Detalle interno (solo con showDebug): líneas atenuadas y colapsadas. -->
      <div v-else class="mb-1">
        <div
          v-for="(entry, entryIndex) in group.entries"
          :key="entryIndex"
          class="console-font break-words text-[11px]"
          :class="group.stream === 'stderr' ? 'text-red-400/80' : 'text-sky/70'"
        >
          <span class="mr-2 text-sky/40">{{ entryIndex === 0 ? formatTime(group.ts) : '' }}</span>
          <span class="whitespace-pre-wrap">{{ entry.text }}</span>
          <span v-if="entry.count > 1" class="ml-1 text-sky/50">×{{ entry.count }}</span>
        </div>
      </div>
    </template>

    <!-- Pregunta pendiente: muestra su texto para que no quede invisible cuando
         llega por el marcador `[[VEGA_QUESTION]]`. Las opciones (si las hay) se
         muestran como botones abajo, así que acá no se repiten. -->
    <div
      v-if="questionText"
      class="mt-2 rounded-lg border border-steel/50 bg-white/80 px-2.5 py-1.5"
    >
      <p class="mb-0.5 text-[10px] font-semibold uppercase tracking-wide text-steel">
        Pregunta pendiente
      </p>
      <div
        class="text-xs leading-relaxed text-night"
        v-html="formatMessageHtml(questionText)"
      ></div>
    </div>

    <!-- Opciones accionables: responden la pregunta pendiente de un toque. -->
    <div v-if="actionOptions.length >= 2" class="mt-2 flex flex-wrap gap-1.5 border-t border-sky/40 pt-2">
      <button
        v-for="(option, optionIndex) in actionOptions"
        :key="optionIndex"
        type="button"
        class="rounded-full border border-steel/70 bg-white px-2.5 py-1 text-left text-[11px] text-navy transition hover:border-steel hover:bg-ice"
        :title="option"
        @click="chooseOption(option)"
      >
        <span class="console-font mr-1 text-steel">{{ optionIndex + 1 }}.</span>{{ option }}
      </button>
    </div>
  </div>
</template>

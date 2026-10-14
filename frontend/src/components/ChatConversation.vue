<script setup>
/**
 * ChatConversation.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: mostrar una conversación estilo WhatsApp en una superficie
 * CLARA (no la terminal oscura). Cada mensaje se estiliza según su `stream`:
 *  - `user`   → burbuja a la derecha (lo que escribió el usuario).
 *  - `gizmo`  → burbuja a la izquierda (el texto de Gizmo, con formato suave).
 *  - `system` → línea centrada y atenuada (mensajes de ciclo de vida).
 *  - `thought` → bloque colapsable "Pensamiento" (razonamiento/tool calls),
 *    visible siempre, sin depender de `showDebug`.
 *  - `debug`/`stdout`/`stderr` → detalle atenuado, visible solo con `showDebug`.
 *
 * Los mensajes consecutivos del mismo stream se funden en una sola burbuja
 * (unidas con saltos de línea) para no fragmentar la lectura. Las líneas de
 * detalle idénticas y consecutivas se colapsan con un sufijo `×N`. A TODOS los
 * textos se les quitan los códigos de escape ANSI.
 *
 * Si hay una pregunta pendiente (`question`) se muestra su TEXTO en un bloque
 * "Pregunta pendiente"; si trae una lista numerada, sus ítems se muestran como
 * opciones seleccionables (y el texto no los repite). Si no hay pregunta, la
 * última respuesta de Gizmo que termina en lista numerada también ofrece
 * opciones. La opción NO se envía al hacer click: se marca como elegida y recién
 * el botón "Enviar" emite `answer`. Una opción del tipo "otra respuesta" (por
 * palabras clave) abre un campo de texto para escribir la propia. Tras enviar,
 * las opciones se ocultan hasta que llegue una pregunta nueva.
 *
 * Scroll de la conversación: por defecto se muestra desde los ÚLTIMOS mensajes
 * (pegada al fondo). Si el usuario scrollea, su posición se respeta (los
 * mensajes nuevos NO le mueven la vista) y se recuerda por `scrollKey`, así al
 * minimizar/expandir consolas o cambiar de panel vuelve donde la dejó.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { extractNumberedOptions, formatMessageHtml, isFreeTextOption, stripAnsi } from '../utils/messageFormat.js';
import {
  forgetScroll,
  isAtBottom,
  offsetFromBottom,
  rememberScroll,
  resolveRestoreScroll
} from '../utils/scrollMemory.js';
import ThoughtBlock from './ThoughtBlock.vue';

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
  // una lista numerada, sus ítems se muestran como opciones seleccionables.
  question: {
    type: String,
    default: ''
  },
  // ¿El asistente está generando la respuesta? Muestra una burbuja "escribiendo"
  // con tres puntos animados al final de la conversación (sensación de chat vivo).
  typing: {
    type: Boolean,
    default: false
  },
  // Identidad del objetivo (proyecto u objetivo virtual). Con ella se recuerda
  // dónde quedó el scroll, para restaurarlo al remontar la consola.
  scrollKey: {
    type: String,
    default: ''
  }
});

const emit = defineEmits(['answer']);

// Tope de crecimiento (112px ≈ 5 líneas a `leading-5`) del campo "otra
// respuesta": crece con el texto y recién ahí scrollea, igual que los
// compositores principales del dashboard (no se corre hacia la derecha).
const ANSWER_MAX_HEIGHT = 112;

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
  // Marca si una línea de detalle OCULTA cortó la corrida de `thought` actual.
  // Solo afecta a `thought`: dos pensamientos separados por una línea de detalle
  // no deben fundirse en un único bloque. El resto de streams conserva su
  // comportamiento (se funden por stream como siempre).
  let breakThoughtRun = false;
  for (const message of props.messages) {
    const stream = message?.stream || 'stdout';
    if (DETAIL_STREAMS.includes(stream) && !props.showDebug) {
      breakThoughtRun = true;
      continue;
    }
    const line = stripAnsi(message.line);
    const incoming = Array.isArray(message.attachments) ? message.attachments : [];
    const last = result[result.length - 1];
    const mergesThought = stream === 'thought' && breakThoughtRun;
    // Los mensajes del usuario NO se funden entre sí: cada envío es una burbuja
    // propia (estilo WhatsApp). El resto de streams sí se agrupa por bloque.
    if (last && last.stream === stream && stream !== 'user' && !mergesThought) {
      last.lines.push(line);
      if (incoming.length > 0) {
        last.attachments = [...(last.attachments || []), ...incoming];
      }
    } else {
      result.push({ stream, lines: [line], ts: message.ts, attachments: [...incoming] });
    }
    breakThoughtRun = false;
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

// Opciones a mostrar: prioriza la pregunta pendiente; si no, la última respuesta.
const actionOptions = computed(() =>
  questionOptions.value.length >= 2 ? questionOptions.value : messageOptions.value
);

// Origen de las opciones: 'question' (pregunta pendiente) o 'message' (lista
// numerada del último mensaje de Gizmo). Sirve para identificar el conjunto.
const optionsSource = computed(() =>
  questionOptions.value.length >= 2 ? 'question' : 'message'
);

// Identidad del conjunto de opciones actual. Se usa para ocultarlas una vez que
// el usuario ya respondió, sin depender de que el bridge borre la pregunta.
const optionsKey = computed(() =>
  actionOptions.value.length >= 2
    ? `${optionsSource.value}:${actionOptions.value.join('\u0001')}`
    : ''
);

// Conjunto de opciones ya respondido localmente (se oculta hasta que cambie).
const dismissedKey = ref('');

// ¿El usuario ya respondió la pregunta/opciones actuales? Se pone en true al
// confirmar una opción con Enviar o al aparecer un mensaje del usuario (respondió
// por texto en la barra de comando). Se vuelve a false cuando llega una pregunta
// nueva o texto nuevo de Gizmo, así las opciones de un turno nuevo se ofrecen de
// nuevo. Sin esto, responder por texto dejaba las opciones de la pregunta pegadas.
const answered = ref(false);

// Opción elegida (índice dentro de actionOptions; -1 = ninguna).
const selectedIndex = ref(-1);
// Texto libre cuando la opción elegida es del tipo "otra respuesta".
const freeText = ref('');
// Referencia al campo de texto libre (para auto-ajustar su alto).
const freeTextarea = ref(null);

// Opciones visibles: hay al menos dos, el usuario todavía no respondió y no es un
// conjunto ya descartado.
const showOptions = computed(
  () =>
    actionOptions.value.length >= 2 &&
    !answered.value &&
    optionsKey.value !== dismissedKey.value
);

// Texto de la opción elegida (si hay una).
const selectedOption = computed(() =>
  selectedIndex.value >= 0 ? actionOptions.value[selectedIndex.value] || '' : ''
);

// ¿La opción elegida pide texto libre ("otra respuesta")?
const selectedIsFree = computed(
  () => selectedIndex.value >= 0 && isFreeTextOption(selectedOption.value)
);

// Se puede enviar: hay una opción elegida y, si es libre, tiene texto.
const canSend = computed(() => {
  if (selectedIndex.value < 0) {
    return false;
  }
  return selectedIsFree.value ? freeText.value.trim() !== '' : true;
});

/** Marca una opción como elegida (NO envía: el envío es explícito con Enviar). */
function selectOption(index) {
  selectedIndex.value = index;
  // Solo la opción libre conserva texto propio; las demás lo descartan.
  if (!isFreeTextOption(actionOptions.value[index] || '')) {
    freeText.value = '';
  }
}

/** Envía la respuesta elegida. Recién acá se emite `answer` al padre. */
function sendAnswer() {
  if (!canSend.value) {
    return;
  }
  const answer = selectedIsFree.value ? freeText.value.trim() : selectedOption.value;
  // Ocultamos las opciones de inmediato; el eco del mensaje lo agrega el padre.
  dismissedKey.value = optionsKey.value;
  answered.value = true;
  emit('answer', answer);
  selectedIndex.value = -1;
  freeText.value = '';
}

/**
 * Ajusta el alto del campo "otra respuesta" a su contenido, hasta un tope. Así
 * arranca a la altura base y crece de forma prolija cuando el texto es largo,
 * en vez de correrse horizontalmente como un input de una sola línea.
 */
function autoGrowFreeText() {
  const element = freeTextarea.value;
  if (!element) {
    return;
  }
  element.style.height = 'auto';
  element.style.height = `${Math.min(element.scrollHeight, ANSWER_MAX_HEIGHT)}px`;
}

/** Refresca el alto del campo mientras se escribe. */
function handleFreeTextInput() {
  autoGrowFreeText();
}

/** Enter envía la respuesta; Shift+Enter inserta un salto de línea. */
function handleFreeTextKeydown(event) {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    sendAnswer();
  }
}

// Al llegar una pregunta NUEVA, reiniciamos la selección y volvemos a mostrar
// las opciones. El colapso a vacío tras responder NO reinicia nada (así las
// opciones ya respondidas siguen ocultas).
watch(
  () => props.question,
  (next, prev) => {
    if (next && next !== prev) {
      selectedIndex.value = -1;
      freeText.value = '';
      dismissedKey.value = '';
      answered.value = false;
    }
  }
);

// Sincronizamos el estado "respondida" con los mensajes nuevos: un mensaje del
// usuario (respondió por texto en la barra de comando) da la pregunta por
// respondida y oculta las opciones; un mensaje nuevo de Gizmo vuelve a habilitar
// las opciones del turno nuevo. Así la pregunta no queda pegada cuando la
// respuesta llega por fuera de los botones.
watch(
  () => props.messages.length,
  (next, prev) => {
    if (next <= prev) {
      return;
    }
    for (let index = prev; index < next; index += 1) {
      const message = props.messages[index];
      if (message?.stream === 'user') {
        answered.value = true;
        selectedIndex.value = -1;
        freeText.value = '';
        dismissedKey.value = optionsKey.value;
      } else if (message?.stream === 'gizmo') {
        answered.value = false;
      }
    }
  }
);

/** Convierte el timestamp a una hora legible HH:MM. */
function formatTime(ts) {
  if (!ts) {
    return '';
  }
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

// --- Scroll de la conversación -------------------------------------------------
// `stick` indica si seguimos al fondo. Arranca en true: por defecto la consola
// se muestra desde los ÚLTIMOS mensajes.
const stick = ref(true);

/** Medidas actuales del contenedor scrolleable. */
function metrics() {
  const element = scroller.value;
  if (!element) {
    return null;
  }
  return {
    scrollHeight: element.scrollHeight,
    scrollTop: element.scrollTop,
    clientHeight: element.clientHeight
  };
}

/** Recuerda la posición actual (distancia al fondo) para este objetivo. */
function persistScroll() {
  const current = metrics();
  if (!current) {
    return;
  }
  rememberScroll(props.scrollKey, offsetFromBottom(current));
}

/** Lleva la conversación al fondo y vuelve a "seguir" los mensajes nuevos. */
async function scrollToBottom() {
  await nextTick();
  const element = scroller.value;
  if (!element) {
    return;
  }
  element.scrollTop = element.scrollHeight;
  stick.value = true;
  persistScroll();
}

/** El usuario scrolleó: respetamos su posición (y la recordamos). */
function handleScroll() {
  const current = metrics();
  if (!current) {
    return;
  }
  stick.value = isAtBottom(offsetFromBottom(current));
  persistScroll();
}

// Al montar: si el usuario había dejado la conversación a mitad, volvemos ahí;
// si no (o si estaba al fondo), mostramos los últimos mensajes.
onMounted(async () => {
  await nextTick();
  const element = scroller.value;
  if (!element) {
    return;
  }
  const restore = resolveRestoreScroll(props.scrollKey, element);
  if (restore === null) {
    element.scrollTop = element.scrollHeight;
    stick.value = true;
  } else {
    element.scrollTop = restore;
    stick.value = false;
  }
  persistScroll();
});

onBeforeUnmount(persistScroll);

// Al llegar mensajes nuevos (o al mostrar/ocultar el detalle) seguimos al fondo
// SOLO si el usuario ya estaba ahí; si scrolleó, le dejamos la vista quieta.
watch(
  () => [props.messages.length, props.showDebug, props.typing, actionOptions.value.length, questionText.value],
  async () => {
    // Conversación limpiada: olvidamos la posición y arrancamos de cero.
    if (props.messages.length === 0) {
      forgetScroll(props.scrollKey);
      await nextTick();
      if (scroller.value) {
        scroller.value.scrollTop = 0;
      }
      stick.value = true;
      return;
    }
    if (stick.value) {
      await scrollToBottom();
      return;
    }
    // Sin mover la vista, refrescamos la memoria con la distancia al fondo ya
    // recalculada (el contenedor creció con los mensajes nuevos).
    await nextTick();
    persistScroll();
  }
);
</script>

<template>
  <div
    ref="scroller"
    class="overflow-y-auto rounded-lg border border-sky/50 bg-ice/40 px-3 py-3"
    :class="fill ? 'h-full min-h-0' : 'max-h-[60vh] min-h-[120px]'"
    @scroll.passive="handleScroll"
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

      <!-- Pensamiento del agente (razonamiento + tool calls): bloque colapsable,
           visible SIEMPRE, sin depender de `showDebug`. -->
      <ThoughtBlock
        v-else-if="group.stream === 'thought'"
        :lines="group.lines"
      />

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

    <!-- Indicador "escribiendo": burbuja a la izquierda con tres puntos animados
         mientras el asistente genera la respuesta (sensación de chat en vivo). -->
    <div
      v-if="typing"
      class="mb-2 flex justify-start"
      aria-live="polite"
      aria-label="El asistente está escribiendo"
    >
      <div class="flex items-center rounded-2xl rounded-bl-sm border border-sky/60 bg-white px-3 py-2 shadow-sm">
        <span class="typing-dot" aria-hidden="true"></span>
        <span class="typing-dot" aria-hidden="true"></span>
        <span class="typing-dot" aria-hidden="true"></span>
      </div>
    </div>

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

    <!-- Opciones accionables: se ELIGEN (no se envían) y se confirman con Enviar. -->
    <div v-if="showOptions" class="mt-2 border-t border-sky/40 pt-2">
      <div class="flex flex-wrap gap-1.5">
        <button
          v-for="(option, optionIndex) in actionOptions"
          :key="optionIndex"
          type="button"
          class="rounded-full border px-2.5 py-1 text-left text-[11px] transition"
          :class="selectedIndex === optionIndex
            ? 'border-navy bg-navy text-white'
            : 'border-steel/70 bg-white text-navy hover:border-steel hover:bg-ice'"
          :title="option"
          :aria-pressed="selectedIndex === optionIndex"
          @click="selectOption(optionIndex)"
        >
          <span
            class="console-font mr-1"
            :class="selectedIndex === optionIndex ? 'text-ice/80' : 'text-steel'"
          >{{ optionIndex + 1 }}.</span>{{ option }}
        </button>
      </div>

      <!-- Opción "otra respuesta": al elegirla, el usuario escribe la suya.
           Es un textarea que crece verticalmente (hasta ~5 líneas) y recién
           ahí scrollea, igual que los compositores principales. -->
      <textarea
        v-if="selectedIsFree"
        ref="freeTextarea"
        v-model="freeText"
        rows="1"
        class="mt-1.5 h-9 max-h-28 w-full resize-none overflow-y-auto rounded-md border border-sky/70 bg-ice/50 px-2 py-1.5 text-xs leading-5 text-night placeholder:text-sky focus:border-steel focus:outline-none focus:ring-1 focus:ring-steel/50"
        placeholder="Escribí tu respuesta…"
        aria-label="Otra respuesta"
        @keydown="handleFreeTextKeydown"
        @input="handleFreeTextInput"
      ></textarea>

      <div class="mt-1.5 flex justify-end">
        <button
          type="button"
          class="rounded-md border border-navy bg-navy px-2.5 py-1 text-xs font-semibold text-white transition hover:border-mid hover:bg-mid disabled:opacity-40"
          :disabled="!canSend"
          @click="sendAnswer"
        >
          Enviar
        </button>
      </div>
    </div>
  </div>
</template>

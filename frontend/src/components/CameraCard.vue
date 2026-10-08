<script setup>
/**
 * CameraCard.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: representar UN proyecto (un módulo cargado) dentro de la
 * grilla central. Muestra su consumo de tokens, su conversación en vivo
 * (burbujas estilo WhatsApp, igual que el chat de Gizmo) y una barra de
 * comando para enviarle instrucciones a su worker de Gizmo.
 *
 * La salida del módulo se muestra como una conversación (`ChatConversation`)
 * en vez de la terminal oscura: los textos de Gizmo van a la izquierda y los
 * `stdout`/`stderr`/`debug` quedan como detalle atenuado (`show-debug`), así
 * las respuestas de los prompts directos no se pierden.
 *
 * La tarjeta le habla a la sesión de Gizmo de ESE módulo. Mientras su worker
 * está `working`/`queued` mostramos un aviso y bloqueamos el compositor para no
 * encolar un turno condenado.
 *
 * No hay iframe ni botón de encendido/apagado: el proyecto queda disponible de
 * forma automática. El iframe se quitó a propósito: las apps de nginx
 * comparten origen y localStorage, por lo que embeberlas pisaba las sesiones.
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import ChatConversation from './ChatConversation.vue';
import CommandInput from './CommandInput.vue';
import ModelPicker from './ModelPicker.vue';

const props = defineProps({
  module: {
    type: Object,
    required: true
  },
  status: {
    type: String,
    default: 'idle'
  },
  logs: {
    type: Array,
    default: () => []
  },
  highlighted: {
    type: Boolean,
    default: false
  },
  // Indica si este proyecto está en modo "foco" (se muestra solo a pantalla).
  focused: {
    type: Boolean,
    default: false
  },
  // Estado de los workers de Gizmo por objetivo (`gizmoModules` del bridge).
  gizmoModules: {
    type: Object,
    default: () => ({})
  },
  // Catálogo de modelos/variantes para el selector de IA de esta consola.
  models: {
    type: Array,
    default: () => []
  },
  // IA configurada en gentle-ai (fallback si este proyecto no eligió modelo).
  defaultModel: {
    type: Object,
    default: () => ({ model: '', variant: '' })
  },
  // Acento visual de esta tarjeta (0/1/2). La grilla lo calcula por POSICIÓN
  // (`index % 3`) para que el borde se repita cada 3 módulos.
  accent: {
    type: Number,
    default: 0
  }
});

const emit = defineEmits(['module-prompt', 'clear-logs', 'focus', 'unfocus', 'answer', 'remove', 'change-model']);

// Tres "identidades" de borde para las tarjetas, tomadas de la paleta. Se
// aplican por posición (`index % 3`): el 1º, 4º, 7º… comparten borde, así el
// borde se repite cada 3 tarjetas. Son solo clases de color ya compiladas, así
// que no agregan ningún costo de rendimiento en runtime.
const ACCENTS = [
  { border: 'border-2 border-steel', icon: 'text-steel' },
  { border: 'border-2 border-navy', icon: 'text-navy' },
  { border: 'border-2 border-mid', icon: 'text-mid' }
];

// Acento resuelto con módulo positivo para tolerar cualquier índice.
const accentTheme = computed(
  () => ACCENTS[((props.accent % ACCENTS.length) + ACCENTS.length) % ACCENTS.length]
);

// Sombra de la tarjeta. La tarjeta SELECCIONADA se marca con un halo suave por
// fuera, no con un anillo que toque el borde: así el borde de identidad se ve
// idéntico en todas las tarjetas (mismo grosor y mismo tratamiento).
const cardShadow = computed(() =>
  props.highlighted
    ? 'shadow-[0_0_10px_2px_rgba(84,131,179,0.40),0_10px_30px_-18px_rgba(2,16,36,0.35)]'
    : 'shadow-[0_1px_2px_rgba(2,16,36,0.05),0_10px_30px_-18px_rgba(2,16,36,0.35)]'
);

// Estado del worker de Gizmo de ESTE módulo y si está ocupado.
const gizmoState = computed(() => props.gizmoModules[props.module.id]?.state);
// Posición 1-based en la cola FIFO compartida (0 = no está esperando cupo).
const queuePosition = computed(
  () => Number(props.gizmoModules[props.module.id]?.queuePosition) || 0
);
const moduleWorking = computed(() => gizmoState.value === 'working');
const moduleQueued = computed(() => gizmoState.value === 'queued');
const moduleBusy = computed(() => moduleWorking.value || moduleQueued.value);

// Pregunta pendiente del worker de este módulo (llega cuando está `awaiting`).
const gizmoQuestion = computed(() => props.gizmoModules[props.module.id]?.question || '');

// Segundos transcurridos desde que el worker pasó a estar ocupado. Se actualiza
// cada segundo y solo corre mientras está ocupado.
const elapsedSeconds = ref(0);
let elapsedTimer = null;
let busySince = null;

/** Arranca (o reinicia) el contador de segundos del aviso de trabajo. */
function startElapsed() {
  if (elapsedTimer) {
    return;
  }
  busySince = Date.now();
  elapsedSeconds.value = 0;
  elapsedTimer = setInterval(() => {
    if (busySince) {
      elapsedSeconds.value = Math.floor((Date.now() - busySince) / 1000);
    }
  }, 1000);
}

/** Detiene el contador y lo vuelve a cero. */
function stopElapsed() {
  if (elapsedTimer) {
    clearInterval(elapsedTimer);
    elapsedTimer = null;
  }
  busySince = null;
  elapsedSeconds.value = 0;
}

// Solo contamos tiempo mientras el worker está `working` (en cola se muestra la
// posición, no el tiempo); al terminar, el intervalo se limpia.
watch(
  moduleWorking,
  (busy) => {
    if (busy) {
      startElapsed();
    } else {
      stopElapsed();
    }
  },
  { immediate: true }
);

onBeforeUnmount(stopElapsed);

// Consumo de tokens del worker (si el bridge lo informó). Se muestran solo
// números; el resto de las palabras sobran.
const usage = computed(() => props.gizmoModules[props.module.id]?.usage || null);

// Modelo y variante actuales del worker de este módulo (los adjunta el bridge a
// `gizmo:module`). Si todavía no hay worker, caemos a la IA configurada en
// gentle-ai, así el selector arranca con esa IA seleccionada.
const currentModel = computed(
  () => props.gizmoModules[props.module.id]?.model || props.defaultModel?.model || ''
);
const currentVariant = computed(
  () => props.gizmoModules[props.module.id]?.variant || props.defaultModel?.variant || ''
);

/**
 * Abre el proyecto del módulo en una pestaña nueva, asumiendo que nginx lo
 * sirve en `http://localhost/<carpeta>/`. La carpeta es el nombre base de
 * `module.path` (con fallback a `module.name`).
 */
function openProject() {
  const raw = String(props.module.path || props.module.name || '').trim();
  const folder = raw.split(/[\\/]/).filter(Boolean).pop() || '';
  // `?_=<timestamp>` es un cache-buster: el navegador trata la URL como distinta
  // y vuelve a pedir el documento HTML al servidor. OJO: por seguridad el
  // navegador NO permite limpiar la caché de otro origen por JS; si el index.html
  // referencia bundles SIN hash, la solución de fondo es que nginx mande
  // `Cache-Control: no-cache` para el HTML.
  window.open(`http://localhost/${folder}/?_=${Date.now()}`, '_blank', 'noopener');
}

// Envía la instrucción escrita (y sus adjuntos) hacia el padre, junto con el
// módulo destino.
function handleSend({ message, attachments }) {
  emit('module-prompt', { project: props.module, message, attachments });
}

// Reenvía la opción elegida como respuesta a la pregunta pendiente del worker.
function handleAnswer(answer) {
  emit('answer', { projectId: props.module.id, answer });
}

// Cambia la IA/variante de este proyecto hacia el padre (que habla con el bridge).
function handleModelChange({ model, variant }) {
  emit('change-model', { targetId: props.module.id, model, variant });
}
</script>

<template>
  <article
    class="flex h-full min-h-[260px] flex-col overflow-hidden rounded-xl bg-white transition hover:shadow-[0_2px_4px_rgba(2,16,36,0.06),0_16px_40px_-20px_rgba(2,16,36,0.4)]"
    :class="[accentTheme.border, cardShadow]"
  >
    <!-- Cabecera: nombre, tipo, consumo de tokens y acciones del proyecto. -->
    <header class="flex shrink-0 items-center justify-between gap-2 border-b border-sky/50 bg-mist/50 px-3 py-2">
      <div class="flex min-w-0 items-center gap-2">
        <i class="fa-solid fa-cube text-sm" :class="accentTheme.icon" aria-hidden="true"></i>
        <div class="flex min-w-0 flex-col">
          <h3 class="truncate text-sm font-semibold text-night" :title="module.path">{{ module.name }}</h3>
          <!-- Selector de IA + variante de esta consola. -->
          <ModelPicker
            :models="models"
            :model="currentModel"
            :variant="currentVariant"
            :disabled="moduleBusy"
            @change="handleModelChange"
          />
        </div>
      </div>
      <div class="flex min-w-0 shrink-0 items-center gap-2">
        <!-- Consumo de tokens: solo números (tokens · % de contexto · costo). -->
        <span
          v-if="usage && usage.tokens > 0"
          class="console-font shrink-0 text-[10px] text-mid"
          title="Consumo del worker"
        >
          {{ usage.tokens.toLocaleString() }} · {{ usage.percent }}% · ${{ (usage.cost || 0).toFixed(2) }}
        </span>
        <!-- Abrir el proyecto servido por nginx en una pestaña nueva. -->
        <button
          type="button"
          class="rounded p-1 text-steel transition hover:bg-ice hover:text-navy"
          title="Abrir el proyecto en una pestaña"
          aria-label="Abrir el proyecto en una pestaña"
          @click="openProject"
        >
          <i class="fa-solid fa-arrow-up-right-from-square text-xs" aria-hidden="true"></i>
        </button>
        <!-- Limpiar la conversación del módulo (solo si hay mensajes). -->
        <button
          v-if="logs.length > 0"
          type="button"
          class="rounded p-1 text-steel transition hover:bg-ice hover:text-navy"
          title="Limpiar la consola"
          aria-label="Limpiar la consola"
          @click="emit('clear-logs', module.id)"
        >
          <i class="fa-solid fa-broom text-xs" aria-hidden="true"></i>
        </button>
        <!-- Entrar o salir del modo "trabajar solo este módulo". -->
        <button
          type="button"
          class="rounded p-1 text-steel transition hover:bg-ice hover:text-navy"
          :title="focused ? 'Volver a la grilla' : 'Trabajar solo este módulo'"
          :aria-label="focused ? 'Volver a la grilla' : 'Trabajar solo este módulo'"
          @click="focused ? emit('unfocus') : emit('focus', module.id)"
        >
          <i class="fa-solid text-xs" :class="focused ? 'fa-compress' : 'fa-expand'" aria-hidden="true"></i>
        </button>
        <!-- Eliminar el módulo del dashboard (suelta su worker y su proceso).
             El rojo se reserva para el peligro y solo aparece al pasar el mouse. -->
        <button
          type="button"
          class="rounded p-1 text-sky transition hover:bg-red-100 hover:text-red-600"
          title="Eliminar este módulo"
          aria-label="Eliminar este módulo"
          @click="emit('remove', module.id)"
        >
          <i class="fa-solid fa-trash-can text-xs" aria-hidden="true"></i>
        </button>
      </div>
    </header>

    <!-- Cuerpo: conversación en vivo del módulo, llenando el alto restante. -->
    <div class="flex min-h-0 flex-1 flex-col overflow-hidden px-2 py-2">
      <!-- Aviso compacto mientras el worker de Gizmo del módulo está ocupado:
           en cola muestra su lugar (FIFO compartido); trabajando, el tiempo. -->
      <div
        v-if="moduleBusy"
        class="mb-1 flex shrink-0 items-center gap-1.5 text-[10px] text-steel"
      >
        <template v-if="moduleQueued">
          <i class="fa-solid fa-hourglass-half" aria-hidden="true"></i>
          En cola{{ queuePosition ? ` #${queuePosition}` : '' }}
        </template>
        <template v-else>
          <i class="fa-solid fa-ellipsis vega-pulse" aria-hidden="true"></i>
          Gizmo está trabajando ({{ elapsedSeconds }}s)…
        </template>
      </div>
      <ChatConversation
        :messages="logs"
        :question="gizmoQuestion"
        :typing="moduleBusy"
        show-debug
        fill
        @answer="handleAnswer"
      />
    </div>

    <!-- Pie: barra de comando con adjuntos, bloqueada mientras el worker trabaja. -->
    <footer class="shrink-0 border-t border-sky/50 px-3 py-2">
      <CommandInput
        allow-attachments
        :disabled="moduleBusy"
        placeholder="Escribí una instrucción para este módulo"
        @send="handleSend"
      />
    </footer>
  </article>
</template>

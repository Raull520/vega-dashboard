<script setup>
/**
 * MainConsole.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: ser el CONTENIDO del panel flotante de chat (lo monta
 * `GizmoAssistant` en su slot). Muestra la conversación/terminal del objetivo
 * elegido y permite escribir o pegar una instrucción (con imágenes adjuntas):
 *  - "Orquestador (gentle-ai)" (valor `__main__`): chatea en este panel.
 *  - "Principal (orquestador + Gizmo)" (valor `__gizmo__`): chatea en este panel
 *    como el orquestador con el contexto de Gizmo inyectado.
 *  - Un módulo: envía la instrucción a la consola de ese módulo.
 *
 * Es una columna flexible: cabecera compacta arriba, área de conversación que
 * crece y compositor fijo al pie. Abrir/cerrar el panel es tarea del botón
 * flotante de Gizmo, no de este componente.
 *
 * Atajos de teclado:
 *  - Enter: envía.
 *  - Shift+Enter: inserta un salto de línea.
 *  - Tab: cambia de objetivo.
 *
 * El compositor ofrece el autocompletado de slash-commands en TODOS los
 * objetivos. Los comandos son orquestación: si se piden desde el chat de Gizmo
 * se ejecutan en el Orquestador (el padre cambia de objetivo para ver la salida).
 */
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import ConsoleDrawer from './ConsoleDrawer.vue';
import ChatConversation from './ChatConversation.vue';
import CommandPalette, { useCommandPalette } from './CommandPalette.vue';
import ModelPicker from './ModelPicker.vue';
import { extractNumberedOptions } from '../utils/messageFormat.js';

// Objetivo virtual del orquestador gentle-ai (debe coincidir con el bridge).
const MAIN_TARGET = '__main__';
// Objetivo virtual del chat principal: orquestador + contexto de Gizmo (debe
// coincidir con el bridge).
const GIZMO_TARGET = '__gizmo__';
// Límites de adjuntos (espejo de los límites que aplica el bridge).
const MAX_ATTACHMENTS = 3;
const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;
// Altura base del compositor (36px) y tope de crecimiento del textarea
// (112px ≈ 5 líneas a `leading-5`, más el padding vertical): crece con el texto
// y recién ahí scrollea.
const COMPOSER_HEIGHT = '36px';
const TEXTAREA_MAX_HEIGHT = 112;

const props = defineProps({
  projects: {
    type: Array,
    default: () => []
  },
  workspaceRoot: {
    type: String,
    default: ''
  },
  logs: {
    type: Object,
    default: () => ({})
  },
  statuses: {
    type: Object,
    default: () => ({})
  },
  connected: {
    type: Boolean,
    default: false
  },
  // Objetivo seleccionado (id de proyecto o un objetivo virtual). Controlado
  // por el padre vía `update:target`.
  target: {
    type: String,
    default: '__main__'
  },
  // Workers de Gizmo en curso (franja compacta del chat de Gizmo).
  workItems: {
    type: Array,
    default: () => []
  },
  // Estado de los workers de Gizmo por objetivo (`gizmoModules` del bridge).
  // Se usa para saber si el chat de Gizmo está ocupado.
  gizmoModules: {
    type: Object,
    default: () => ({})
  },
  // Función que lista las sesiones de opencode de un directorio (selector de
  // "sesiones anteriores").
  fetchSessions: {
    type: Function,
    default: null
  },
  // Función que borra una sesión de opencode.
  deleteSession: {
    type: Function,
    default: null
  },
  // Catálogo de modelos/variantes para el selector de IA del chat de Gizmo.
  models: {
    type: Array,
    default: () => []
  },
  // IA configurada en gentle-ai (fallback si el chat no eligió modelo).
  defaultModel: {
    type: Object,
    default: () => ({ model: '', variant: '' })
  }
});

const emit = defineEmits([
  'send',
  'clear-logs',
  'update:target',
  'answer',
  'stop',
  'new-conversation',
  'select-session',
  'change-model'
]);

// Texto del campo multilínea.
const text = ref('');
// Objetivo seleccionado (id de proyecto o un objetivo virtual). Es un
// computed con setter para que el padre sea el dueño del estado.
const target = computed({
  get: () => props.target,
  set: (value) => emit('update:target', value)
});
// Adjuntos ya leídos a base64 y listos para enviar.
const attachments = ref([]);
// Mensaje corto de estado ("→ Enviado a ...").
const notice = ref('');
// Referencias al input de archivos y al textarea.
const fileInput = ref(null);
const textarea = ref(null);
// Contador para ids locales de adjuntos.
let attachmentSeq = 0;

// Lista de objetivos: primero los virtuales (orquestador y Gizmo), luego cada
// proyecto escaneado.
const targetOptions = computed(() => [
  { value: MAIN_TARGET, label: 'Orquestador (gentle-ai)', path: props.workspaceRoot },
  { value: GIZMO_TARGET, label: 'Principal (orquestador + Gizmo)', path: props.workspaceRoot },
  ...props.projects.map((project) => ({
    value: project.id,
    label: project.name,
    path: project.path
  }))
]);

// Objetivo actual (si el elegido ya no existe, cae al orquestador).
const currentTarget = computed(
  () => targetOptions.value.find((option) => option.value === target.value) || targetOptions.value[0]
);

const isMainTarget = computed(() => target.value === MAIN_TARGET);
const isGizmoTarget = computed(() => target.value === GIZMO_TARGET);

// Autocompletado de slash-commands (compartido con las consolas de módulos).
// Habilitado en TODOS los objetivos: los comandos son orquestación.
const {
  open: paletteOpen,
  items: paletteItems,
  activeIndex: paletteActiveIndex,
  load: loadPaletteCommands,
  update: updatePalette,
  close: closePalette,
  insert: insertCommand,
  handleKeydown: handlePaletteKeydown
} = useCommandPalette(text, { enabled: () => true });

onMounted(loadPaletteCommands);

// Al cambiar de objetivo, cerramos cualquier paleta que haya quedado abierta.
watch(target, closePalette);

// --- Sesiones del chat de Gizmo: nueva conversación y volver a una anterior ---
// Sesiones de opencode del directorio actual, cargadas on-demand.
const sessions = ref([]);
const sessionsOpen = ref(false);
const sessionsLoading = ref(false);
const sessionsError = ref('');

/** Formatea la fecha de actualización de una sesión como DD/MM HH:MM. */
function formatSessionDate(ts) {
  if (!ts) {
    return '';
  }
  return new Date(ts).toLocaleString([], {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
}

/** Abre/cierra el selector y, al abrir, lista las sesiones del directorio. */
async function toggleSessions() {
  sessionsOpen.value = !sessionsOpen.value;
  if (!sessionsOpen.value || !props.fetchSessions) {
    return;
  }
  sessionsLoading.value = true;
  sessionsError.value = '';
  try {
    const res = await props.fetchSessions(props.workspaceRoot);
    sessions.value = res?.ok && Array.isArray(res.sessions) ? res.sessions : [];
    if (!res?.ok) {
      sessionsError.value = res?.error || 'No se pudieron listar las sesiones.';
    }
  } catch (err) {
    sessions.value = [];
    sessionsError.value = err?.message || 'No se pudieron listar las sesiones.';
  } finally {
    sessionsLoading.value = false;
  }
}

/** Retoma la sesión elegida (el padre setea la sesión y limpia la vista). */
function pickSession(sessionId) {
  sessionsOpen.value = false;
  emit('select-session', { targetId: GIZMO_TARGET, sessionId });
}

/** Pide una conversación nueva (el padre resetea la sesión y limpia la vista). */
function newConversation() {
  sessionsOpen.value = false;
  emit('new-conversation', GIZMO_TARGET);
}

/** Borra una sesión vieja (con confirmación) y la saca de la lista. */
async function removeSession(session) {
  if (!props.deleteSession) {
    return;
  }
  const confirmed = window.confirm(`¿Borrar la sesión "${session.title}"? Esta acción no se puede deshacer.`);
  if (!confirmed) {
    return;
  }
  sessionsError.value = '';
  const res = await props.deleteSession(props.workspaceRoot, session.id);
  if (res?.ok) {
    sessions.value = sessions.value.filter((item) => item.id !== session.id);
  } else {
    sessionsError.value = res?.error || 'No se pudo borrar la sesión.';
  }
}

// Estado del worker de chat de Gizmo y si está ocupado (un turno puede tardar).
const gizmoState = computed(() => props.gizmoModules?.[GIZMO_TARGET]?.state);
const gizmoBusy = computed(() => gizmoState.value === 'working' || gizmoState.value === 'queued');

// Modelo y variante actuales del chat de Gizmo (para el selector de IA). Si no
// hay worker, caemos a la IA configurada en gentle-ai.
const gizmoModel = computed(
  () => props.gizmoModules?.[GIZMO_TARGET]?.model || props.defaultModel?.model || ''
);
const gizmoVariant = computed(
  () => props.gizmoModules?.[GIZMO_TARGET]?.variant || props.defaultModel?.variant || ''
);

/** Cambia la IA/variante del chat de Gizmo hacia el padre (que habla al bridge). */
function handleModelChange({ model, variant }) {
  emit('change-model', { targetId: GIZMO_TARGET, model, variant });
}

// Pregunta pendiente del chat de Gizmo (si quedó esperando una decisión).
const gizmoQuestion = computed(() => props.gizmoModules?.[GIZMO_TARGET]?.question || '');

// Segundos transcurridos desde que el chat de Gizmo empezó a escribir. Se
// actualiza cada segundo y solo corre mientras está ocupado.
const writingSeconds = ref(0);
let writingTimer = null;
let writingSince = null;

/** Arranca (o reinicia) el contador de segundos del aviso "escribiendo". */
function startWritingTimer() {
  if (writingTimer) {
    return;
  }
  writingSince = Date.now();
  writingSeconds.value = 0;
  writingTimer = setInterval(() => {
    if (writingSince) {
      writingSeconds.value = Math.floor((Date.now() - writingSince) / 1000);
    }
  }, 1000);
}

/** Detiene el contador y lo vuelve a cero. */
function stopWritingTimer() {
  if (writingTimer) {
    clearInterval(writingTimer);
    writingTimer = null;
  }
  writingSince = null;
  writingSeconds.value = 0;
}

watch(
  gizmoBusy,
  (busy) => {
    if (busy) {
      startWritingTimer();
    } else {
      stopWritingTimer();
    }
  },
  { immediate: true }
);

onBeforeUnmount(stopWritingTimer);

// Logs y estado del objetivo ACTUALMENTE seleccionado. Así el panel muestra la
// conversación/terminal del objetivo elegido, no siempre la del orquestador.
const currentLogs = computed(() => props.logs[target.value] || []);
const currentStatus = computed(() => props.statuses[target.value] || 'idle');

// Si la lista de proyectos cambia y el objetivo elegido desapareció, volvemos
// al orquestador.
watch(
  () => props.projects,
  () => {
    if (!targetOptions.value.some((option) => option.value === target.value)) {
      target.value = MAIN_TARGET;
    }
  }
);

// Etiqueta legible del estado del objetivo actual. Con el objetivo Gizmo el
// estado sale del worker de chat (`gizmoModules['__gizmo__'].state`), no de
// `statuses['__gizmo__']`.
const GIZMO_STATE_LABELS = {
  queued: 'en cola',
  working: 'trabajando',
  awaiting: 'esperando',
  done: 'listo',
  error: 'error'
};

const currentStatusLabel = computed(() => {
  if (isGizmoTarget.value) {
    return GIZMO_STATE_LABELS[gizmoState.value] || 'inactivo';
  }
  const MAP = {
    active: 'activo',
    'gentle-running': 'trabajando',
    error: 'error',
    stopped: 'detenido',
    idle: 'inactivo'
  };
  return MAP[currentStatus.value] || currentStatus.value;
});

/** ¿El objetivo actual está trabajando ahora? (para resaltar el estado). */
const currentBusy = computed(() =>
  isGizmoTarget.value
    ? gizmoBusy.value
    : currentStatus.value === 'gentle-running' || currentStatus.value === 'active'
);

/** Cambia al siguiente objetivo (usado por Tab). */
function cycleTarget() {
  const options = targetOptions.value;
  if (options.length === 0) {
    return;
  }
  const index = options.findIndex((option) => option.value === target.value);
  target.value = options[(index + 1) % options.length].value;
}

/** Lee un archivo y lo agrega como adjunto (base64 sin el prefijo data-URL). */
function addFile(file) {
  if (!file || attachments.value.length >= MAX_ATTACHMENTS) {
    return;
  }
  if (file.size > MAX_ATTACHMENT_BYTES) {
    notice.value = `El archivo ${file.name || 'sin nombre'} supera los 8 MB.`;
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    const result = String(reader.result || '');
    // El resultado es una data-URL; nos quedamos solo con la parte base64.
    const comma = result.indexOf(',');
    const dataBase64 = comma >= 0 ? result.slice(comma + 1) : result;
    const isImage = (file.type || '').startsWith('image/');
    attachments.value.push({
      id: ++attachmentSeq,
      name: file.name || `adjunto-${attachmentSeq}`,
      mime: file.type || 'application/octet-stream',
      dataBase64,
      // Vista previa solo para imágenes (no aplica a otros tipos).
      previewUrl: isImage ? URL.createObjectURL(file) : ''
    });
  };
  reader.readAsDataURL(file);
}

/** Agrega varios archivos respetando el máximo permitido. */
function addFiles(fileList) {
  const files = Array.from(fileList || []);
  for (const file of files) {
    if (attachments.value.length >= MAX_ATTACHMENTS) {
      break;
    }
    addFile(file);
  }
}

/** Quita un adjunto y libera su URL de vista previa. */
function removeAttachment(id) {
  const index = attachments.value.findIndex((attachment) => attachment.id === id);
  if (index < 0) {
    return;
  }
  const [removed] = attachments.value.splice(index, 1);
  if (removed.previewUrl) {
    URL.revokeObjectURL(removed.previewUrl);
  }
}

/** Vacía la lista de adjuntos liberando las URLs de vista previa. */
function clearAttachments() {
  for (const attachment of attachments.value) {
    if (attachment.previewUrl) {
      URL.revokeObjectURL(attachment.previewUrl);
    }
  }
  attachments.value = [];
}

/** Abre el selector de archivos. */
function openFilePicker() {
  fileInput.value?.click();
}

function handleFileChange(event) {
  addFiles(event.target.files);
  // Permite volver a elegir el mismo archivo más adelante.
  event.target.value = '';
}

/**
 * Maneja el pegado. Si el portapapeles trae imágenes, las convierte en adjuntos
 * y evita que se pegue basura binaria en el textarea. Si trae texto, no hace
 * nada especial: el navegador lo pega normalmente.
 */
function handlePaste(event) {
  const items = Array.from(event.clipboardData?.items || []);
  const imageFiles = items
    .filter((item) => item.kind === 'file' && (item.type || '').startsWith('image/'))
    .map((item) => item.getAsFile())
    .filter(Boolean);
  if (imageFiles.length > 0) {
    event.preventDefault();
    addFiles(imageFiles);
  }
}

/** Enter envía; Shift+Enter salta de línea; Tab cambia de objetivo. */
function handleKeydown(event) {
  // La paleta tiene prioridad: consume flechas, Enter/Tab y Esc si está abierta.
  if (handlePaletteKeydown(event)) {
    return;
  }
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    submit();
    return;
  }
  if (event.key === 'Tab') {
    event.preventDefault();
    cycleTarget();
  }
}

/** Refresca la paleta de comandos con el texto actual y ajusta el alto. */
function handleComposerInput(event) {
  autoGrow();
  updatePalette(event.target.value);
}

/**
 * Ajusta el alto del textarea a su contenido, hasta un tope. Así arranca a la
 * altura base de la fila y crece de forma prolija (~5 líneas) antes de scrollear.
 */
function autoGrow() {
  const element = textarea.value;
  if (!element) {
    return;
  }
  element.style.height = 'auto';
  element.style.height = `${Math.min(element.scrollHeight, TEXTAREA_MAX_HEIGHT)}px`;
}

/** Envía la instrucción compuesta al objetivo actual. */
function submit() {
  const message = text.value.trim();
  if (!message && attachments.value.length === 0) {
    return;
  }
  if (!props.connected) {
    notice.value = 'El bridge no está conectado.';
    return;
  }
  // Mientras el chat de Gizmo está ocupado no disparamos un turno condenado:
  // avisamos y esperamos a que termine.
  if (isGizmoTarget.value && gizmoBusy.value) {
    notice.value = 'Gizmo está trabajando…';
    return;
  }

  const option = currentTarget.value;
  // Los objetivos virtuales (`__main__` y `__gizmo__`) corren en la raíz del
  // workspace; un módulo, en su propia ruta.
  const cwd = isMainTarget.value || isGizmoTarget.value ? props.workspaceRoot : option?.path || '';
  // El bridge exige un mensaje no vacío: si solo hay imágenes, usamos un texto
  // por defecto para acompañarlas.
  const finalMessage = message || (attachments.value.length > 0 ? 'Analizá la imagen adjunta.' : '');

  emit('send', {
    projectId: target.value,
    cwd,
    message: finalMessage,
    attachments: attachments.value.map((attachment) => ({
      name: attachment.name,
      mime: attachment.mime,
      dataBase64: attachment.dataBase64
    }))
  });

  notice.value = isMainTarget.value
    ? '→ Enviado al orquestador (gentle-ai)'
    : isGizmoTarget.value
      ? '→ Enviado al chat principal (orquestador + Gizmo)'
      : `→ Enviado a ${option?.label || target.value}`;

  text.value = '';
  clearAttachments();
  closePalette();
  // Vuelve el textarea a su altura base tras vaciarlo.
  nextTick(() => {
    if (textarea.value) {
      textarea.value.style.height = COMPOSER_HEIGHT;
    }
  });
}

// ---------------------------------------------------------------------------
// Franja compacta de workers de Gizmo (solo visible con el objetivo Gizmo).
// Reutiliza las etiquetas y colores de estado del antiguo GizmoWork.vue.
// ---------------------------------------------------------------------------

// Texto de cada estado del worker, en español.
const STATE_LABELS = {
  queued: 'En cola',
  working: 'Trabajando',
  awaiting: 'Esperando tu decisión',
  done: 'Listo',
  error: 'Error'
};

// Clases de color por estado. El rojo se reserva SOLO para el error.
const STATE_CLASSES = {
  queued: 'bg-ice/70 text-navy',
  working: 'bg-ice text-navy',
  awaiting: 'bg-steel/20 text-navy',
  done: 'bg-mist text-mid border border-sky/60',
  error: 'bg-red-100 text-red-700'
};

// Respuestas escritas para cada worker que espera una decisión.
const answers = reactive({});
// Workers "terminados" que el usuario ya pasó de largo (se ocultan localmente).
const dismissedWorkIds = ref(new Set());

// Filas visibles: ocultamos los "Listo" que el usuario ya pasó a otro.
const visibleWorkItems = computed(() =>
  props.workItems.filter(
    (item) => !(item.state === 'done' && dismissedWorkIds.value.has(item.projectId))
  )
);

// Si un worker termina, guardamos su id como descartable; si vuelve a estar
// activo, dejamos de ocultarlo (por si se reinició para el mismo módulo).
watch(
  () => props.workItems.map((item) => `${item.projectId}:${item.state}`).join('|'),
  () => {
    const doneIds = new Set(
      props.workItems.filter((item) => item.state === 'done').map((item) => item.projectId)
    );
    const next = new Set([...dismissedWorkIds.value].filter((id) => doneIds.has(id)));
    if (next.size !== dismissedWorkIds.value.size) {
      dismissedWorkIds.value = next;
    }
  }
);

/** Envía la respuesta escrita para un worker que espera una decisión. */
function submitWorkAnswer(projectId) {
  const value = (answers[projectId] || '').trim();
  if (!value) {
    return;
  }
  emit('answer', { projectId, answer: value });
  answers[projectId] = '';
}

/** Opciones de botón para la pregunta de un worker (si trae lista numerada). */
function workItemOptions(item) {
  return extractNumberedOptions(item?.question || '');
}

/** Responde con una opción elegida (botón) a un worker que espera decisión. */
function answerWorkItem(projectId, option) {
  emit('answer', { projectId, answer: option });
  answers[projectId] = '';
}

/** Reenvía al padre la opción elegida en el chat actual (objetivo Gizmo). */
function handleConversationAnswer(option) {
  emit('answer', { projectId: GIZMO_TARGET, answer: option });
}

/** "Pasar a otro": oculta la fila y avisa al bridge para que libere el worker. */
function passToAnother(projectId) {
  emit('stop', projectId);
  dismissedWorkIds.value = new Set([...dismissedWorkIds.value, projectId]);
}
</script>

<template>
  <!-- Contenido del panel flotante: cabecera compacta, área flexible y
       compositor fijo al pie. -->
  <div class="flex h-full flex-col overflow-hidden">
    <!-- Cabecera compacta: objetivo, estado y ruta del workspace. -->
    <div class="shrink-0 border-b border-sky/50 px-3 py-2 sm:px-4">
      <div class="flex flex-wrap items-center gap-2">
        <!-- Elección de objetivo, ARRIBA y bien visible. -->
        <div class="flex items-center gap-1.5 rounded-lg border border-steel/70 bg-ice/60 px-2 py-1">
          <i
            class="fa-solid text-xs text-steel"
            :class="isMainTarget || isGizmoTarget ? 'fa-robot' : 'fa-cube'"
            aria-hidden="true"
          ></i>
          <select
            v-model="target"
            aria-label="Objetivo del mensaje"
            title="Cambiá de objetivo con Tab"
            class="bg-transparent text-xs font-semibold text-night focus:outline-none"
          >
            <option class="bg-white" v-for="option in targetOptions" :key="option.value" :value="option.value">
              {{ option.label }}
            </option>
          </select>
        </div>
        <span
          class="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] normal-case"
          :class="currentBusy ? 'bg-navy text-white vega-pulse' : 'bg-ice/70 text-mid'"
        >
          {{ currentStatusLabel }}
        </span>
        <span class="console-font truncate text-[10px] text-sky" :title="workspaceRoot">
          {{ workspaceRoot }}
        </span>
        <!-- Selector de IA + variante del chat de Gizmo. -->
        <ModelPicker
          v-if="isGizmoTarget"
          :models="models"
          :model="gizmoModel"
          :variant="gizmoVariant"
          :disabled="gizmoBusy"
          @change="handleModelChange"
        />
        <!-- Controles de sesión del chat de Gizmo. -->
        <template v-if="isGizmoTarget">
          <button
            type="button"
            class="flex items-center gap-1 rounded border border-steel/70 bg-white px-2 py-0.5 text-[10px] font-semibold text-navy transition hover:bg-ice disabled:opacity-40"
            title="Empezar una conversación nueva (sesión limpia)"
            aria-label="Nueva conversación"
            :disabled="!connected || gizmoBusy"
            @click="newConversation"
          >
            <i class="fa-solid fa-plus" aria-hidden="true"></i>
            Nueva
          </button>
          <button
            type="button"
            class="flex items-center gap-1 rounded border border-steel/70 bg-white px-2 py-0.5 text-[10px] font-semibold text-navy transition hover:bg-ice disabled:opacity-40"
            :class="sessionsOpen ? 'ring-1 ring-steel' : ''"
            title="Volver a una sesión anterior de este directorio"
            aria-label="Sesiones anteriores"
            :disabled="!connected || gizmoBusy || !fetchSessions"
            @click="toggleSessions"
          >
            <i class="fa-solid fa-clock-rotate-left" aria-hidden="true"></i>
            Sesiones
          </button>
        </template>
      </div>

      <!-- Selector de sesiones anteriores del directorio actual. -->
      <div
        v-if="isGizmoTarget && sessionsOpen"
        class="mt-2 rounded-lg border border-sky/60 bg-white p-1.5 shadow-sm"
      >
        <p v-if="sessionsLoading" class="flex items-center gap-1.5 px-1 py-0.5 text-[11px] text-sky">
          <i class="fa-solid fa-spinner vega-pulse" aria-hidden="true"></i>
          Buscando sesiones…
        </p>
        <p v-else-if="sessionsError" class="px-1 py-0.5 text-[11px] text-red-700">{{ sessionsError }}</p>
        <p v-else-if="sessions.length === 0" class="px-1 py-0.5 text-[11px] text-sky">
          No hay sesiones anteriores en este directorio.
        </p>
        <ul v-else class="max-h-48 space-y-0.5 overflow-y-auto">
          <li v-for="session in sessions" :key="session.id" class="flex items-stretch gap-1">
            <button
              type="button"
              class="min-w-0 flex-1 rounded px-1.5 py-1 text-left transition hover:bg-ice"
              :title="session.id"
              @click="pickSession(session.id)"
            >
              <span class="block truncate text-[11px] font-medium text-night">{{ session.title }}</span>
              <span class="console-font block truncate text-[10px] text-sky">
                {{ formatSessionDate(session.updated) }} · {{ session.id }}
              </span>
            </button>
            <button
              type="button"
              class="shrink-0 rounded px-1.5 text-steel transition hover:bg-red-100 hover:text-red-700 disabled:opacity-40"
              title="Borrar esta sesión"
              aria-label="Borrar esta sesión"
              :disabled="!deleteSession"
              @click="removeSession(session)"
            >
              <i class="fa-solid fa-trash-can text-[11px]" aria-hidden="true"></i>
            </button>
          </li>
        </ul>
      </div>
    </div>

    <!-- Área flexible: conversación (Gizmo) o terminal (otros objetivos). -->
    <div class="min-h-0 flex-1 overflow-hidden px-3 pt-2 sm:px-4">
      <!-- Gizmo: conversación estilo WhatsApp + franja compacta de workers. -->
      <div v-if="isGizmoTarget" class="flex h-full min-h-0 flex-col">
        <div
          v-if="visibleWorkItems.length > 0"
          class="mb-2 max-h-40 shrink-0 space-y-1.5 overflow-y-auto rounded-lg border border-sky/60 bg-mist p-2"
        >
          <article
            v-for="item in visibleWorkItems"
            :key="item.projectId"
            class="rounded-md border border-sky/50 bg-white p-2"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="min-w-0 truncate text-[11px] font-semibold text-night" :title="item.name">
                {{ item.name }}
              </span>
              <span
                class="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold"
                :class="STATE_CLASSES[item.state] || 'bg-ice/70 text-navy'"
              >
                {{ STATE_LABELS[item.state] || item.state }}
              </span>
            </div>

            <!-- Esperando una decisión: pregunta + respuesta inline. -->
            <template v-if="item.state === 'awaiting'">
              <p v-if="item.question" class="mt-1 whitespace-pre-line text-[11px] text-mid">
                {{ item.question }}
              </p>
              <!-- Opciones numeradas: un click responde la pregunta. -->
              <div v-if="workItemOptions(item).length >= 2" class="mt-1.5 flex flex-wrap gap-1.5">
                <button
                  v-for="(option, optionIndex) in workItemOptions(item)"
                  :key="optionIndex"
                  type="button"
                  class="rounded-full border border-steel/70 bg-white px-2.5 py-1 text-left text-[11px] text-navy transition hover:border-steel hover:bg-ice"
                  :title="option"
                  @click="answerWorkItem(item.projectId, option)"
                >
                  <span class="console-font mr-1 text-steel">{{ optionIndex + 1 }}.</span>{{ option }}
                </button>
              </div>
              <div class="mt-1.5 flex items-center gap-1.5">
                <input
                  v-model="answers[item.projectId]"
                  type="text"
                  class="min-w-0 flex-1 rounded-md border border-sky/70 bg-ice/50 px-2 py-1 text-xs text-night placeholder:text-sky focus:border-steel focus:outline-none focus:ring-1 focus:ring-steel/50"
                  placeholder="Escribí tu decisión..."
                  aria-label="Respuesta para Gizmo"
                  @keyup.enter="submitWorkAnswer(item.projectId)"
                />
                <button
                  type="button"
                  class="shrink-0 rounded-md border border-navy bg-navy px-2.5 py-1 text-xs font-semibold text-white transition hover:border-mid hover:bg-mid disabled:opacity-40"
                  :disabled="!(answers[item.projectId] || '').trim()"
                  @click="submitWorkAnswer(item.projectId)"
                >
                  Responder
                </button>
              </div>
            </template>

            <!-- Terminó: resumen + opción de pasar a otro. -->
            <template v-else-if="item.state === 'done'">
              <p v-if="item.summary" class="mt-1 whitespace-pre-line text-[11px] text-mid">
                {{ item.summary }}
              </p>
              <div class="mt-1.5 flex items-center justify-between gap-2">
                <span class="text-[10px] text-steel">
                  <strong class="font-semibold text-night">{{ item.name }}</strong> terminó.
                </span>
                <button
                  type="button"
                  class="shrink-0 rounded-md border border-steel bg-white px-2.5 py-1 text-xs font-semibold text-navy transition hover:bg-ice"
                  @click="passToAnother(item.projectId)"
                >
                  Pasar a otro
                </button>
              </div>
            </template>

            <!-- Error: se muestra en rojo. -->
            <template v-else-if="item.state === 'error'">
              <p class="mt-1 flex items-start gap-1.5 text-[11px] text-red-700">
                <i class="fa-solid fa-triangle-exclamation mt-0.5" aria-hidden="true"></i>
                <span>{{ item.error || 'Ocurrió un error en este módulo.' }}</span>
              </p>
            </template>
          </article>
        </div>

        <div class="min-h-0 flex-1">
          <ChatConversation
            :messages="currentLogs"
            :question="gizmoQuestion"
            fill
            @answer="handleConversationAnswer"
          />
        </div>

        <!-- Aviso mientras Gizmo genera su respuesta, con escape para cortar. -->
        <div v-if="gizmoBusy" class="mt-1 flex shrink-0 items-center gap-2 text-[10px] text-steel">
          <span class="flex items-center gap-1.5">
            <i class="fa-solid fa-ellipsis vega-pulse" aria-hidden="true"></i>
            Gizmo está escribiendo ({{ writingSeconds }}s)…
          </span>
          <button
            type="button"
            class="rounded border border-steel/60 bg-white px-2 py-0.5 font-semibold text-navy transition hover:bg-ice"
            title="Detener el turno de Gizmo"
            aria-label="Detener el turno de Gizmo"
            @click="emit('stop', '__gizmo__')"
          >
            Detener
          </button>
        </div>
      </div>

      <!-- Cualquier otro objetivo: terminal oscura de siempre. -->
      <div v-else class="h-full min-h-0 pb-2">
        <ConsoleDrawer :logs="currentLogs" fill @clear="emit('clear-logs', target)" />
      </div>
    </div>

    <!-- Compositor fijo al pie. -->
    <div class="flex shrink-0 flex-col gap-2 border-t border-sky/50 px-3 py-2 sm:px-4">
      <!-- Vista previa de adjuntos: miniatura para imágenes, nombre para el resto. -->
      <div v-if="attachments.length > 0" class="flex flex-wrap gap-2">
        <div
          v-for="attachment in attachments"
          :key="attachment.id"
          class="flex items-center gap-2 rounded border border-sky/70 bg-ice/60 px-2 py-1"
        >
          <img
            v-if="attachment.previewUrl"
            :src="attachment.previewUrl"
            :alt="attachment.name"
            class="h-9 w-9 rounded object-cover"
          />
          <i v-else class="fa-solid fa-image text-steel" aria-hidden="true"></i>
          <span class="console-font max-w-[140px] truncate text-[10px] text-navy" :title="attachment.name">
            {{ attachment.name }}
          </span>
          <button
            type="button"
            class="rounded px-1 text-[10px] text-sky transition hover:text-red-600"
            title="Quitar adjunto"
            aria-label="Quitar adjunto"
            @click="removeAttachment(attachment.id)"
          >
            <i class="fa-solid fa-xmark" aria-hidden="true"></i>
          </button>
        </div>
      </div>

      <div class="relative flex items-end gap-2">
        <!-- Paleta de slash-commands (oculta en el objetivo Gizmo). -->
        <CommandPalette
          v-if="paletteOpen"
          :items="paletteItems"
          :active-index="paletteActiveIndex"
          @select="insertCommand"
          @hover="paletteActiveIndex = $event"
        />
        <!-- Campo multilínea: misma altura base (h-9) que los botones. -->
        <textarea
          ref="textarea"
          v-model="text"
          rows="1"
          placeholder="Escribí una instrucción... (Enter envía, Shift+Enter salta de línea)"
          aria-label="Instrucción para OpenCode"
          class="console-font h-9 max-h-28 min-w-0 flex-1 resize-none overflow-y-auto rounded border border-sky/70 bg-white px-2 py-1.5 text-xs leading-5 text-night placeholder:text-sky focus:border-steel focus:outline-none focus:ring-1 focus:ring-steel/50"
          @keydown="handleKeydown"
          @input="handleComposerInput"
          @paste="handlePaste"
        ></textarea>

        <!-- Input de archivos oculto + botón de adjuntar. -->
        <input
          ref="fileInput"
          type="file"
          accept="image/*"
          multiple
          class="hidden"
          @change="handleFileChange"
        />
        <button
          type="button"
          class="flex h-9 w-9 shrink-0 items-center justify-center rounded border border-steel/70 bg-white text-steel transition hover:bg-ice hover:text-navy"
          title="Adjuntar imagen"
          aria-label="Adjuntar imagen"
          @click="openFilePicker"
        >
          <i class="fa-solid fa-paperclip text-xs" aria-hidden="true"></i>
        </button>

        <button
          type="button"
          class="flex h-9 shrink-0 items-center gap-2 rounded border border-navy bg-navy px-2.5 text-xs font-semibold text-white transition hover:border-mid hover:bg-mid disabled:opacity-40"
          :disabled="!connected || (isGizmoTarget && gizmoBusy)"
          title="Enviar la instrucción"
          aria-label="Enviar la instrucción"
          @click="submit"
        >
          <i class="fa-solid fa-paper-plane text-[10px]" aria-hidden="true"></i>
          <span class="hidden sm:inline">Enviar</span>
        </button>
      </div>

      <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-steel">
        <span class="flex items-center gap-1">
          <i class="fa-solid fa-robot" aria-hidden="true"></i>
          {{ currentTarget?.label }}
        </span>
        <span>{{ attachments.length }}/{{ MAX_ATTACHMENTS }} adjuntos</span>
        <span>Tab: cambiar objetivo</span>
        <span v-if="notice" class="console-font text-mid">{{ notice }}</span>
      </div>
    </div>
  </div>
</template>

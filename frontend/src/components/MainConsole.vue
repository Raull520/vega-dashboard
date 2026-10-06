<script setup>
/**
 * MainConsole.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: consola principal a nivel de workspace, anclada al PIE de
 * la ventana y plegable. Permite escribir o pegar una instrucción (con imágenes
 * adjuntas) y enviarla al objetivo elegido:
 *  - "Orquestador (gentle-ai)" (valor `__main__`): chatea en este panel.
 *  - Un proyecto: envía la instrucción a la consola de esa tarjeta.
 *
 * Plegada muestra solo una barra de composición compacta; desplegada revela el
 * panel de conversación/terminal del orquestador por encima de la barra. Esto
 * libera alto para la grilla de proyectos.
 *
 * Atajos de teclado:
 *  - Enter: envía.
 *  - Shift+Enter: inserta un salto de línea.
 *  - Tab: cambia de objetivo.
 */
import { computed, ref, watch } from 'vue';
import ConsoleDrawer from './ConsoleDrawer.vue';

// Objetivo virtual del orquestador gentle-ai (debe coincidir con el bridge).
const MAIN_TARGET = '__main__';
// Límites de adjuntos (espejo de los límites que aplica el bridge).
const MAX_ATTACHMENTS = 3;
const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;

const props = defineProps({
  projects: {
    type: Array,
    default: () => []
  },
  workspaceRoot: {
    type: String,
    default: ''
  },
  mainLogs: {
    type: Array,
    default: () => []
  },
  mainStatus: {
    type: String,
    default: 'idle'
  },
  connected: {
    type: Boolean,
    default: false
  }
});

const emit = defineEmits(['send', 'clear-logs']);

// Texto del campo multilínea.
const text = ref('');
// Objetivo seleccionado (id de proyecto o `__main__`).
const target = ref(MAIN_TARGET);
// Adjuntos ya leídos a base64 y listos para enviar.
const attachments = ref([]);
// Mensaje corto de estado ("→ Enviado a ...").
const notice = ref('');
// Panel del orquestador plegado/desplegado (arranca desplegado).
const collapsed = ref(false);
// Referencias al input de archivos y al textarea.
const fileInput = ref(null);
const textarea = ref(null);
// Contador para ids locales de adjuntos.
let attachmentSeq = 0;

// Lista de objetivos: primero el orquestador, luego cada proyecto escaneado.
const targetOptions = computed(() => [
  { value: MAIN_TARGET, label: 'Orquestador (gentle-ai)', path: props.workspaceRoot },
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

// Etiqueta legible del estado del orquestador.
const mainStatusLabel = computed(() => {
  const MAP = {
    active: 'activo',
    'gentle-running': 'trabajando',
    error: 'error',
    stopped: 'detenido',
    idle: 'inactivo'
  };
  return MAP[props.mainStatus] || props.mainStatus;
});

/** ¿El orquestador está trabajando ahora? (para resaltar el estado). */
const mainBusy = computed(() => props.mainStatus === 'gentle-running' || props.mainStatus === 'active');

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

  const option = currentTarget.value;
  const cwd = isMainTarget.value ? props.workspaceRoot : option?.path || '';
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
    : `→ Enviado a ${option?.label || target.value}`;

  text.value = '';
  clearAttachments();
}
</script>

<template>
  <section class="shrink-0 border-t border-sky/60 bg-white/95 shadow-[0_-4px_14px_rgba(2,16,36,0.07)] backdrop-blur-md">
    <!-- Panel del orquestador (conversación/terminal). Se oculta al plegar. -->
    <div v-show="!collapsed" class="border-b border-sky/50 px-3 pt-2 sm:px-4">
      <div class="mb-1.5 flex flex-wrap items-center gap-2">
        <i class="fa-solid fa-robot text-sm text-steel" aria-hidden="true"></i>
        <span class="text-[11px] font-semibold uppercase tracking-wide text-mid">Orquestador (gentle-ai)</span>
        <span
          class="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] normal-case"
          :class="mainBusy ? 'bg-navy text-white vega-pulse' : 'bg-ice/70 text-mid'"
        >
          {{ mainStatusLabel }}
        </span>
        <span class="console-font truncate text-[10px] text-sky" :title="workspaceRoot">
          {{ workspaceRoot }}
        </span>
      </div>
      <div class="pb-2">
        <ConsoleDrawer :logs="mainLogs" @clear="emit('clear-logs', '__main__')" />
      </div>
    </div>

    <!-- Barra de composición compacta. -->
    <div class="flex flex-col gap-2 px-3 py-2 sm:px-4">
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

      <div class="flex items-end gap-2">
        <!-- Selector de objetivo. -->
        <div class="flex items-center gap-1.5 rounded-lg border border-sky/70 bg-ice/50 px-2 py-1.5">
          <i
            class="fa-solid text-xs text-steel"
            :class="isMainTarget ? 'fa-robot' : 'fa-cube'"
            aria-hidden="true"
          ></i>
          <select
            v-model="target"
            aria-label="Objetivo del mensaje"
            title="Cambiá de objetivo con Tab"
            class="max-w-[150px] bg-transparent text-xs text-night focus:outline-none sm:max-w-[200px]"
          >
            <option class="bg-white" v-for="option in targetOptions" :key="option.value" :value="option.value">
              {{ option.label }}
            </option>
          </select>
        </div>

        <!-- Campo multilínea. -->
        <textarea
          ref="textarea"
          v-model="text"
          rows="1"
          placeholder="Escribí una instrucción... (Enter envía, Shift+Enter salta de línea)"
          aria-label="Instrucción para OpenCode"
          class="console-font max-h-32 min-h-[34px] min-w-0 flex-1 resize-none rounded-lg border border-sky/70 bg-white px-3 py-2 text-xs text-night placeholder:text-sky focus:border-steel focus:outline-none focus:ring-1 focus:ring-steel/50"
          @keydown="handleKeydown"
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
          class="flex items-center gap-1.5 rounded-lg border border-steel bg-white px-2.5 py-2 text-xs text-navy transition hover:bg-ice"
          title="Adjuntar imagen"
          aria-label="Adjuntar imagen"
          @click="openFilePicker"
        >
          <i class="fa-solid fa-paperclip" aria-hidden="true"></i>
        </button>

        <button
          type="button"
          class="flex items-center gap-2 rounded-lg border border-navy bg-navy px-3 py-2 text-xs font-semibold text-white transition hover:border-mid hover:bg-mid disabled:opacity-40"
          :disabled="!connected"
          title="Enviar la instrucción"
          aria-label="Enviar la instrucción"
          @click="submit"
        >
          <i class="fa-solid fa-paper-plane" aria-hidden="true"></i>
          <span class="hidden sm:inline">Enviar</span>
        </button>

        <!-- Botón para plegar/desplegar el panel del orquestador. -->
        <button
          type="button"
          class="flex items-center gap-1.5 rounded-lg border border-steel bg-white px-2.5 py-2 text-xs text-navy transition hover:bg-ice"
          :title="collapsed ? 'Mostrar el panel del orquestador' : 'Ocultar el panel del orquestador'"
          :aria-label="collapsed ? 'Mostrar el panel del orquestador' : 'Ocultar el panel del orquestador'"
          @click="collapsed = !collapsed"
        >
          <i class="fa-solid" :class="collapsed ? 'fa-chevron-up' : 'fa-chevron-down'" aria-hidden="true"></i>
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
  </section>
</template>

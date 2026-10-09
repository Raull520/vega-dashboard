<script setup>
/**
 * CommandInput.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: campo de texto para escribir una instrucción y enviarla.
 * Al enviar, limpia el campo y avisa al componente padre con
 * `{ message, attachments }`. Se ubica al pie de la vista del módulo (barra de
 * comando compacta).
 *
 * Si `allowAttachments` está activo, habilita la misma UX de adjuntos que la
 * consola principal: botón de clip, pegado de imágenes desde el portapapeles,
 * vista previa con miniaturas y los mismos límites (3 archivos, ~8 MB cada
 * uno). `disabled` bloquea el textarea y el botón de envío (por ejemplo
 * mientras el worker de Gizmo del módulo está ocupado).
 *
 * Atajos: Enter envía; Shift+Enter inserta un salto de línea.
 *
 * Si `allowCommands` está activo (por defecto), al escribir `/` aparece una
 * paleta con los slash-commands disponibles (flechas para navegar, Enter/Tab
 * para elegir, Esc para cerrar). Elegir uno inserta `/nombre `.
 */
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import CommandPalette, { useCommandPalette } from './CommandPalette.vue';
import LongTextModal from './LongTextModal.vue';
import { useDrafts } from '../composables/useDrafts.js';

// Altura base de la fila del compositor (36px) y tope de crecimiento del
// textarea (112px ≈ 5 líneas a `leading-5`, más el padding vertical), para que
// el campo crezca con el texto y recién ahí scrollee.
const COMPOSER_HEIGHT = '36px';
const TEXTAREA_MAX_HEIGHT = 112;

// Límites de adjuntos (espejo de los límites que aplica el bridge).
const MAX_ATTACHMENTS = 3;
const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;
// A partir de este largo el bridge envía el texto por stdin (espejo de
// `STDIN_MESSAGE_CHARS` en spawnCommand.js): la línea de comandos de Windows
// corta cerca de los 8191 caracteres.
const LONG_TEXT_CHARS = 6000;

const props = defineProps({
  placeholder: {
    type: String,
    default: 'Escribí una instrucción y presioná Enter'
  },
  disabled: {
    type: Boolean,
    default: false
  },
  // ¿Habilitar el botón de adjuntar y el pegado de imágenes?
  allowAttachments: {
    type: Boolean,
    default: false
  },
  // ¿Habilitar el autocompletado de slash-commands?
  allowCommands: {
    type: Boolean,
    default: true
  },
  // Clave del borrador en el store (`useDrafts`). Si no se indica, el
  // compositor usa estado local (se pierde al remontar). Los módulos pasan su
  // id para que el texto y los adjuntos sobrevivan a los remontajes.
  draftKey: {
    type: String,
    default: ''
  }
});

const emit = defineEmits(['send']);

// Store singleton de borradores por objetivo (a nivel de módulo).
const drafts = useDrafts();

// Texto del compositor. Con `draftKey`, lee/escribe en el store compartido;
// sin clave, usa un `ref` local (comportamiento original).
const localText = ref('');
const text = computed({
  get: () => (props.draftKey ? drafts.getText(props.draftKey) : localText.value),
  set: (value) => {
    if (props.draftKey) {
      drafts.setText(props.draftKey, value);
    } else {
      localText.value = value;
    }
  }
});

// Adjuntos del compositor. Con `draftKey`, devuelve el array reactivo del store
// (`push`/`splice` siguen siendo reactivos); sin clave, el `ref` local.
const localAttachments = ref([]);
const attachments = computed(() =>
  props.draftKey ? drafts.getAttachments(props.draftKey) : localAttachments.value
);

// ¿El borrador supera el largo seguro de la línea de comandos?
const longText = computed(() => text.value.length > LONG_TEXT_CHARS);

// Pre-creamos el borrador de la clave (fuera del render) para que los getters
// computados no muten el store durante la evaluación.
watch(
  () => props.draftKey,
  (key) => {
    if (key) {
      drafts.ensureDraft(key);
    }
  },
  { immediate: true }
);

// Autocompletado de slash-commands (compartido con el Chat Principal).
const {
  open: paletteOpen,
  items: paletteItems,
  activeIndex: paletteActiveIndex,
  load: loadPaletteCommands,
  update: updatePalette,
  close: closePalette,
  insert: insertCommand,
  handleKeydown: handlePaletteKeydown
} = useCommandPalette(text, { enabled: () => props.allowCommands });

onMounted(() => {
  if (props.allowCommands) {
    loadPaletteCommands();
  }
});

// Mensaje corto de estado (por ejemplo, un archivo demasiado grande).
const notice = ref('');
// ¿Está abierto el modal "Agregar texto"?
const longTextOpen = ref(false);
// Referencias al input de archivos y al textarea.
const fileInput = ref(null);
const textarea = ref(null);
// Contador para ids locales de adjuntos.
let attachmentSeq = 0;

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

/** Inserta al final del borrador el texto traído del modal "Agregar texto". */
function handleLongTextInsert(payload) {
  text.value = text.value ? `${text.value}\n\n${payload}` : payload;
  nextTick(autoGrow);
}

/** Vacía la lista de adjuntos liberando las URLs de vista previa. */
function clearAttachments() {
  for (const attachment of attachments.value) {
    if (attachment.previewUrl) {
      URL.revokeObjectURL(attachment.previewUrl);
    }
  }
  // El computed de `attachments` no es asignable: escribimos en su fuente (el
  // store o el ref local).
  if (props.draftKey) {
    drafts.setAttachments(props.draftKey, []);
  } else {
    localAttachments.value = [];
  }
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
  if (!props.allowAttachments) {
    return;
  }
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

/** Enter envía; Shift+Enter inserta un salto de línea. */
function handleKeydown(event) {
  // La paleta tiene prioridad: consume flechas, Enter/Tab y Esc si está abierta.
  if (handlePaletteKeydown(event)) {
    return;
  }
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    submit();
  }
}

/** Ajusta el alto del textarea y refresca la paleta con el texto actual. */
function handleInput(event) {
  autoGrow();
  updatePalette(event.target.value);
}

/**
 * Ajusta el alto del textarea a su contenido, hasta un tope. Así arranca a la
 * altura base de la fila y crece de forma prolija cuando el texto es largo.
 */
function autoGrow() {
  const element = textarea.value;
  if (!element) {
    return;
  }
  element.style.height = 'auto';
  element.style.height = `${Math.min(element.scrollHeight, TEXTAREA_MAX_HEIGHT)}px`;
}

/** Valida y emite el texto (y los adjuntos); después limpia el campo. */
function submit() {
  const value = text.value.trim();
  if (props.disabled) {
    return;
  }
  if (!value && attachments.value.length === 0) {
    return;
  }
  emit('send', {
    message: value,
    attachments: attachments.value.map((attachment) => ({
      name: attachment.name,
      mime: attachment.mime,
      dataBase64: attachment.dataBase64
    }))
  });
  text.value = '';
  clearAttachments();
  notice.value = '';
  closePalette();
  // Vuelve el textarea a su altura base tras vaciarlo.
  nextTick(() => {
    if (textarea.value) {
      textarea.value.style.height = COMPOSER_HEIGHT;
    }
  });
}
</script>

<template>
  <div class="flex flex-col gap-1.5">
    <!-- Vista previa de adjuntos: miniatura para imágenes, nombre para el resto. -->
    <div v-if="allowAttachments && attachments.length > 0" class="flex flex-wrap gap-2">
      <div
        v-for="attachment in attachments"
        :key="attachment.id"
        class="flex items-center gap-2 rounded border border-sky/70 bg-ice/60 px-2 py-1"
      >
        <img
          v-if="attachment.previewUrl"
          :src="attachment.previewUrl"
          :alt="attachment.name"
          class="h-8 w-8 rounded object-cover"
        />
        <i v-else class="fa-solid fa-image text-steel" aria-hidden="true"></i>
        <span class="console-font max-w-[120px] truncate text-[10px] text-navy" :title="attachment.name">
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
      <!-- Paleta de slash-commands, flotando por encima del campo. -->
      <CommandPalette
        v-if="paletteOpen"
        :items="paletteItems"
        :active-index="paletteActiveIndex"
        @select="insertCommand"
        @hover="paletteActiveIndex = $event"
      />
      <textarea
        ref="textarea"
        v-model="text"
        rows="1"
        :placeholder="placeholder"
        :disabled="disabled"
        class="console-font h-9 max-h-28 min-w-0 flex-1 resize-none overflow-y-auto rounded border border-sky/70 bg-white px-2 py-1.5 text-xs leading-5 text-night placeholder:text-sky focus:border-steel focus:outline-none focus:ring-1 focus:ring-steel/50 disabled:opacity-50"
        @keydown="handleKeydown"
        @input="handleInput"
        @paste="handlePaste"
      ></textarea>

      <!-- Input de archivos oculto + botón de adjuntar (opcional). -->
      <template v-if="allowAttachments">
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
          class="flex h-9 w-9 shrink-0 items-center justify-center rounded border border-steel/70 bg-white text-steel transition hover:bg-ice hover:text-navy disabled:opacity-40"
          title="Adjuntar imagen"
          aria-label="Adjuntar imagen"
          :disabled="disabled"
          @click="openFilePicker"
        >
          <i class="fa-solid fa-paperclip text-xs" aria-hidden="true"></i>
        </button>
        <button
          type="button"
          class="flex h-9 w-9 shrink-0 items-center justify-center rounded border border-steel/70 bg-white text-steel transition hover:bg-ice hover:text-navy disabled:opacity-40"
          title="Agregar texto largo (JSON, respuestas de servicios)"
          aria-label="Agregar texto largo"
          :disabled="disabled"
          @click="longTextOpen = true"
        >
          <i class="fa-solid fa-file-lines text-xs" aria-hidden="true"></i>
        </button>
      </template>

      <button
        type="button"
        class="flex h-9 shrink-0 items-center gap-1.5 rounded border border-navy bg-navy px-2.5 text-xs font-semibold text-white transition hover:border-mid hover:bg-mid disabled:opacity-40"
        :disabled="disabled"
        title="Enviar la instrucción"
        aria-label="Enviar la instrucción"
        @click="submit"
      >
        <i class="fa-solid fa-paper-plane text-[10px]" aria-hidden="true"></i>
        Enviar
      </button>
    </div>

    <!-- Aviso de texto muy largo: el bridge lo envía por stdin (sin límite). -->
    <p v-if="longText" class="console-font text-[10px] text-mid">
      Texto muy largo ({{ text.length }} caracteres): se enviará completo de forma segura.
    </p>

    <!-- Aviso del último problema de adjuntos (por ejemplo, tamaño excedido). -->
    <p v-if="notice" class="console-font text-[10px] text-mid">{{ notice }}</p>

    <LongTextModal :open="longTextOpen" @close="longTextOpen = false" @insert="handleLongTextInsert" />
  </div>
</template>

<script setup>
/**
 * LongTextModal.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: permitir pegar un texto larguísimo (por ejemplo la
 * respuesta de un servicio en JSON), formatearlo o minificarlo y agregarlo al
 * compositor. El envío es seguro: el bridge manda los textos largos por stdin
 * (la línea de comandos de Windows corta cerca de los 8191 caracteres).
 *
 * El modal no conoce el bridge: emite `insert` con el texto final y `close`.
 * Se cierra con Escape, con Cancelar o con un click en el fondo.
 */
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';

const props = defineProps({
  // ¿Está abierto el modal?
  open: {
    type: Boolean,
    default: false
  }
});

const emit = defineEmits(['close', 'insert']);

// Texto pegado y error de formateo JSON (el rojo se reserva para el error).
const text = ref('');
const jsonError = ref('');
const textarea = ref(null);

// Al abrir, arrancamos con el campo limpio y enfocado para pegar directo.
watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) {
      return;
    }
    text.value = '';
    jsonError.value = '';
    nextTick(() => textarea.value?.focus());
  },
  { immediate: true }
);

/** Formatea el texto como JSON legible (2 espacios) si es válido. */
function formatJson() {
  try {
    text.value = JSON.stringify(JSON.parse(text.value), null, 2);
    jsonError.value = '';
  } catch {
    jsonError.value = 'El texto no es un JSON válido.';
  }
}

/** Minifica el JSON (una sola línea) si es válido. */
function minifyJson() {
  try {
    text.value = JSON.stringify(JSON.parse(text.value));
    jsonError.value = '';
  } catch {
    jsonError.value = 'El texto no es un JSON válido.';
  }
}

/** Cierra el modal. */
function close() {
  emit('close');
}

/** Agrega el texto al compositor (lo inserta el padre) y cierra. */
function insert() {
  const value = text.value.trim();
  if (!value) {
    return;
  }
  emit('insert', value);
  close();
}

/** Cierra con Escape cuando el modal está abierto. */
function onKeydown(event) {
  if (event.key === 'Escape' && props.open) {
    close();
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown));
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown));
</script>

<template>
  <div
    v-if="open"
    class="fixed inset-0 z-50 flex items-center justify-center bg-night/40 p-4"
    @click.self="close"
  >
    <div class="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-sky/60 bg-white shadow-xl shadow-night/20">
      <!-- Cabecera. -->
      <div class="flex items-center justify-between gap-3 border-b border-sky/50 px-4 py-3">
        <div class="flex items-center gap-2">
          <i class="fa-solid fa-file-lines text-sm text-steel" aria-hidden="true"></i>
          <h2 class="text-sm font-semibold text-night">Agregar texto</h2>
        </div>
        <button
          type="button"
          class="rounded px-1.5 py-0.5 text-sm text-sky transition hover:text-night"
          title="Cerrar"
          aria-label="Cerrar"
          @click="close"
        >
          <i class="fa-solid fa-xmark" aria-hidden="true"></i>
        </button>
      </div>

      <!-- Cuerpo: texto + acciones JSON. -->
      <div class="min-h-0 flex-1 space-y-2 overflow-y-auto px-4 py-3">
        <p class="text-[11px] text-mid">
          Pegá el texto o JSON completo. Se agrega al final del mensaje y se
          envía entero, sin el límite de la línea de comandos de Windows.
        </p>
        <textarea
          ref="textarea"
          v-model="text"
          rows="12"
          spellcheck="false"
          placeholder="Pegá acá el texto o JSON…"
          class="console-font min-h-[220px] w-full resize-y overflow-y-auto rounded-lg border border-sky/70 bg-ice/50 px-2.5 py-2 text-xs leading-5 text-night placeholder:text-sky focus:border-steel focus:outline-none focus:ring-1 focus:ring-steel/50"
        ></textarea>
        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            class="flex items-center gap-1.5 rounded-md border border-steel bg-white px-2.5 py-1 text-[11px] font-semibold text-navy transition hover:bg-ice"
            title="Formatear como JSON legible"
            @click="formatJson"
          >
            <i class="fa-solid fa-code" aria-hidden="true"></i>
            Formatear JSON
          </button>
          <button
            type="button"
            class="flex items-center gap-1.5 rounded-md border border-steel bg-white px-2.5 py-1 text-[11px] font-semibold text-navy transition hover:bg-ice"
            title="Minificar el JSON a una línea"
            @click="minifyJson"
          >
            <i class="fa-solid fa-compress" aria-hidden="true"></i>
            Minificar JSON
          </button>
          <span class="console-font ml-auto text-[10px] text-sky">{{ text.length }} caracteres</span>
        </div>
        <p v-if="jsonError" class="flex items-start gap-1.5 text-[11px] text-red-700">
          <i class="fa-solid fa-triangle-exclamation mt-0.5" aria-hidden="true"></i>
          <span>{{ jsonError }}</span>
        </p>
      </div>

      <!-- Pie: cancelar o agregar. -->
      <div class="flex items-center justify-end gap-2 border-t border-sky/50 px-4 py-3">
        <button
          type="button"
          class="rounded-md border border-steel bg-white px-3 py-1.5 text-xs font-semibold text-navy transition hover:bg-ice"
          @click="close"
        >
          Cancelar
        </button>
        <button
          type="button"
          class="flex items-center gap-1.5 rounded-md border border-navy bg-navy px-3 py-1.5 text-xs font-semibold text-white transition hover:border-mid hover:bg-mid disabled:opacity-40"
          :disabled="!text.trim()"
          @click="insert"
        >
          <i class="fa-solid fa-plus" aria-hidden="true"></i>
          Agregar al mensaje
        </button>
      </div>
    </div>
  </div>
</template>

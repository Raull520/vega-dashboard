<script setup>
/**
 * ClipboardPanel.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: ser el panel "Portapapeles" del menú radial: un BLOC DE NOTAS
 * con varias notas donde se pega o se escribe, y cada nota se puede copiar de
 * vuelta al portapapeles del sistema o borrar.
 *
 * Las notas viven en `localStorage` (`vega:clipboardNotes`) a través de
 * `utils/clipboardNotes.js`, así el contenido se conserva al cerrar el panel,
 * recargar la página y cerrar la app. El componente es sólo la UI: la lógica
 * (sanear, agregar, renombrar, borrar, leer y guardar) está en ese módulo puro y
 * testeado.
 *
 * Cada nota tiene un `#N` (identificador estable, NO editable) y un NOMBRE propio
 * opcional que sí se edita acá: se hace click sobre el nombre (o sobre el
 * "Ponerle nombre") y se escribe en el lugar. Enter guarda, Escape cancela.
 *
 * Dos formas de crear una nota:
 *  1. Escribir o pegar en el compositor de arriba y presionar Agregar (Ctrl+Enter).
 *  2. Pegar en CUALQUIER parte del panel: el texto se convierte en una nota al
 *     instante, sin pasar por el compositor.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import {
  MAX_NOTE_NAME,
  addNote,
  loadNotes,
  persistNotes,
  removeNote,
  renameNote
} from '../utils/clipboardNotes.js';

// Cuántos caracteres se muestran de una nota antes de ofrecer "Ver todo". Un
// JSON de varios MB en un <pre> congelaría el render, y acá se puede pegar eso.
const PREVIEW_CHARS = 2000;

// Reloj local para el "hace X" de cada nota.
const now = ref(Date.now());
const notes = ref([]);
const draft = ref('');
const saveError = ref('');
const copiedId = ref('');
// Notas desplegadas ("Ver todo"); efímero, no se persiste.
const expanded = ref(new Set());
// Nota cuyo NOMBRE se está editando (id) y el borrador del nombre. Efímero.
const editingId = ref('');
const nameDraft = ref('');
// Input de nombre montado. Es una variable simple y NO un `ref`: con `ref` de
// string dentro de un v-for Vue devuelve un array, y acá solo hay uno a la vez.
let nameInputEl = null;

/** La asigna el `ref` del input de nombre cuando el input se monta. */
function setNameInput(el) {
  nameInputEl = el;
}

const canAdd = computed(() => draft.value.trim() !== '');

let clockTimer = null;
let copiedTimer = null;

/** Guarda la lista; si el storage no da, lo avisa arriba en vez de romperse. */
function save() {
  const result = persistNotes(notes.value);
  saveError.value = result.ok ? '' : result.error || 'No se pudo guardar el portapapeles.';
}

/** Agrega un texto como nota nueva (lo más reciente primero) y lo persiste. */
function addText(text) {
  if (typeof text !== 'string' || text.trim() === '') {
    return;
  }
  notes.value = addNote(notes.value, text);
  save();
}

/** Agrega lo escrito en el compositor y lo vacía. */
function addDraft() {
  if (!canAdd.value) {
    return;
  }
  addText(draft.value);
  draft.value = '';
}

/** Borra una nota. */
function remove(note) {
  notes.value = removeNote(notes.value, note.id);
  expanded.value.delete(note.id);
  if (editingId.value === note.id) {
    editingId.value = '';
  }
  save();
}

/** Abre la edición del NOMBRE de una nota y enfoca el input. */
function startRename(note) {
  editingId.value = note.id;
  nameDraft.value = note.name || '';
  nextTick(() => {
    nameInputEl?.focus();
    nameInputEl?.select();
  });
}

/** Cierra la edición sin tocar el nombre guardado (Escape). */
function cancelRename() {
  editingId.value = '';
  nameDraft.value = '';
}

/**
 * Guarda el nombre editado. Un nombre vacío deja la nota SIN nombre (el panel
 * vuelve a mostrar solo el `#N`), así "borrar el nombre" es simplemente borrar el
 * texto y confirmar. El `#N` no se toca nunca.
 *
 * Se comprueba el id para que el `blur` que dispara Vue al desmontar el input
 * después de un Escape no vuelva a guardar lo que se canceló.
 */
function commitRename(id) {
  if (editingId.value !== id) {
    return;
  }
  notes.value = renameNote(notes.value, id, nameDraft.value);
  editingId.value = '';
  nameDraft.value = '';
  save();
}

/** Enter guarda; Escape cancela. */
function onNameKeydown(event, id) {
  if (event.key === 'Enter') {
    event.preventDefault();
    commitRename(id);
  } else if (event.key === 'Escape') {
    event.preventDefault();
    cancelRename();
  }
}

/** Copia el texto de una nota al portapapeles del sistema (best-effort). */
async function copy(note) {
  try {
    await navigator.clipboard.writeText(note.text);
    copiedId.value = note.id;
    if (copiedTimer) {
      clearTimeout(copiedTimer);
    }
    copiedTimer = setTimeout(() => {
      copiedId.value = '';
    }, 1500);
  } catch {
    // Sin permiso de portapapeles: no rompemos la UI.
  }
}

/** Despliega/contrae una nota larga. */
function toggleExpanded(note) {
  const next = new Set(expanded.value);
  if (next.has(note.id)) {
    next.delete(note.id);
  } else {
    next.add(note.id);
  }
  expanded.value = next;
}

/** ¿La nota es más larga que la vista previa? */
function isLong(note) {
  return note.text.length > PREVIEW_CHARS;
}

/** Texto a mostrar: completo si está desplegada, recortado si no. */
function previewText(note) {
  if (!isLong(note) || expanded.value.has(note.id)) {
    return note.text;
  }
  return `${note.text.slice(0, PREVIEW_CHARS)}\n…`;
}

/** Etiqueta relativa "hace X" (usa el reloj local para ser reactiva). */
function relativeTime(ts) {
  const diff = Math.max(0, now.value - Number(ts || 0));
  const secs = Math.round(diff / 1000);
  if (secs < 60) return 'hace instantes';
  const mins = Math.round(secs / 60);
  if (mins < 60) return `hace ${mins} min`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `hace ${hours} h`;
  return `hace ${Math.round(hours / 24)} d`;
}

/**
 * Pega en cualquier parte del panel = nota nueva. Si el foco está en el
 * compositor, dejamos el pegado normal (el texto va al textarea y se confirma
 * con Agregar).
 */
function onPaste(event) {
  const tag = event.target?.tagName;
  if (tag === 'TEXTAREA' || tag === 'INPUT') {
    return;
  }
  const text = event.clipboardData?.getData('text') || '';
  if (text.trim() === '') {
    return;
  }
  event.preventDefault();
  addText(text);
}

/** Ctrl+Enter agrega la nota sin soltar el teclado. */
function onDraftKeydown(event) {
  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
    event.preventDefault();
    addDraft();
  }
}

onMounted(() => {
  notes.value = loadNotes();
  clockTimer = setInterval(() => {
    now.value = Date.now();
  }, 30000);
});

onBeforeUnmount(() => {
  if (clockTimer) {
    clearInterval(clockTimer);
    clockTimer = null;
  }
  if (copiedTimer) {
    clearTimeout(copiedTimer);
    copiedTimer = null;
  }
});
</script>

<template>
  <!-- Pegar en cualquier parte del panel crea una nota al instante. -->
  <div class="flex h-full min-h-0 flex-col" @paste="onPaste">
    <!-- Compositor: escribir o pegar y agregar. -->
    <div class="shrink-0 border-b border-sky/50 p-2">
      <textarea
        v-model="draft"
        rows="3"
        spellcheck="false"
        placeholder="Escribí o pegá acá y presioná Agregar (o Ctrl+Enter)…"
        aria-label="Contenido de la nota nueva"
        class="console-font max-h-48 min-h-16 w-full resize-y rounded-lg border border-sky/60 bg-ice/40 px-2 py-1.5 text-[11px] leading-relaxed text-night placeholder:text-mid focus:border-steel focus:outline-none focus:ring-1 focus:ring-steel/50"
        @keydown="onDraftKeydown"
      ></textarea>
      <div class="mt-1.5 flex items-center gap-2">
        <p class="min-w-0 flex-1 text-[10px] text-sky">
          También podés pegar en cualquier parte del panel y se agrega una nota
          nueva. Las notas se guardan solas en este navegador.
        </p>
        <span v-if="notes.length" class="shrink-0 text-[10px] text-mid">
          {{ notes.length }} {{ notes.length === 1 ? 'nota' : 'notas' }}
        </span>
        <button
          type="button"
          class="flex shrink-0 items-center gap-1.5 rounded-md border border-navy bg-navy px-3 py-1 text-[11px] font-semibold text-white transition hover:border-mid hover:bg-mid disabled:opacity-40"
          :disabled="!canAdd"
          @click="addDraft"
        >
          <i class="fa-solid fa-plus" aria-hidden="true"></i>
          Agregar
        </button>
      </div>
      <!-- Aviso de storage lleno/bloqueado (el rojo se reserva para el fallo). -->
      <p
        v-if="saveError"
        class="mt-1.5 flex items-start gap-1.5 rounded border border-red-300 bg-red-100 px-2 py-1 text-[10px] text-red-700"
      >
        <i class="fa-solid fa-triangle-exclamation mt-0.5" aria-hidden="true"></i>
        <span>{{ saveError }}</span>
      </p>
    </div>

    <!-- Lista de notas (lo más reciente primero), en columnas si hay ancho. -->
    <div class="min-h-0 flex-1 overflow-y-auto p-2">
      <div v-if="notes.length === 0" class="flex h-full items-center justify-center p-6 text-center">
        <div class="text-[12px] text-sky">
          <i class="fa-solid fa-clipboard mb-2 block text-2xl text-steel/70" aria-hidden="true"></i>
          Todavía no hay notas. Pegá algo (Ctrl+V) o escribilo arriba.
        </div>
      </div>

      <div v-else class="gap-3 md:columns-2 xl:columns-3">
        <article
          v-for="note in notes"
          :key="note.id"
          class="mb-3 break-inside-avoid rounded-lg border border-sky/50 bg-white p-2"
        >
          <div class="mb-1 flex items-center gap-1.5">
            <span class="console-font shrink-0 text-[11px] font-semibold text-steel">#{{ note.number }}</span>
            <!-- Nombre propio: se ve, o se edita en el lugar (Enter guarda,
                 Escape cancela, borrar el texto lo deja sin nombre). -->
            <input
              v-if="editingId === note.id"
              :ref="setNameInput"
              v-model="nameDraft"
              type="text"
              :maxlength="MAX_NOTE_NAME"
              placeholder="Nombre de la nota"
              aria-label="Nombre de la nota"
              class="min-w-0 flex-1 rounded border border-steel/70 bg-white px-1.5 py-0.5 text-[11px] text-night placeholder:text-sky focus:border-steel focus:outline-none focus:ring-1 focus:ring-steel/50"
              @keydown="onNameKeydown($event, note.id)"
              @blur="commitRename(note.id)"
            />
            <button
              v-else
              type="button"
              class="min-w-0 flex-1 truncate rounded px-1 py-0.5 text-left text-[11px] transition hover:bg-ice/60"
              :class="note.name ? 'font-semibold text-night' : 'italic text-sky'"
              :title="note.name ? 'Editar el nombre de la nota' : 'Ponerle un nombre a la nota'"
              @click="startRename(note)"
            >
              {{ note.name || 'Ponerle nombre' }}
            </button>
            <span class="shrink-0 text-[10px] text-sky">{{ relativeTime(note.createdAt) }}</span>
            <button
              type="button"
              class="flex items-center gap-1 rounded border border-steel/70 bg-white px-2 py-0.5 text-[10px] font-semibold text-navy transition hover:bg-ice"
              :title="'Copiar #' + note.number + ' al portapapeles'"
              @click="copy(note)"
            >
              <i class="fa-solid" :class="copiedId === note.id ? 'fa-check' : 'fa-copy'" aria-hidden="true"></i>
              {{ copiedId === note.id ? 'Copiado' : 'Copiar' }}
            </button>
            <button
              type="button"
              class="rounded p-1 text-sky transition hover:bg-red-100 hover:text-red-600"
              title="Borrar la nota"
              :aria-label="'Borrar #' + note.number"
              @click="remove(note)"
            >
              <i class="fa-solid fa-trash" aria-hidden="true"></i>
            </button>
          </div>
          <pre class="console-font max-h-56 overflow-auto whitespace-pre-wrap break-words rounded border border-sky/40 bg-ice/20 px-2 py-1.5 text-[10px] leading-relaxed text-night">{{ previewText(note) }}</pre>
          <button
            v-if="isLong(note)"
            type="button"
            class="mt-1 text-[10px] font-semibold text-steel transition hover:text-navy"
            @click="toggleExpanded(note)"
          >
            {{ expanded.has(note.id) ? 'Ver menos' : 'Ver todo' }}
          </button>
        </article>
      </div>
    </div>
  </div>
</template>

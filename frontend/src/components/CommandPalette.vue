<script>
/**
 * CommandPalette.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: ofrecer el autocompletado de slash-commands del compositor.
 *
 * Este archivo tiene dos partes:
 *  1. `useCommandPalette(text, { enabled })`: la LÓGICA compartida (estado,
 *     filtrado y navegación por teclado). La usan tanto `CommandInput.vue`
 *     (consolas de módulos) como `MainConsole.vue` (Chat Principal), así no se
 *     duplica el comportamiento.
 *  2. El componente presentacional (bloque `<script setup>` + `<template>`):
 *     la lista flotante que muestra los comandos filtrados.
 *
 * La lista de comandos se pide UNA sola vez por carga de página y se comparte
 * entre todos los compositores (cache a nivel de módulo).
 */
import { computed, ref, unref } from 'vue';
import { fetchCommands } from '../composables/useBridge.js';

// Promesa compartida: evita repetir el GET /api/commands por cada proyecto.
let commandsPromise = null;

/** Carga (una sola vez) la lista de comandos del bridge. Best-effort. */
function loadCommands() {
  if (!commandsPromise) {
    commandsPromise = fetchCommands().then((result) => (result.ok ? result.commands : []));
  }
  return commandsPromise;
}

/**
 * Composable del autocompletado de comandos.
 *
 * @param {import('vue').Ref<string>} text Ref del texto del compositor (se
 *   modifica al elegir un comando).
 * @param {object} [options]
 * @param {boolean | import('vue').Ref<boolean> | (() => boolean)} [options.enabled]
 *   Si es `false`, la paleta queda deshabilitada (por ejemplo el chat de Gizmo).
 * @returns {object} estado y acciones de la paleta.
 */
export function useCommandPalette(text, { enabled } = {}) {
  const commands = ref([]);
  const open = ref(false);
  const query = ref('');
  const activeIndex = ref(0);

  /** ¿Está habilitada la paleta para este compositor? */
  function isEnabled() {
    if (typeof enabled === 'function') {
      return enabled() !== false;
    }
    return unref(enabled) !== false;
  }

  // Comandos visibles: los que empiezan con el prefijo ya escrito.
  const items = computed(() => {
    const prefix = query.value.toLowerCase();
    if (!prefix) {
      return commands.value;
    }
    return commands.value.filter((command) => command.name.toLowerCase().startsWith(prefix));
  });

  /** Carga la lista de comandos (idempotente). */
  async function load() {
    const list = await loadCommands();
    commands.value = Array.isArray(list) ? list : [];
  }

  /** Cierra la paleta y reinicia la selección. */
  function close() {
    open.value = false;
    activeIndex.value = 0;
  }

  /**
   * Reacciona al texto actual del compositor. La paleta se abre solo cuando
   * TODO el texto es `/` seguido de una palabra (sin espacios todavía): al
   * escribir el primer espacio (ya son argumentos) o cualquier otro texto, se
   * cierra.
   */
  function update(value) {
    const current = String(value ?? '');
    if (!isEnabled() || !/^\/\S*$/.test(current)) {
      close();
      return;
    }
    query.value = current.slice(1);
    activeIndex.value = 0;
    open.value = items.value.length > 0;
  }

  /** Mueve la selección con wrap-around. */
  function move(delta) {
    if (!open.value || items.value.length === 0) {
      return;
    }
    const count = items.value.length;
    activeIndex.value = (activeIndex.value + delta + count) % count;
  }

  /** Inserta `/nombre ` en el compositor y deja el cursor listo para argumentos. */
  function insert(name) {
    if (!name) {
      return;
    }
    if (text) {
      text.value = `/${name} `;
    }
    close();
  }

  /** Inserta el comando resaltado. Devuelve `true` si había uno. */
  function selectActive() {
    if (!open.value) {
      return false;
    }
    const item = items.value[activeIndex.value];
    if (!item) {
      return false;
    }
    insert(item.name);
    return true;
  }

  /**
   * Maneja una tecla del compositor. Devuelve `true` si la consumió, para que
   * el padre NO la trate como envío (Enter), salto de línea (Shift+Enter) o
   * cambio de objetivo (Tab).
   */
  function handleKeydown(event) {
    if (!open.value) {
      return false;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      move(1);
      return true;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      move(-1);
      return true;
    }
    if (event.key === 'Enter' || event.key === 'Tab') {
      if (selectActive()) {
        event.preventDefault();
        return true;
      }
      return false;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return true;
    }
    return false;
  }

  return {
    commands,
    open,
    query,
    activeIndex,
    items,
    load,
    update,
    close,
    move,
    insert,
    selectActive,
    handleKeydown
  };
}
</script>

<script setup>
/**
 * Componente presentacional de la paleta: lista flotante sobre el compositor.
 * El padre controla la visibilidad (v-if) y la lógica con `useCommandPalette`.
 */
defineProps({
  // Comandos ya filtrados: `[{ name, description }]`.
  items: {
    type: Array,
    default: () => []
  },
  // Índice resaltado (lo maneja el composable del padre).
  activeIndex: {
    type: Number,
    default: 0
  }
});

const emit = defineEmits(['select', 'hover']);
</script>

<template>
  <div
    class="absolute bottom-full left-0 z-30 mb-1 max-h-56 w-full max-w-md overflow-y-auto rounded-lg border border-sky/70 bg-white shadow-lg"
    role="listbox"
    aria-label="Comandos disponibles"
  >
    <p class="border-b border-sky/40 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-steel">
      Comandos
    </p>
    <button
      v-for="(item, index) in items"
      :key="item.name"
      type="button"
      role="option"
      :aria-selected="index === activeIndex"
      class="flex w-full items-baseline gap-2 px-2.5 py-1.5 text-left transition"
      :class="index === activeIndex ? 'bg-ice' : 'hover:bg-mist'"
      @mouseenter="emit('hover', index)"
      @mousedown.prevent="emit('select', item.name)"
    >
      <span class="console-font shrink-0 text-xs font-semibold text-navy">/{{ item.name }}</span>
      <span class="min-w-0 truncate text-[10px] text-mid" :title="item.description">
        {{ item.description || 'Sin descripción' }}
      </span>
    </button>
  </div>
</template>

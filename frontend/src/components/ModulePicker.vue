<script setup>
/**
 * ModulePicker.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: modal para elegir qué proyectos detectados cargar como
 * módulos. Muestra la lista de proyectos con búsqueda por nombre y permite
 * marcar/desmarcar cuáles formarán parte de la lista de módulos.
 *
 * Al confirmar emite los objetos de proyecto seleccionados; el padre los
 * persiste como módulos.
 */
import { computed, ref, watch } from 'vue';

const props = defineProps({
  projects: {
    type: Array,
    default: () => []
  },
  loadedIds: {
    type: Array,
    default: () => []
  },
  open: {
    type: Boolean,
    default: false
  }
});

const emit = defineEmits(['confirm', 'close']);

// Ids de proyectos marcados y texto de búsqueda.
const selectedIds = ref(new Set());
const query = ref('');

// Al abrir, partimos de los módulos ya cargados y limpiamos la búsqueda.
watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      selectedIds.value = new Set(props.loadedIds);
      query.value = '';
    }
  }
);

// Proyectos filtrados por nombre (sin distinguir mayúsculas).
const filtered = computed(() => {
  const term = query.value.trim().toLowerCase();
  if (!term) {
    return props.projects;
  }
  return props.projects.filter((project) => project.name.toLowerCase().includes(term));
});

// Cantidad de proyectos marcados (para el botón de confirmar).
const selectedCount = computed(() => selectedIds.value.size);

// Alterna la selección de un proyecto.
function toggle(id) {
  if (selectedIds.value.has(id)) {
    selectedIds.value.delete(id);
  } else {
    selectedIds.value.add(id);
  }
}

// Marca todos los proyectos visibles (respeta la búsqueda actual).
function selectAll() {
  for (const project of filtered.value) {
    selectedIds.value.add(project.id);
  }
}

// Limpia toda la selección.
function clearAll() {
  selectedIds.value.clear();
}

// Emite los objetos de proyecto marcados y cierra.
function confirm() {
  const chosen = props.projects.filter((project) => selectedIds.value.has(project.id));
  emit('confirm', chosen);
}
</script>

<template>
  <div
    v-if="open"
    class="fixed inset-0 z-40 flex items-center justify-center bg-night/40 p-4"
    @click.self="emit('close')"
  >
    <div class="flex max-h-[80vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-sky/60 bg-white shadow-xl shadow-night/20">
      <!-- Cabecera del modal. -->
      <div class="flex items-center justify-between gap-3 border-b border-sky/50 px-4 py-3">
        <div class="flex items-center gap-2">
          <i class="fa-solid fa-cubes-stacked text-sm text-steel" aria-hidden="true"></i>
          <h2 class="text-sm font-semibold text-night">Elegir módulos</h2>
        </div>
        <button
          type="button"
          class="rounded px-1.5 py-0.5 text-sm text-sky transition hover:text-night"
          title="Cerrar"
          aria-label="Cerrar"
          @click="emit('close')"
        >
          <i class="fa-solid fa-xmark" aria-hidden="true"></i>
        </button>
      </div>

      <!-- Búsqueda + acciones masivas. -->
      <div class="flex flex-wrap items-center gap-2 border-b border-sky/50 px-4 py-2.5">
        <div class="flex min-w-[200px] flex-1 items-center gap-2 rounded-lg border border-sky/70 bg-ice/50 px-2.5 py-1.5 focus-within:border-steel focus-within:ring-1 focus-within:ring-steel/50">
          <i class="fa-solid fa-magnifying-glass text-xs text-steel" aria-hidden="true"></i>
          <input
            v-model="query"
            type="text"
            placeholder="Buscar proyecto..."
            aria-label="Buscar proyecto por nombre"
            class="min-w-0 flex-1 bg-transparent text-xs text-night placeholder:text-sky focus:outline-none"
          />
        </div>
        <button
          type="button"
          class="rounded-md border border-steel bg-white px-2.5 py-1.5 text-xs font-semibold text-navy transition hover:bg-ice"
          @click="selectAll"
        >
          Seleccionar todos
        </button>
        <button
          type="button"
          class="rounded-md border border-steel bg-white px-2.5 py-1.5 text-xs font-semibold text-navy transition hover:bg-ice"
          @click="clearAll"
        >
          Limpiar
        </button>
      </div>

      <!-- Lista de proyectos con scroll interno. -->
      <div class="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        <p v-if="filtered.length === 0" class="px-4 py-8 text-center text-xs text-mid">
          No hay proyectos que coincidan.
        </p>
        <label
          v-for="project in filtered"
          :key="project.id"
          class="flex cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 transition hover:bg-ice/50"
        >
          <input
            type="checkbox"
            class="h-4 w-4 shrink-0 accent-steel"
            :checked="selectedIds.has(project.id)"
            @change="toggle(project.id)"
          />
          <span class="flex min-w-0 flex-1 flex-col">
            <span class="truncate text-xs font-medium text-night">{{ project.name }}</span>
            <span class="console-font truncate text-[10px] text-steel" :title="project.path">
              {{ project.kind }} — {{ project.path }}
            </span>
          </span>
        </label>
      </div>

      <!-- Pie: confirmar o cancelar. -->
      <div class="flex items-center justify-end gap-2 border-t border-sky/50 px-4 py-3">
        <button
          type="button"
          class="rounded-md border border-steel bg-white px-3 py-1.5 text-xs font-semibold text-navy transition hover:bg-ice"
          @click="emit('close')"
        >
          Cancelar
        </button>
        <button
          type="button"
          class="rounded-md border border-navy bg-navy px-3 py-1.5 text-xs font-semibold text-white transition hover:border-mid hover:bg-mid disabled:opacity-40"
          :disabled="selectedCount === 0"
          @click="confirm"
        >
          <i class="fa-solid fa-check mr-1.5 text-[10px]" aria-hidden="true"></i>
          Cargar {{ selectedCount }} módulos
        </button>
      </div>
    </div>
  </div>
</template>

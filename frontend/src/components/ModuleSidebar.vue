<script setup>
/**
 * ModuleSidebar.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: barra lateral izquierda con la lista de módulos cargados.
 * Permite seleccionar un módulo (que se verá en el centro), quitarlo de la
 * lista y agregar nuevos módulos desde el selector.
 *
 * Es una columna de altura completa con scroll interno. Cada item muestra el
 * nombre, su tipo (`kind`) y un punto de estado.
 */
const props = defineProps({
  modules: {
    type: Array,
    default: () => []
  },
  statuses: {
    type: Object,
    default: () => ({})
  },
  selectedId: {
    type: String,
    default: null
  },
  // Cuando `collapsed` es true se muestra un riel angosto en vez de la barra.
  collapsed: {
    type: Boolean,
    default: false
  },
  // Cuando es false se ocultan el riel y el botón de colapsar. Lo usa el panel
  // Módulos, donde la barra lateral ya vive dentro de un panel y no se colapsa.
  collapsible: {
    type: Boolean,
    default: true
  }
});

const emit = defineEmits(['select', 'remove', 'add', 'toggle-collapse']);

// Punto de color por estado. Rojo sólo para `error` (excepción semántica).
const STATUS_DOTS = {
  idle: 'bg-sky',
  active: 'bg-steel',
  'gentle-running': 'bg-navy',
  error: 'bg-red-500',
  stopped: 'bg-sky/30'
};

// Devuelve la clase del punto de estado de un módulo.
function dotClass(status) {
  return STATUS_DOTS[status] || STATUS_DOTS.idle;
}

// Estado de un módulo según el mapa que reporta el bridge.
function statusOf(module) {
  return props.statuses[module.id] || 'idle';
}
</script>

<template>
  <!-- Riel colapsado: sólo el botón para expandir y el contador. -->
  <aside
    v-if="collapsed && collapsible"
    class="flex w-12 shrink-0 flex-col items-center gap-2 border-r border-sky/60 bg-white py-2.5"
  >
    <button
      type="button"
      class="rounded p-1 text-steel transition hover:bg-ice hover:text-navy"
      title="Mostrar módulos"
      aria-label="Mostrar módulos"
      @click="emit('toggle-collapse')"
    >
      <i class="fa-solid fa-chevron-right text-xs" aria-hidden="true"></i>
    </button>
    <span class="rounded-full border border-sky/70 bg-ice/60 px-1.5 py-0.5 text-[10px] font-semibold text-navy">
      {{ modules.length }}
    </span>
  </aside>

  <aside v-else class="flex w-64 shrink-0 flex-col border-r border-sky/60 bg-white">
    <!-- Cabecera: título, contador, colapsar y botón de agregar. -->
    <div class="flex items-center justify-between gap-2 border-b border-sky/50 px-3 py-2.5">
      <div class="flex items-center gap-2">
        <i class="fa-solid fa-cubes text-sm text-steel" aria-hidden="true"></i>
        <h2 class="text-sm font-semibold text-night">Módulos</h2>
        <span class="rounded-full border border-sky/70 bg-ice/60 px-1.5 py-0.5 text-[10px] font-semibold text-navy">
          {{ modules.length }}
        </span>
      </div>
      <div class="flex items-center gap-1">
        <!-- Colapsar la barra lateral a un riel angosto (sólo si es colapsable). -->
        <button
          v-if="collapsible"
          type="button"
          class="rounded p-1 text-steel transition hover:bg-ice hover:text-navy"
          title="Ocultar módulos"
          aria-label="Ocultar módulos"
          @click="emit('toggle-collapse')"
        >
          <i class="fa-solid fa-chevron-left text-xs" aria-hidden="true"></i>
        </button>
        <button
          type="button"
          class="flex items-center gap-1.5 rounded-md border border-navy bg-navy px-2 py-1 text-xs font-semibold text-white transition hover:border-mid hover:bg-mid active:scale-[0.98]"
          title="Agregar módulos"
          aria-label="Agregar módulos"
          @click="emit('add')"
        >
          <i class="fa-solid fa-plus text-[10px]" aria-hidden="true"></i>
          Agregar
        </button>
      </div>
    </div>

    <!-- Lista de módulos con scroll interno. -->
    <nav class="flex min-h-0 flex-1 flex-col overflow-y-auto p-2">
      <p v-if="modules.length === 0" class="flex flex-col items-center gap-2 px-4 py-8 text-center">
        <i class="fa-solid fa-cubes-stacked text-2xl text-sky" aria-hidden="true"></i>
        <span class="text-xs text-mid">
          No hay módulos cargados. Presioná "Agregar" para elegir proyectos.
        </span>
      </p>

      <ul v-else class="flex flex-col gap-1">
        <li v-for="module in modules" :key="module.id">
          <div
            class="group flex items-center gap-2 rounded-md border border-transparent px-2 py-1.5 transition"
            :class="
              module.id === selectedId
                ? 'border-sky/60 bg-ice'
                : 'hover:border-sky/50 hover:bg-ice/50'
            "
          >
            <!-- Área seleccionable: nombre, tipo y punto de estado. -->
            <button
              type="button"
              class="flex min-w-0 flex-1 items-center gap-2 text-left"
              :title="module.path"
              :aria-label="`Seleccionar ${module.name}`"
              @click="emit('select', module.id)"
            >
              <!-- Acento izquierdo del item seleccionado. -->
              <span
                class="h-6 w-1 shrink-0 rounded-full"
                :class="module.id === selectedId ? 'bg-steel' : 'bg-transparent'"
                aria-hidden="true"
              ></span>
              <span class="flex min-w-0 flex-1 flex-col">
                <span class="truncate text-xs font-medium text-night">{{ module.name }}</span>
                <span class="console-font truncate text-[10px] text-steel">{{ module.kind }}</span>
              </span>
              <span
                class="h-2 w-2 shrink-0 rounded-full"
                :class="dotClass(statusOf(module))"
                :title="`Estado: ${statusOf(module)}`"
                aria-hidden="true"
              ></span>
            </button>

            <!-- Quitar el módulo de la lista (no selecciona). -->
            <button
              type="button"
              class="shrink-0 rounded px-1 text-[11px] text-sky transition hover:text-red-600"
              title="Quitar módulo"
              aria-label="Quitar módulo"
              @click.stop="emit('remove', module.id)"
            >
              <i class="fa-solid fa-xmark" aria-hidden="true"></i>
            </button>
          </div>
        </li>
      </ul>
    </nav>
  </aside>
</template>

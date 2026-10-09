<script setup>
/**
 * ProjectGrid.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: grilla central de proyectos. Muestra TODOS los módulos
 * cargados a la vez, cada uno en su propia tarjeta (`ProjectCard`) con consola
 * y barra de comando.
 *
 * Cuando la barra lateral marca un módulo, la grilla lo trae a la vista con un
 * scroll suave. Si hay un módulo en foco, la grilla se reemplaza por esa única
 * proyecto a pantalla completa. Si no hay módulos cargados, muestra un estado
 * vacío que invita a usar el botón "Agregar".
 */
import { computed, watch } from 'vue';
import ProjectCard from './ProjectCard.vue';

const props = defineProps({
  modules: {
    type: Array,
    default: () => []
  },
  statuses: {
    type: Object,
    default: () => ({})
  },
  logs: {
    type: Object,
    default: () => ({})
  },
  highlightedId: {
    type: String,
    default: null
  },
  // Id del módulo en modo "foco" (null = grilla normal).
  focusedId: {
    type: String,
    default: null
  },
  // Estado de los workers de Gizmo por objetivo (`gizmoModules` del bridge).
  // Se reenvía a cada tarjeta para mostrar el consumo y bloquear el compositor.
  gizmoModules: {
    type: Object,
    default: () => ({})
  },
  // Catálogo de modelos/variantes para el selector de IA de cada proyecto.
  models: {
    type: Array,
    default: () => []
  },
  // IA configurada en gentle-ai (fallback cuando el proyecto no eligió modelo).
  defaultModel: {
    type: Object,
    default: () => ({ model: '', variant: '' })
  },
  // Sesiones de opencode: listar (por carpeta del módulo) y borrar. Se reenvían
  // a cada tarjeta para su selector de "retomar sesión".
  fetchSessions: {
    type: Function,
    default: null
  },
  deleteSession: {
    type: Function,
    default: null
  }
});

const emit = defineEmits([
  'module-prompt',
  'clear-logs',
  'focus',
  'unfocus',
  'answer',
  'remove',
  'change-model',
  'select-session',
  'new-conversation',
  'stop'
]);

// Columnas FIJAS: siempre 2 por fila (los módulos extra bajan con scroll), sin
// importar el tamaño de la pantalla. Con un único módulo usamos 1 columna para
// no dejar media pantalla vacía.
const columns = computed(() => (props.modules.length >= 2 ? 2 : 1));

// Estilo de la grilla: columnas calculadas y filas con un mínimo alto (340px).
// El mínimo debe ser >= el alto real de la tarjeta: si la fila se comprime a
// `1fr` y la tarjeta desborda su track, se come el `gap-4` y las tarjetas se
// tocan. Con este mínimo las filas NO se comprimen, se respeta la separación y
// el contenedor scrollea en vertical cuando no entran.
const gridStyle = computed(() => ({
  gridTemplateColumns: `repeat(${columns.value}, minmax(0, 1fr))`,
  gridAutoRows: 'minmax(340px, 1fr)'
}));

// Módulo en foco, si el id coincide con uno cargado.
const focusedModule = computed(() => props.modules.find((m) => m.id === props.focusedId) || null);

// Posición del módulo en foco dentro de la lista, para conservar su acento.
const focusedIndex = computed(() => props.modules.findIndex((m) => m.id === props.focusedId));

// Cuando la barra lateral resalta un módulo, lo acercamos a la vista.
watch(
  () => props.highlightedId,
  (id) => {
    if (!id) {
      return;
    }
    document.getElementById('project-' + id)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
);
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-hidden">
    <!-- Modo foco: se muestra SOLO el módulo en foco, a pantalla completa. -->
    <div v-if="focusedModule" class="flex min-h-0 flex-1 flex-col p-4">
      <ProjectCard
        :module="focusedModule"
        focused
        :accent="focusedIndex % 3"
        :highlighted="false"
        :status="statuses[focusedModule.id] || 'idle'"
        :logs="logs[focusedModule.id] || []"
        :gizmo-modules="gizmoModules"
        :models="models"
        :default-model="defaultModel"
        :fetch-sessions="fetchSessions"
        :delete-session="deleteSession"
        @module-prompt="emit('module-prompt', $event)"
        @clear-logs="emit('clear-logs', $event)"
        @focus="emit('focus', $event)"
        @unfocus="emit('unfocus')"
        @answer="emit('answer', $event)"
        @remove="emit('remove', $event)"
        @change-model="emit('change-model', $event)"
        @select-session="emit('select-session', $event)"
        @new-conversation="emit('new-conversation', $event)"
        @stop="emit('stop', $event)"
      />
    </div>

    <!-- Estado vacío: no hay módulos cargados. -->
    <div
      v-else-if="modules.length === 0"
      class="flex flex-1 flex-col items-center justify-center gap-3 p-10 text-center"
    >
      <i class="fa-solid fa-cube text-4xl text-sky" aria-hidden="true"></i>
      <p class="max-w-sm text-sm text-mid">
        No hay proyectos cargados. Selecciona uno en el panel de Módulos.
      </p>
    </div>

    <!-- Grilla de proyectos: filas con mínimo alto (no se comprimen), separación
         visible entre tarjetas y scroll vertical propio cuando no entran. -->
    <div
      v-else
      class="grid min-h-0 flex-1 gap-4 overflow-y-auto p-4"
      :style="gridStyle"
    >
      <div
        v-for="(module, index) in modules"
        :id="'project-' + module.id"
        :key="module.id"
        class="h-full min-h-0 overflow-hidden"
      >
        <ProjectCard
          :module="module"
          :focused="false"
          :accent="index % 3"
          :highlighted="highlightedId === module.id"
          :status="statuses[module.id] || 'idle'"
          :logs="logs[module.id] || []"
          :gizmo-modules="gizmoModules"
          :models="models"
          :default-model="defaultModel"
          :fetch-sessions="fetchSessions"
          :delete-session="deleteSession"
          @module-prompt="emit('module-prompt', $event)"
          @clear-logs="emit('clear-logs', $event)"
          @focus="emit('focus', $event)"
          @unfocus="emit('unfocus')"
          @answer="emit('answer', $event)"
          @remove="emit('remove', $event)"
          @change-model="emit('change-model', $event)"
          @select-session="emit('select-session', $event)"
          @new-conversation="emit('new-conversation', $event)"
          @stop="emit('stop', $event)"
        />
      </div>
    </div>
  </div>
</template>

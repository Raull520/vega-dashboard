<script setup>
/**
 * CameraGrid.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: grilla central de cámaras. Muestra TODOS los módulos
 * cargados a la vez, cada uno en su propia tarjeta (`CameraCard`) con consola
 * y barra de comando.
 *
 * Cuando la barra lateral marca un módulo, la grilla lo trae a la vista con un
 * scroll suave. Si hay un módulo en foco, la grilla se reemplaza por esa única
 * cámara a pantalla completa. Si no hay módulos cargados, muestra un estado
 * vacío que invita a usar el botón "Agregar".
 */
import { computed, watch } from 'vue';
import CameraCard from './CameraCard.vue';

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
  // Catálogo de modelos/variantes para el selector de IA de cada cámara.
  models: {
    type: Array,
    default: () => []
  },
  // IA configurada en gentle-ai (fallback cuando la cámara no eligió modelo).
  defaultModel: {
    type: Object,
    default: () => ({ model: '', variant: '' })
  }
});

const emit = defineEmits(['module-prompt', 'clear-logs', 'focus', 'unfocus', 'answer', 'remove', 'change-model']);

// Columnas balanceadas según la cantidad de módulos: 1->1, 2->2, 3->2, 4->2,
// 5->3, 6->3, 9->3. Así 4 módulos forman una cruz 2x2 equilibrada.
const columns = computed(() => Math.max(1, Math.ceil(Math.sqrt(props.modules.length || 1))));

// Estilo de la grilla: columnas calculadas y filas que reparten el alto.
const gridStyle = computed(() => ({
  gridTemplateColumns: `repeat(${columns.value}, minmax(0, 1fr))`,
  gridAutoRows: 'minmax(240px, 1fr)'
}));

// Módulo en foco, si el id coincide con uno cargado.
const focusedModule = computed(() => props.modules.find((m) => m.id === props.focusedId) || null);

// Cuando la barra lateral resalta un módulo, lo acercamos a la vista.
watch(
  () => props.highlightedId,
  (id) => {
    if (!id) {
      return;
    }
    document.getElementById('camera-' + id)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
);
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-hidden">
    <!-- Modo foco: se muestra SOLO el módulo en foco, a pantalla completa. -->
    <div v-if="focusedModule" class="flex min-h-0 flex-1 flex-col p-4">
      <CameraCard
        :module="focusedModule"
        focused
        :highlighted="false"
        :status="statuses[focusedModule.id] || 'idle'"
        :logs="logs[focusedModule.id] || []"
        :gizmo-modules="gizmoModules"
        :models="models"
        :default-model="defaultModel"
        @module-prompt="emit('module-prompt', $event)"
        @clear-logs="emit('clear-logs', $event)"
        @focus="emit('focus', $event)"
        @unfocus="emit('unfocus')"
        @answer="emit('answer', $event)"
        @remove="emit('remove', $event)"
        @change-model="emit('change-model', $event)"
      />
    </div>

    <!-- Estado vacío: no hay módulos cargados. -->
    <div
      v-else-if="modules.length === 0"
      class="flex flex-1 flex-col items-center justify-center gap-3 p-10 text-center"
    >
      <i class="fa-solid fa-camera-retro text-4xl text-sky" aria-hidden="true"></i>
      <p class="max-w-sm text-sm text-mid">
        No hay cámaras cargadas. Presioná "Agregar" en la barra lateral para
        elegir proyectos y verlos acá, cada uno con su consola.
      </p>
    </div>

    <!-- Grilla de cámaras con scroll propio. -->
    <div
      v-else
      class="grid min-h-0 flex-1 gap-4 overflow-y-auto p-4"
      :style="gridStyle"
    >
      <div v-for="module in modules" :id="'camera-' + module.id" :key="module.id" class="h-full min-h-0">
        <CameraCard
          :module="module"
          :focused="false"
          :highlighted="highlightedId === module.id"
          :status="statuses[module.id] || 'idle'"
          :logs="logs[module.id] || []"
          :gizmo-modules="gizmoModules"
          :models="models"
          :default-model="defaultModel"
          @module-prompt="emit('module-prompt', $event)"
          @clear-logs="emit('clear-logs', $event)"
          @focus="emit('focus', $event)"
          @unfocus="emit('unfocus')"
          @answer="emit('answer', $event)"
          @remove="emit('remove', $event)"
          @change-model="emit('change-model', $event)"
        />
      </div>
    </div>
  </div>
</template>

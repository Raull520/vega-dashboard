<script setup>
/**
 * ProjectGrid.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: mostrar la grilla de proyectos detectados, aplicar el filtro
 * de búsqueda y repartir los eventos de cada tarjeta hacia App.
 *
 * La grilla ocupa el alto disponible y hace scroll interno para que el header,
 * la consola principal y el resto del layout no se desplacen.
 */
import { computed } from 'vue';
import CameraCard from './CameraCard.vue';

const props = defineProps({
  projects: {
    type: Array,
    default: () => []
  },
  filter: {
    type: String,
    default: ''
  },
  statuses: {
    type: Object,
    default: () => ({})
  },
  logs: {
    type: Object,
    default: () => ({})
  },
  activeIds: {
    type: Object,
    default: () => new Set()
  },
  maxConcurrency: {
    type: Number,
    default: 2
  },
  livePreviewId: {
    type: String,
    default: null
  },
  getPreviewUrl: {
    type: Function,
    default: () => ''
  }
});

const emit = defineEmits(['toggle', 'agent-prompt', 'clear-logs', 'preview', 'update:preview-url']);

// Lista de proyectos filtrada por nombre (sin distinguir mayúsculas).
const filtered = computed(() => {
  const query = props.filter.trim().toLowerCase();
  if (!query) {
    return props.projects;
  }
  return props.projects.filter((project) => project.name.toLowerCase().includes(query));
});

// Leyenda de colores de estado (explica cada color de StatusBadge).
const LEGEND = [
  { label: 'Inactivo', dot: 'bg-sky/60' },
  { label: 'Activo', dot: 'bg-steel' },
  { label: 'Gentle-ai en ejecución', dot: 'bg-navy' },
  { label: 'Error', dot: 'bg-red-500' },
  { label: 'Detenido', dot: 'bg-sky/30' }
];

// ¿La cámara del proyecto está activa?
function isActive(projectId) {
  return props.activeIds.has(projectId);
}

// ¿Se puede activar? No, si ya se alcanzó el límite de concurrencia.
function canActivate(projectId) {
  if (props.maxConcurrency === 0) {
    return true;
  }
  if (isActive(projectId)) {
    return true;
  }
  return props.activeIds.size < props.maxConcurrency;
}
</script>

<template>
  <section class="flex flex-1 min-h-0 flex-col gap-3">
    <!-- Barra informativa: cantidad de proyectos + leyenda de estados. -->
    <div v-if="projects.length > 0" class="flex flex-wrap items-center justify-between gap-2">
      <p class="flex items-center gap-1.5 text-[11px] text-steel">
        <i class="fa-solid fa-cube text-mid" aria-hidden="true"></i>
        {{ filtered.length }} de {{ projects.length }} proyectos
      </p>
      <!-- Leyenda de colores de estado. -->
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1" title="Leyenda de estados">
        <span v-for="item in LEGEND" :key="item.label" class="flex items-center gap-1.5 text-[10px] text-steel">
          <span class="h-1.5 w-1.5 rounded-full" :class="item.dot" aria-hidden="true"></span>
          {{ item.label }}
        </span>
      </div>
    </div>

    <!-- Estado vacío amable: aún no hay proyectos o el filtro no coincide. -->
    <div
      v-if="filtered.length === 0"
      class="flex flex-1 flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-sky/70 bg-white/70 p-10 text-center"
    >
      <i
        class="fa-solid text-3xl text-sky"
        :class="projects.length === 0 ? 'fa-satellite-dish' : 'fa-magnifying-glass'"
        aria-hidden="true"
      ></i>
      <p class="max-w-md text-sm text-mid">
        {{
          projects.length === 0
            ? 'No se encontraron proyectos. Ingresá una ruta base y presioná "Escanear / Cargar".'
            : 'Ningún proyecto coincide con el filtro actual.'
        }}
      </p>
    </div>

    <!-- Grilla de tarjetas con scroll interno. -->
    <div v-else class="flex-1 min-h-0 overflow-y-auto pr-1">
      <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        <CameraCard
          v-for="project in filtered"
          :key="project.id"
          :project="project"
          :status="statuses[project.id] || 'idle'"
          :logs="logs[project.id] || []"
          :active="isActive(project.id)"
          :can-activate="canActivate(project.id)"
          :preview-url="getPreviewUrl(project)"
          :is-live-preview="livePreviewId === project.id"
          @toggle="emit('toggle', $event)"
          @agent-prompt="emit('agent-prompt', $event)"
          @clear-logs="emit('clear-logs', $event)"
          @preview="emit('preview', $event)"
          @update:preview-url="emit('update:preview-url', $event)"
        />
      </div>
    </div>
  </section>
</template>

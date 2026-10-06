<script setup>
/**
 * ModulesPanel.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: ser el panel "Módulos" del menú radial. Ya no gestiona la
 * lista de proyectos (eso quedó obsoleto): ahora es el selector de
 * "Módulos con tareas". Muestra los módulos con tareas pendientes como chips
 * elegibles y, con "Trabajar (N)", pide al bridge que arranque un worker por
 * cada módulo elegido.
 *
 * No reimplementa la consulta de tareas: delega el fetch y los chips en
 * `GizmoTaskPicker` y sólo aporta el marco (conexión + error del bridge).
 * La ruta base (el `cwd` para `gizmo:work`) la resuelve el padre (App).
 */
import GizmoTaskPicker from './GizmoTaskPicker.vue';

defineProps({
  // ¿Hay conexión con el bridge? Alimenta el punto de estado y habilita el botón.
  connected: {
    type: Boolean,
    default: false
  },
  // Último error del bridge para mostrar de forma compacta.
  lastError: {
    type: String,
    default: ''
  },
  // ¿Gizmo está ocupado con un turno de chat? Bloquea el botón de trabajo.
  busy: {
    type: Boolean,
    default: false
  },
  // Función que consulta el resumen de tareas (requerida).
  fetchTasks: {
    type: Function,
    default: null
  }
});

const emit = defineEmits(['work']);
</script>

<template>
  <div class="flex h-full flex-col overflow-hidden">
    <!-- Aviso del último error del bridge, si hubo. Único uso semántico del rojo. -->
    <p
      v-if="lastError"
      class="flex items-center gap-2 border-b border-red-300 bg-red-100 px-3 py-1.5 text-[11px] text-red-700"
      :title="lastError"
    >
      <i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
      <span class="truncate">{{ lastError }}</span>
    </p>

    <!-- Selector de módulos con tareas (chips + Trabajar). -->
    <div class="min-h-0 flex-1 overflow-y-auto p-3">
      <GizmoTaskPicker
        v-if="fetchTasks"
        :fetch-tasks="fetchTasks"
        :connected="connected"
        :busy="busy"
        @work="emit('work', $event)"
      />
    </div>
  </div>
</template>

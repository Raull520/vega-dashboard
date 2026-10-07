<script setup>
/**
 * ModulesPanel.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: ser el panel "Módulos" del menú radial. Reúne dos apartados:
 *  - "Módulos sin tareas": escanea la ruta base (el html) y abre cámaras de los
 *    módulos elegidos, sin worker de Gizmo.
 *  - "Módulos con tareas": los módulos con tareas pendientes como chips; con
 *    "Trabajar (N)" el bridge arranca un worker por cada módulo elegido.
 *
 * No reimplementa la consulta de tareas ni el escaneo: delega en
 * `GizmoTaskPicker` y `UntaskedModulesPicker` y sólo aporta el marco (conexión +
 * error del bridge). La ruta base la resuelve el padre (App).
 */
import GizmoTaskPicker from './GizmoTaskPicker.vue';
import UntaskedModulesPicker from './UntaskedModulesPicker.vue';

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
  },
  // Función que guarda/valida el token de un entorno (para el modal de reemplazo).
  saveToken: {
    type: Function,
    default: null
  },
  // Función que escanea la ruta base (para "Módulos sin tareas").
  scan: {
    type: Function,
    default: null
  },
  // Ruta base a escanear (el html de nginx).
  basePath: {
    type: String,
    default: ''
  },
  // Ids de los módulos ya cargados en la grilla.
  loadedIds: {
    type: Array,
    default: () => []
  }
});

const emit = defineEmits(['work', 'add-modules']);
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

    <!-- Dos columnas: "con tareas" a la izquierda y "sin tareas" a la derecha.
         En pantallas angostas se apilan. Cada columna scrollea por su cuenta. -->
    <div class="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3 lg:flex-row lg:overflow-hidden">
      <!-- Columna izquierda: módulos con tareas de Gizmo (chips + Trabajar). -->
      <div class="min-h-0 lg:flex-1 lg:overflow-y-auto">
        <GizmoTaskPicker
          v-if="fetchTasks"
          :fetch-tasks="fetchTasks"
          :connected="connected"
          :busy="busy"
          @work="emit('work', $event)"
        />
      </div>

      <!-- Columna derecha: módulos sin tareas (escanea el html y abre cámaras). -->
      <div class="min-h-0 lg:flex-1 lg:overflow-y-auto">
        <UntaskedModulesPicker
          v-if="scan"
          :scan="scan"
          :base-path="basePath"
          :loaded-ids="loadedIds"
          :connected="connected"
          @add="emit('add-modules', $event)"
        />
      </div>
    </div>
  </div>
</template>

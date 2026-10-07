<script setup>
/**
 * ModulesPanel.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: ser el panel "Módulos" del menú radial. Reúne dos apartados:
 *  - "Módulos sin tareas": escanea la ruta base (el html) y abre proyectos de los
 *    módulos elegidos, sin worker de Gizmo.
 *  - "Módulos con tareas": los módulos con tareas pendientes como chips; con
 *    "Trabajar (N)" el bridge arranca un worker por cada módulo elegido.
 *
 * Además aporta el marco (conexión + error del bridge) y el SELECTOR DE
 * CONCURRENCIA (cuántos procesos `opencode` corren a la vez; el resto espera en
 * cola FIFO). Mantiene el estado de selección de AMBOS apartados para bloquear
 * el mismo módulo de un lado y del otro: un módulo ya cargado, o ya elegido en
 * un apartado, no se puede volver a elegir en el otro.
 *
 * No reimplementa la consulta de tareas ni el escaneo: delega en
 * `GizmoTaskPicker` y `UntaskedModulesPicker`. La ruta base la resuelve el
 * padre (App).
 */
import { ref } from 'vue';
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
  // Claves normalizadas (id y nombre) de los módulos ya cargados en la grilla.
  loadedKeys: {
    type: Array,
    default: () => []
  },
  // Límite actual de procesos simultáneos (0 = sin límite).
  maxConcurrency: {
    type: Number,
    default: 3
  }
});

const emit = defineEmits(['work', 'add-modules', 'change-concurrency']);

// Opciones del selector de concurrencia. `value` es lo que entiende el bridge
// (0 = sin límite); `label` es lo que ve el usuario.
const CONCURRENCY_OPTIONS = [
  { value: 1, label: '1' },
  { value: 2, label: '2' },
  { value: 3, label: '3' },
  { value: 0, label: '∞' }
];

// Selección de cada apartado, como claves normalizadas. Cada picker avisa las
// suyas; con eso armamos la lista de bloqueos del OTRO apartado.
const taskSelection = ref([]);
const untaskedSelection = ref([]);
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

    <!-- Selector de concurrencia: cuántos procesos corren a la vez; el resto
         espera en cola FIFO. Bajar a 1 serializa el trabajo (útil en PCs
         modestas); ∞ quita el límite. -->
    <div class="flex shrink-0 items-center justify-between gap-2 border-b border-sky/50 bg-white px-3 py-1.5">
      <span class="flex items-center gap-1.5 text-[11px] font-semibold text-night">
        <i class="fa-solid fa-gauge-high text-steel" aria-hidden="true"></i>
        Concurrencia
        <span class="font-normal text-sky">· procesos a la vez</span>
      </span>
      <div class="flex items-center gap-0.5 rounded-md border border-sky/60 bg-ice/50 p-0.5">
        <button
          v-for="opt in CONCURRENCY_OPTIONS"
          :key="opt.value"
          type="button"
          class="min-w-[26px] rounded px-1.5 py-0.5 text-[11px] font-semibold transition"
          :class="maxConcurrency === opt.value ? 'bg-navy text-white' : 'text-mid hover:bg-white'"
          :title="opt.value === 0 ? 'Sin límite' : `${opt.value} proceso(s) a la vez`"
          :aria-pressed="maxConcurrency === opt.value"
          @click="emit('change-concurrency', opt.value)"
        >
          {{ opt.label }}
        </button>
      </div>
    </div>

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
          :save-token="saveToken"
          :loaded-keys="loadedKeys"
          :blocked-keys="untaskedSelection"
          @work="emit('work', $event)"
          @selection-change="taskSelection = $event"
        />
      </div>

      <!-- Columna derecha: módulos sin tareas (escanea el html y abre proyectos). -->
      <div class="min-h-0 lg:flex-1 lg:overflow-y-auto">
        <UntaskedModulesPicker
          v-if="scan"
          :scan="scan"
          :base-path="basePath"
          :loaded-keys="loadedKeys"
          :blocked-keys="taskSelection"
          :connected="connected"
          @add="emit('add-modules', $event)"
          @selection-change="untaskedSelection = $event"
        />
      </div>
    </div>
  </div>
</template>

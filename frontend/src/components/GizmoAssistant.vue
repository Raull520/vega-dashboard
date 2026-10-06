<script setup>
/**
 * GizmoAssistant.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: mostrar un botón flotante y arrastrable con el avatar de
 * Gizmo. El botón muestra la cantidad de tareas pendientes de Acme y, al
 * hacer click (sin arrastrar), abre un panel con el desglose por entorno y
 * módulo.
 *
 * El componente NO conoce el bridge: recibe una función `fetchTasks` que le
 * devuelve el resumen. Así se mantiene desacoplado y testeable.
 *
 * Arrastre con eventos de puntero, por lo que funciona con mouse y con touch.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import GizmoWork from './GizmoWork.vue';

const props = defineProps({
  // Función que consulta el resumen de tareas de Gizmo (requerida).
  fetchTasks: {
    type: Function,
    required: true
  },
  // Mapa projectId -> último estado de trabajo de Gizmo (informativo).
  gizmoModules: {
    type: Object,
    default: () => ({})
  },
  // Lista de trabajos de Gizmo listos para mostrar (`{ projectId, name, state... }`).
  workItems: {
    type: Array,
    default: () => []
  },
  // ¿Hay conexión con el bridge? Habilita el botón de poner a trabajar.
  connected: {
    type: Boolean,
    default: false
  }
});

const emit = defineEmits(['work', 'answer', 'stop']);

// Clave de localStorage donde se guarda la posición del botón.
const POS_KEY = 'vega:gizmoPos';
// Umbral en píxeles a partir del cual consideramos que hubo arrastre.
const DRAG_THRESHOLD = 4;
// Ancho del panel en píxeles (coincide con la clase w-80 de Tailwind).
const PANEL_WIDTH = 320;
// Separación entre el botón y el panel.
const PANEL_GAP = 12;

/** Posición por defecto: esquina inferior derecha de la ventana. */
function defaultPos() {
  if (typeof window === 'undefined') {
    return { x: 24, y: 24 };
  }
  return { x: window.innerWidth - 88, y: window.innerHeight - 132 };
}

/** Acota una posición para que el botón quede dentro de la ventana. */
function clampPos(position) {
  if (typeof window === 'undefined') {
    return position;
  }
  return {
    x: Math.min(Math.max(position.x, 8), window.innerWidth - 64),
    y: Math.min(Math.max(position.y, 8), window.innerHeight - 64)
  };
}

/** Lee la posición guardada del botón (best-effort). */
function loadPos() {
  try {
    const raw = localStorage.getItem(POS_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && Number.isFinite(parsed.x) && Number.isFinite(parsed.y)) {
      return parsed;
    }
  } catch {
    // Persistencia best-effort.
  }
  return defaultPos();
}

const pos = ref(clampPos(loadPos()));
const open = ref(false);
const data = ref(null);
const loading = ref(false);
const error = ref(null);
// ¿Está desplegada la sección "Trabajar tareas" dentro del panel?
const showWork = ref(false);

// Cantidad de trabajos activos (en cola, trabajando o esperando decisión).
const activeWorkCount = computed(
  () => props.workItems.filter((item) => ['queued', 'working', 'awaiting'].includes(item.state)).length
);

// Elemento del panel y su alto medido, para anclarlo arriba o abajo del botón.
const panelRef = ref(null);
const panelHeight = ref(360);

// Estado interno del arrastre (no reactivo).
let dragState = null;

/** Consulta las tareas y guarda el resultado o el error. */
async function refresh() {
  loading.value = true;
  error.value = null;
  try {
    const res = await props.fetchTasks();
    data.value = res || null;
    if (!res?.ok) {
      error.value = res?.error || 'No se pudo consultar Gizmo';
    }
  } catch (err) {
    data.value = null;
    error.value = err?.message || 'No se pudo consultar Gizmo';
  } finally {
    loading.value = false;
  }
}

/** Guarda la posición del botón (best-effort). */
function persistPos() {
  try {
    localStorage.setItem(POS_KEY, JSON.stringify(pos.value));
  } catch {
    // Persistencia best-effort.
  }
}

/** Inicia el arrastre: recuerda el puntero y la posición de origen. */
function onPointerDown(event) {
  dragState = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    originX: pos.value.x,
    originY: pos.value.y,
    dragging: false
  };
  try {
    event.currentTarget.setPointerCapture?.(event.pointerId);
  } catch {
    // Si el navegador no soporta la captura, el arrastre sigue funcionando
    // mientras el puntero permanezca sobre el botón.
  }
}

/** Mueve el botón mientras se arrastra; marca si superó el umbral. */
function onPointerMove(event) {
  if (!dragState || event.pointerId !== dragState.pointerId) {
    return;
  }
  const dx = event.clientX - dragState.startX;
  const dy = event.clientY - dragState.startY;
  if (!dragState.dragging && Math.hypot(dx, dy) > DRAG_THRESHOLD) {
    dragState.dragging = true;
  }
  if (dragState.dragging) {
    pos.value = clampPos({ x: dragState.originX + dx, y: dragState.originY + dy });
  }
}

/** Termina el arrastre: si no hubo movimiento, alterna el panel. */
function onPointerUp(event) {
  if (!dragState || event.pointerId !== dragState.pointerId) {
    return;
  }
  const wasDrag = dragState.dragging;
  dragState = null;
  if (!wasDrag) {
    open.value = !open.value;
  }
  persistPos();
}

/** Cancela el arrastre (ej. pérdida del puntero) sin alternar el panel. */
function onPointerCancel() {
  dragState = null;
  persistPos();
}

/** Reacota el botón cuando cambia el tamaño de la ventana. */
function onResize() {
  pos.value = clampPos(pos.value);
}

// Al abrir el panel, medimos su alto real para ubicarlo arriba o abajo.
watch(open, async (isOpen) => {
  if (isOpen) {
    await nextTick();
    if (panelRef.value) {
      panelHeight.value = panelRef.value.offsetHeight;
    }
  }
});

// Al desplegar/plegar la sección de trabajo, el panel cambia de alto: lo
// volvemos a medir para que siga quedando bien anclado en la pantalla.
watch(showWork, async () => {
  await nextTick();
  if (panelRef.value) {
    panelHeight.value = panelRef.value.offsetHeight;
  }
});

/** Estilo del panel: arriba del botón si hay lugar, si no abajo; `left` acotado. */
const panelStyle = computed(() => {
  const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 800;
  const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1000;

  const above = pos.value.y - panelHeight.value - PANEL_GAP;
  const below = pos.value.y + 64 + PANEL_GAP;
  const top = above >= 8
    ? above
    : Math.min(below, Math.max(viewportHeight - panelHeight.value - 8, 8));

  const left = Math.min(
    Math.max(pos.value.x + 32 - PANEL_WIDTH / 2, 8),
    Math.max(viewportWidth - PANEL_WIDTH - 8, 8)
  );

  return {
    left: `${left}px`,
    top: `${Math.max(top, 8)}px`,
    width: `${PANEL_WIDTH}px`
  };
});

/** Formatea el instante de actualización como HH:MM. */
function formatTime(timestamp) {
  if (!timestamp) {
    return '';
  }
  return new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

onMounted(() => {
  window.addEventListener('resize', onResize);
  refresh();
});

onBeforeUnmount(() => {
  window.removeEventListener('resize', onResize);
});
</script>

<template>
  <!-- Botón flotante arrastrable con el avatar de Gizmo. -->
  <button
    type="button"
    class="fixed z-50 flex h-16 w-16 touch-none select-none items-center justify-center rounded-full border border-sky/70 bg-white shadow-lg transition hover:bg-ice active:scale-[0.97]"
    :style="{ left: `${pos.x}px`, top: `${pos.y}px` }"
    title="Tareas pendientes de Gizmo"
    aria-label="Abrir el panel de tareas pendientes de Gizmo"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerCancel"
  >
    <img src="/gizmo.png" alt="Gizmo" class="h-11 w-11 object-contain" draggable="false" />
    <!-- Insignia con el total de tareas pendientes. -->
    <span
      v-if="data?.total > 0"
      class="absolute -right-1 -top-1 flex min-w-[1.25rem] items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] font-bold text-white"
      :class="data?.failedTesting > 0 ? 'bg-red-600' : 'bg-navy'"
    >
      {{ data.total }}
    </span>
  </button>

  <!-- Panel de detalle, anclado cerca del botón. -->
  <div
    v-if="open"
    ref="panelRef"
    class="fixed z-50 max-h-[80vh] overflow-y-auto rounded-xl border border-sky/70 bg-white shadow-xl"
    :style="panelStyle"
  >
    <!-- Encabezado. -->
    <header class="flex items-center justify-between border-b border-sky/60 px-3 py-2">
      <div class="flex items-center gap-2">
        <img src="/gizmo.png" alt="" class="h-5 w-5 object-contain" aria-hidden="true" />
        <h2 class="text-sm font-bold text-night">Gizmo</h2>
      </div>
      <button
        type="button"
        class="rounded-md p-1 text-steel transition hover:bg-ice/60 hover:text-navy"
        title="Cerrar"
        aria-label="Cerrar el panel de Gizmo"
        @click="open = false"
      >
        <i class="fa-solid fa-xmark" aria-hidden="true"></i>
      </button>
    </header>

    <div class="space-y-3 px-3 py-3">
      <!-- Línea principal con el total. -->
      <p v-if="loading && !data" class="text-xs text-steel">Consultando tareas...</p>
      <p v-else-if="data?.ok" class="text-sm font-semibold text-night">
        <template v-if="data.total > 0">Te faltan {{ data.total }} tareas</template>
        <template v-else>No tienes tareas pendientes</template>
      </p>

      <!-- Error general (sin datos). -->
      <p v-if="error" class="flex items-start gap-2 text-xs text-red-700">
        <i class="fa-solid fa-triangle-exclamation mt-0.5" aria-hidden="true"></i>
        <span>{{ error }}</span>
      </p>

      <!-- Desglose por entorno. -->
      <div v-if="data?.environments?.length" class="space-y-3">
        <section
          v-for="env in data.environments"
          :key="env.name"
          class="rounded-lg border border-sky/60 bg-mist p-2.5"
        >
          <div class="flex items-center justify-between">
            <span class="text-xs font-bold uppercase tracking-wide text-navy">{{ env.name }}</span>
            <span
              v-if="env.ok"
              class="rounded-full bg-ice/70 px-2 py-0.5 text-[11px] font-semibold text-navy"
            >
              {{ env.count }}
            </span>
          </div>

          <!-- Entorno con error. -->
          <p v-if="!env.ok" class="mt-1.5 text-xs text-red-700">{{ env.error }}</p>

          <template v-else>
            <span
              v-if="env.failedTesting > 0"
              class="mt-1.5 inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-semibold text-red-700"
            >
              <i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i>
              FAILED_TESTING {{ env.failedTesting }}
            </span>

            <ul v-if="env.modules?.length" class="mt-2 space-y-1">
              <li
                v-for="module in env.modules"
                :key="module.name"
                class="flex items-center justify-between gap-2 text-xs text-night"
              >
                <span class="min-w-0 truncate">{{ module.name }}</span>
                <span class="shrink-0 font-semibold text-steel">{{ module.count }}</span>
              </li>
            </ul>
          </template>
        </section>
      </div>

      <!-- Botón principal para poner módulos a trabajar con Gizmo. -->
      <button
        type="button"
        class="flex w-full items-center justify-center gap-2 rounded-md border px-3 py-2 text-xs font-semibold transition"
        :class="showWork
          ? 'border-mid bg-mid text-white'
          : 'border-navy bg-navy text-white hover:border-mid hover:bg-mid'"
        :aria-expanded="showWork"
        @click="showWork = !showWork"
      >
        <i class="fa-solid fa-briefcase" aria-hidden="true"></i>
        Trabajar tareas
        <span
          v-if="activeWorkCount > 0"
          class="rounded-full bg-white/25 px-1.5 py-0.5 text-[10px] font-bold"
        >
          {{ activeWorkCount }}
        </span>
      </button>

      <!-- Sección de trabajo: elegir módulos y seguir su progreso. -->
      <GizmoWork
        v-if="showWork"
        :data="data"
        :work-items="workItems"
        :connected="connected"
        @work="emit('work', $event)"
        @answer="emit('answer', $event)"
        @stop="emit('stop', $event)"
      />
    </div>

    <!-- Pie: hora de actualización + botón de refresco. -->
    <footer class="flex items-center justify-between border-t border-sky/60 px-3 py-2">
      <span class="text-[11px] text-steel">
        <template v-if="data?.generatedAt">Actualizado {{ formatTime(data.generatedAt) }}</template>
      </span>
      <button
        type="button"
        class="rounded-md p-1 text-steel transition hover:bg-ice/60 hover:text-navy"
        title="Actualizar tareas"
        aria-label="Actualizar las tareas de Gizmo"
        :disabled="loading"
        @click="refresh"
      >
        <i class="fa-solid fa-arrows-rotate" :class="{ 'animate-spin': loading }" aria-hidden="true"></i>
      </button>
    </footer>
  </div>
</template>

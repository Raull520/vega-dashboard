<script setup>
/**
 * GizmoAssistant.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: mostrar un botón flotante y arrastrable con el avatar de
 * Gizmo. El botón muestra la cantidad de tareas pendientes de Acme y, al
 * hacer click (sin arrastrar), alterna (comprime/estira) la consola principal
 * con el objetivo Gizmo.
 *
 * El componente NO conoce el bridge: recibe una función `fetchTasks` que le
 * devuelve el resumen. Así se mantiene desacoplado y testeable.
 *
 * Arrastre con eventos de puntero, por lo que funciona con mouse y con touch.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';

const props = defineProps({
  // Función que consulta el resumen de tareas de Gizmo (requerida).
  fetchTasks: {
    type: Function,
    required: true
  },
  // ¿Hay conexión con el bridge? (informativo para el estado del botón).
  connected: {
    type: Boolean,
    default: false
  },
  // ¿Está abierto el panel flotante de chat? Lo controla el padre (App).
  open: {
    type: Boolean,
    default: false
  }
});

const emit = defineEmits(['toggle-console']);

// Clave de localStorage donde se guarda la posición del botón.
const POS_KEY = 'vega:gizmoPos';
// Umbral en píxeles a partir del cual consideramos que hubo arrastre.
const DRAG_THRESHOLD = 4;
// Tamaño del botón y margen contra el borde de la ventana.
const BUTTON_SIZE = 64;
const EDGE_MARGIN = 16;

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

/** Tamaño actual de la ventana (con respaldo si no hay `window`). */
function readViewport() {
  if (typeof window === 'undefined') {
    return { w: 1280, h: 800 };
  }
  return { w: window.innerWidth, h: window.innerHeight };
}

const pos = ref(clampPos(loadPos()));
// Tamaño de la ventana; se actualiza al redimensionar y alimenta el panel.
const viewport = ref(readViewport());
// Resumen de tareas: solo se usa para la insignia (total / FAILED_TESTING).
const data = ref(null);

// Estado interno del arrastre (no reactivo).
let dragState = null;

/** Consulta las tareas y guarda el resumen (best-effort). */
async function refresh() {
  try {
    const res = await props.fetchTasks();
    data.value = res?.ok ? res : null;
  } catch {
    data.value = null;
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

/** Pega el botón a la esquina MÁS CERCANA (margen fijo) al abrir el panel. */
function snapToNearestCorner() {
  const vp = viewport.value;
  const centerX = pos.value.x + BUTTON_SIZE / 2;
  const centerY = pos.value.y + BUTTON_SIZE / 2;
  const x = centerX < vp.w / 2 ? EDGE_MARGIN : vp.w - BUTTON_SIZE - EDGE_MARGIN;
  const y = centerY < vp.h / 2 ? EDGE_MARGIN : vp.h - BUTTON_SIZE - EDGE_MARGIN;
  pos.value = clampPos({ x, y });
  persistPos();
}

// Al abrir el panel, pegamos el botón a la esquina más cercana.
watch(
  () => props.open,
  (open) => {
    if (open) {
      snapToNearestCorner();
    }
  }
);

// Alto de la barra de control superior: el panel no la tapa.
const TOP_BAR_OFFSET = 72;

// El panel flotante ocupa TODO el ancho disponible (con un margen a los
// costados) y se ancla arriba o abajo del botón, llenando el alto restante sin
// taparlo. Así el compositor tiene espacio de sobra para escribir.
const panelStyle = computed(() => {
  const vp = viewport.value;
  const width = Math.max(vp.w - 2 * EDGE_MARGIN, 280);
  const isBottom = pos.value.y + BUTTON_SIZE / 2 > vp.h / 2;
  const top = isBottom ? TOP_BAR_OFFSET : pos.value.y + BUTTON_SIZE + EDGE_MARGIN;
  const bottom = isBottom ? vp.h - pos.value.y + EDGE_MARGIN : EDGE_MARGIN;
  return {
    left: `${EDGE_MARGIN}px`,
    width: `${width}px`,
    top: `${top}px`,
    bottom: `${bottom}px`
  };
});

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

/** Termina el arrastre: si no hubo movimiento, alterna la consola. */
function onPointerUp(event) {
  if (!dragState || event.pointerId !== dragState.pointerId) {
    return;
  }
  const wasDrag = dragState.dragging;
  dragState = null;
  if (!wasDrag) {
    emit('toggle-console');
  }
  persistPos();
}

/** Cancela el arrastre (ej. pérdida del puntero) sin alternar la consola. */
function onPointerCancel() {
  dragState = null;
  persistPos();
}

/** Reacota el botón y el panel cuando cambia el tamaño de la ventana. */
function onResize() {
  viewport.value = readViewport();
  pos.value = clampPos(pos.value);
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
  <!-- Panel flotante de chat anclado junto al botón (solo cuando está abierto).
       Crece hacia adentro de la ventana para no tapar el botón. -->
  <section
    v-if="open"
    class="fixed z-40 flex flex-col overflow-hidden rounded-xl border border-sky/60 bg-white shadow-2xl"
    :style="panelStyle"
    role="dialog"
    aria-label="Chat de Gizmo"
  >
    <header class="flex shrink-0 items-center gap-2 border-b border-sky/50 px-3 py-2">
      <img src="/gizmo.png" alt="Gizmo" class="h-7 w-7 object-contain" draggable="false" />
      <span class="flex-1 text-sm font-semibold text-night">Gizmo</span>
      <button
        type="button"
        class="rounded-md p-1 text-steel transition hover:bg-ice hover:text-navy"
        title="Cerrar el chat de Gizmo"
        aria-label="Cerrar el chat de Gizmo"
        @click="emit('toggle-console')"
      >
        <i class="fa-solid fa-xmark" aria-hidden="true"></i>
      </button>
    </header>
    <!-- Cuerpo del panel: lo aporta el padre (MainConsole). -->
    <div class="min-h-0 flex-1 overflow-hidden">
      <slot />
    </div>
  </section>

  <!-- Botón flotante arrastrable con el avatar de Gizmo. -->
  <button
    type="button"
    class="fixed z-50 flex h-16 w-16 touch-none select-none items-center justify-center rounded-full border border-sky/70 bg-white shadow-lg transition hover:bg-ice active:scale-[0.97]"
    :style="{ left: `${pos.x}px`, top: `${pos.y}px` }"
    title="Abrir o cerrar el chat de Gizmo"
    aria-label="Abrir o cerrar el chat de Gizmo"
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
</template>

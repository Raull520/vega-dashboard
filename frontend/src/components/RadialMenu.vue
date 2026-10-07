<script setup>
/**
 * RadialMenu.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: ser el botón flotante principal del dashboard y su menú.
 * El botón central (avatar de Gizmo) se puede arrastrar; al soltarlo sin
 * arrastrar despliega una fila horizontal de cuatro funciones satélite hacia el
 * interior de la pantalla, y mantiene activo un solo panel a la vez.
 *
 * Reutiliza la matemática de arrastre/pegado que tenía GizmoAssistant.vue
 * (misma clave de localStorage, mismo umbral, mismo clamp), por lo que la
 * posición del botón se conserva al recargar.
 *
 * El componente NO conoce el bridge: sólo emite eventos y muestra, en su slot,
 * el contenido del panel activo.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';

const props = defineProps({
  // ¿Está desplegado el menú (satélites visibles)?
  open: {
    type: Boolean,
    default: false
  },
  // Id del panel activo ('modules' | 'chat' | 'consumption' | 'norms' | null).
  activePanel: {
    type: String,
    default: null
  }
});

const emit = defineEmits(['toggle', 'select-panel', 'close-panel']);

// Clave de localStorage donde se guarda la posición del botón.
const POS_KEY = 'vega:gizmoPos';
// Umbral en píxeles a partir del cual consideramos que hubo arrastre.
const DRAG_THRESHOLD = 4;
// Tamaño del botón principal y margen contra el borde de la ventana.
const BUTTON_SIZE = 64;
const EDGE_MARGIN = 16;
// Tamaño de cada satélite, separación entre ellos y con el botón principal.
const SAT_SIZE = 44;
const SAT_GAP = 8;
const ROW_GAP = 10;
// Margen con el que acotamos la fila para que quede dentro de la ventana.
const SAT_MARGIN = 8;
// Separación entre el botón/fila y el panel abierto: el panel queda pegado a
// los botones, sin el hueco grande que dejaba el abanico anterior.
const PANEL_GAP = 12;

// Definición de los cuatro satélites: id, etiqueta en español e icono.
const PANELS = [
  { id: 'modules', label: 'Módulos', icon: 'fa-cubes' },
  { id: 'chat', label: 'Chat Principal', icon: 'fa-comments' },
  { id: 'consumption', label: 'Monitoreo de Consumo', icon: 'fa-gauge-high' },
  { id: 'norms', label: 'Normativas', icon: 'fa-scroll' }
];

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

/** Acota una coordenada para que un satélite quede dentro de la ventana. */
function clampSat(value, limit) {
  return Math.min(Math.max(value, SAT_MARGIN), limit - SAT_SIZE - SAT_MARGIN);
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
// Tamaño de la ventana; se actualiza al redimensionar y alimenta el menú.
const viewport = ref(readViewport());

// Estado interno del arrastre (no reactivo).
let dragState = null;

/** Guarda la posición del botón (best-effort). */
function persistPos() {
  try {
    localStorage.setItem(POS_KEY, JSON.stringify(pos.value));
  } catch {
    // Persistencia best-effort.
  }
}

/** Pega el botón a la esquina MÁS CERCANA (margen fijo) al abrir el menú. */
function snapToNearestCorner() {
  const vp = viewport.value;
  const centerX = pos.value.x + BUTTON_SIZE / 2;
  const centerY = pos.value.y + BUTTON_SIZE / 2;
  const x = centerX < vp.w / 2 ? EDGE_MARGIN : vp.w - BUTTON_SIZE - EDGE_MARGIN;
  const y = centerY < vp.h / 2 ? EDGE_MARGIN : vp.h - BUTTON_SIZE - EDGE_MARGIN;
  pos.value = clampPos({ x, y });
  persistPos();
}

// Al abrir el menú, pegamos el botón a la esquina más cercana.
watch(
  () => props.open,
  (open) => {
    if (open) {
      snapToNearestCorner();
    }
  }
);

// Alto de la barra de control superior: ya no existe, así que el panel arranca
// directamente debajo/encima del botón con una separación mínima.

// El panel flotante ocupa casi todo el ancho (con margen a los costados) y se
// ancla arriba o abajo del botón, dejando sólo PANEL_GAP para que quede pegado a
// los botones sin taparlos.
const panelStyle = computed(() => {
  const vp = viewport.value;
  const width = Math.max(vp.w - 2 * EDGE_MARGIN, 280);
  const isBottom = pos.value.y + BUTTON_SIZE / 2 > vp.h / 2;
  const top = isBottom ? EDGE_MARGIN : pos.value.y + BUTTON_SIZE + PANEL_GAP;
  const bottom = isBottom ? vp.h - pos.value.y + PANEL_GAP : EDGE_MARGIN;
  return {
    left: `${EDGE_MARGIN}px`,
    width: `${width}px`,
    top: `${top}px`,
    bottom: `${bottom}px`
  };
});

// Satélites: una fila HORIZONTAL pegada al botón principal, orientada hacia el
// interior de la pantalla (a la izquierda si el botón está a la derecha, y
// viceversa). La fila se acota para entrar completa en la ventana y queda a la
// misma altura que el botón.
const satellites = computed(() => {
  const vp = viewport.value;
  const totalW = PANELS.length * SAT_SIZE + (PANELS.length - 1) * SAT_GAP;
  const cx = pos.value.x + BUTTON_SIZE / 2;
  const onRight = cx > vp.w / 2;
  const rawStart = onRight
    ? pos.value.x - ROW_GAP - totalW
    : pos.value.x + BUTTON_SIZE + ROW_GAP;
  const maxStart = Math.max(SAT_MARGIN, vp.w - SAT_MARGIN - totalW);
  const startX = Math.min(Math.max(rawStart, SAT_MARGIN), maxStart);
  const rowY = clampSat(pos.value.y + (BUTTON_SIZE - SAT_SIZE) / 2, vp.h);
  return PANELS.map((panel, index) => ({
    ...panel,
    x: startX + index * (SAT_SIZE + SAT_GAP),
    y: rowY
  }));
});

// Información del panel activo (para la cabecera del panel).
const active = computed(
  () => PANELS.find((panel) => panel.id === props.activePanel) || null
);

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

/** Termina el arrastre: si no hubo movimiento, alterna el menú. */
function onPointerUp(event) {
  if (!dragState || event.pointerId !== dragState.pointerId) {
    return;
  }
  const wasDrag = dragState.dragging;
  dragState = null;
  if (!wasDrag) {
    emit('toggle');
  }
  persistPos();
}

/** Cancela el arrastre (ej. pérdida del puntero) sin alternar el menú. */
function onPointerCancel() {
  dragState = null;
  persistPos();
}

/**
 * Activa un satélite. Si ya estaba activo, lo cierra; si no, se convierte en el
 * único panel activo (el padre es el dueño del estado).
 */
function onSatelliteClick(id) {
  if (props.activePanel === id) {
    emit('close-panel');
  } else {
    emit('select-panel', id);
  }
}

/** Reacota el botón, los satélites y el panel al redimensionar la ventana. */
function onResize() {
  viewport.value = readViewport();
  pos.value = clampPos(pos.value);
}

onMounted(() => {
  window.addEventListener('resize', onResize);
});

onBeforeUnmount(() => {
  window.removeEventListener('resize', onResize);
});
</script>

<template>
  <!-- Todo el menú radial (panel + satélites + botón) se teletransporta al body
       para que sus z-index compitan en el mismo nivel que los popovers
       (p. ej. el selector de IA) y queden SIEMPRE por encima. -->
  <Teleport to="body">
  <!-- Panel flotante del satélite activo (sólo cuando el menú está abierto y
       hay un panel elegido). Crece hacia adentro de la ventana para no tapar el
       botón ni el abanico de satélites. -->
  <section
    v-if="open && active"
    class="fixed z-40 flex flex-col overflow-hidden rounded-xl border border-sky/60 bg-white shadow-2xl"
    :style="panelStyle"
    role="dialog"
    :aria-label="active.label"
  >
    <header class="flex shrink-0 items-center gap-2 border-b border-sky/50 px-3 py-2">
      <i class="fa-solid text-sm text-steel" :class="active.icon" aria-hidden="true"></i>
      <span class="flex-1 text-sm font-semibold text-night">{{ active.label }}</span>
      <button
        type="button"
        class="rounded-md p-1 text-steel transition hover:bg-ice hover:text-navy"
        title="Cerrar el panel"
        aria-label="Cerrar el panel"
        @click="emit('close-panel')"
      >
        <i class="fa-solid fa-xmark" aria-hidden="true"></i>
      </button>
    </header>
    <!-- Cuerpo del panel: lo aporta el padre (ModulesPanel / MainConsole / ...). -->
    <div class="min-h-0 flex-1 overflow-hidden">
      <slot />
    </div>
  </section>

  <!-- Satélites: fila horizontal de iconos pegada al botón principal. Sólo
       visibles con el menú abierto. El activo va resaltado; el resto, atenuado
       y más chico. -->
  <button
    v-for="sat in (open ? satellites : [])"
    :key="sat.id"
    type="button"
    class="fixed z-[100] flex items-center justify-center rounded-full border transition"
    :class="
      activePanel === sat.id
        ? 'border-navy bg-navy text-white ring-2 ring-steel'
        : 'scale-90 border-sky/60 bg-white/80 text-navy opacity-70 hover:bg-ice hover:opacity-100'
    "
    :style="{
      left: `${sat.x}px`,
      top: `${sat.y}px`,
      width: `${SAT_SIZE}px`,
      height: `${SAT_SIZE}px`
    }"
    :title="sat.label"
    :aria-label="sat.label"
    :aria-pressed="activePanel === sat.id"
    @click="onSatelliteClick(sat.id)"
  >
    <i class="fa-solid" :class="sat.icon" aria-hidden="true"></i>
  </button>

  <!-- Botón principal arrastrable con el avatar de Gizmo. Sin badge, sin estado
       de conexión y sin error: eso vive sólo dentro del panel Módulos. -->
  <button
    type="button"
    class="fixed z-[100] flex h-16 w-16 touch-none select-none items-center justify-center rounded-full border border-sky/70 bg-white shadow-lg transition hover:bg-ice active:scale-[0.97]"
    :style="{ left: `${pos.x}px`, top: `${pos.y}px` }"
    :title="open ? 'Cerrar el menú' : 'Abrir el menú'"
    :aria-label="open ? 'Cerrar el menú' : 'Abrir el menú'"
    :aria-expanded="open"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerCancel"
  >
    <img src="/gizmo.png" alt="Gizmo" class="h-11 w-11 object-contain" draggable="false" />
  </button>
  </Teleport>
</template>

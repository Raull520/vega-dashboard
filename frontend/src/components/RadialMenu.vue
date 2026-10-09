<script setup>
/**
 * RadialMenu.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: ser el botón flotante principal del dashboard y su menú.
 * El botón central (avatar de Gizmo) se puede arrastrar; al soltarlo sin
 * arrastrar despliega una fila horizontal de satélites hacia el
 * interior de la pantalla, y mantiene activo un solo panel a la vez.
 *
 * Reutiliza la matemática de arrastre/pegado del anterior botón flotante
 * (misma clave de localStorage, mismo umbral, mismo clamp), por lo que la
 * posición del botón se conserva al recargar.
 *
 * El componente NO conoce el bridge: sólo emite eventos y muestra, en su slot,
 * el contenido del panel activo.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useTheme } from '../composables/useTheme.js';

const props = defineProps({
  // ¿Está desplegado el menú (satélites visibles)?
  open: {
    type: Boolean,
    default: false
  },
  // Id del panel activo ('modules' | 'tasks' | 'chat' | 'consumption' |
  // 'subagents' | 'services' | 'visual' | null).
  activePanel: {
    type: String,
    default: null
  },
  // Función que consulta el resumen de tareas de Gizmo (para la insignia y los
  // avisos de tareas nuevas). Si no se pasa, esas funciones quedan apagadas.
  fetchTasks: {
    type: Function,
    default: null
  },
  // ¿El panel activo se dibuja FUERA de este componente (overlay grande propio)?
  // En ese caso el menú NO muestra su caja flotante chica: el panel ya se
  // renderiza como overlay de nivel superior en App.vue. Los satélites siguen
  // visibles y el botón sigue funcionando.
  overlayPanel: {
    type: Boolean,
    default: false
  }
});

const emit = defineEmits(['toggle', 'select-panel', 'close-panel']);

// Tema activo (store compartido). En modo OSCURO usamos el avatar invertido de
// Gizmo; en claro, el normal. Aplica SOLO al modo oscuro, no a la paleta.
const { mode } = useTheme();
const gizmoAvatar = computed(() =>
  mode.value === 'dark' ? '/gizmo-invertido.png' : '/gizmo.png'
);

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

// Definición de los satélites: id, etiqueta en español e icono. El ORDEN del
// array es el orden de los botones en la fila.
const PANELS = [
  { id: 'modules', label: 'Módulos', icon: 'fa-cubes' },
  { id: 'chat', label: 'Chat Principal', icon: 'fa-comments' },
  { id: 'subagents', label: 'Subagentes', icon: 'fa-robot' },
  { id: 'tasks', label: 'Gestor de tareas', icon: 'fa-list-check' },
  { id: 'consumption', label: 'Monitoreo de Consumo', icon: 'fa-gauge-high' },
  { id: 'services', label: 'Servicios', icon: 'fa-satellite-dish' },
  { id: 'visual', label: 'Configuración visual', icon: 'fa-palette' }
];

// Cadencia del sondeo de tareas: 5 minutos por defecto, ajustable con
// localStorage['vega:taskPollMs'] (en milisegundos; mínimo 1 s).
const TASK_POLL_MS = (() => {
  try {
    const raw = Number(localStorage.getItem('vega:taskPollMs'));
    return Number.isFinite(raw) && raw >= 1000 ? raw : 5 * 60 * 1000;
  } catch {
    return 5 * 60 * 1000;
  }
})();
// Cuánto dura cada aviso (globo de cómic) antes de irse solo.
const TOAST_MS = 5000;
// Máximo de avisos apilados a la vez.
const MAX_TOASTS = 4;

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

// Resumen de tareas para la insignia: total (suma de DEMO+APP) y cuántas están
// en FAILED_TESTING (define el color: rojo solo si hay alguna fallada).
const taskSummary = ref(null);
// Avisos efímeros de tareas nuevas/devueltas (solo estéticos, no interactivos).
const toasts = ref([]);
// Índice de tareas visto en el último sondeo (clave `ENTORNO|id`), para detectar
// novedades. `null` = todavía no hay línea base.
let taskIndex = null;
let pollTimer = null;
const toastTimers = new Set();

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

/**
 * Indexa las tareas por `ENTORNO|id` para comparar entre sondeos. Guarda el
 * estado y el módulo (para armar el texto del aviso).
 */
function buildTaskIndex(environments) {
  const index = new Map();
  for (const environment of environments || []) {
    if (!environment?.ok) {
      continue;
    }
    for (const module of environment.modules || []) {
      for (const task of module.tasks || []) {
        if (task?.id === null || task?.id === undefined) {
          continue;
        }
        index.set(`${environment.name}|${task.id}`, {
          id: task.id,
          status: task.status || '',
          env: environment.name,
          module: module.name
        });
      }
    }
  }
  return index;
}

/** Avisos a mostrar cuando aparece una tarea nueva o vuelve una devuelta. */
function diffTasks(previous, next) {
  const messages = [];
  for (const [key, info] of next) {
    const before = previous.get(key);
    const returned =
      info.status === 'FAILED_TESTING' && (!before || before.status !== 'FAILED_TESTING');
    if (returned) {
      messages.push(`Devolución de tarea #${info.id} de ${info.module} en ${info.env}.`);
    } else if (!before) {
      messages.push(`Nueva tarea #${info.id} de ${info.module} en ${info.env}.`);
    }
  }
  // Sin repetir el mismo texto (varias tareas nuevas del mismo módulo).
  return [...new Set(messages)];
}

/** Quita un aviso por id (al vencer su tiempo). */
function dismissToast(id) {
  toasts.value = toasts.value.filter((toast) => toast.id !== id);
}

/** Apila avisos efímeros; cada uno se va solo a los TOAST_MS. */
function pushToasts(messages) {
  if (!messages || messages.length === 0) {
    return;
  }
  const now = Date.now();
  const added = messages.slice(0, MAX_TOASTS).map((text, index) => ({
    id: `${now}-${index}`,
    text
  }));
  toasts.value = [...toasts.value, ...added].slice(-MAX_TOASTS);
  for (const toast of added) {
    const timer = setTimeout(() => {
      toastTimers.delete(timer);
      dismissToast(toast.id);
    }, TOAST_MS);
    toastTimers.add(timer);
  }
}

/**
 * Consulta las tareas, actualiza la insignia y avisa si hay novedades. El primer
 * sondeo solo fija la línea base: no avisa de lo que ya existía.
 */
async function refreshTasks() {
  if (typeof props.fetchTasks !== 'function') {
    return;
  }
  let res;
  try {
    res = await props.fetchTasks();
  } catch {
    return;
  }
  if (!res?.ok) {
    return;
  }
  const index = buildTaskIndex(res.environments);
  if (taskIndex) {
    pushToasts(diffTasks(taskIndex, index));
  }
  taskIndex = index;
  taskSummary.value = {
    total: Number(res.total) || 0,
    failedTesting: Number(res.failedTesting) || 0
  };
}

// Posición de los avisos: pegados al botón, del lado hacia adentro de la
// pantalla. Si el botón está en la mitad inferior, la pila crece hacia arriba
// (y al revés); el aviso más nuevo queda siempre pegado al botón.
const toastAnchor = computed(() => {
  const vp = viewport.value;
  const width = 288;
  const onRight = pos.value.x + BUTTON_SIZE / 2 > vp.w / 2;
  const onBottom = pos.value.y + BUTTON_SIZE / 2 > vp.h / 2;
  const style = {
    width: `${width}px`,
    left: onRight
      ? `${Math.max(pos.value.x - width - 10, 8)}px`
      : `${Math.min(pos.value.x + BUTTON_SIZE + 10, vp.w - width - 8)}px`
  };
  if (onBottom) {
    style.bottom = `${Math.max(vp.h - pos.value.y + 10, 8)}px`;
  } else {
    style.top = `${pos.value.y + BUTTON_SIZE + 10}px`;
  }
  return {
    style,
    // La colita apunta al botón: si los globos van a la izquierda, va a la
    // derecha del globo (y al revés).
    tailSide: onRight ? 'right' : 'left',
    stackClass: onBottom ? 'flex-col' : 'flex-col-reverse'
  };
});

/** Reacota el botón, los satélites y el panel al redimensionar la ventana. */
function onResize() {
  viewport.value = readViewport();
  pos.value = clampPos(pos.value);
}

onMounted(() => {
  window.addEventListener('resize', onResize);
  if (typeof props.fetchTasks === 'function') {
    refreshTasks();
    pollTimer = setInterval(refreshTasks, TASK_POLL_MS);
  }
});

onBeforeUnmount(() => {
  window.removeEventListener('resize', onResize);
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  for (const timer of toastTimers) {
    clearTimeout(timer);
  }
  toastTimers.clear();
});
</script>

<template>
  <!-- Todo el menú radial (panel + satélites + botón) se teletransporta al body
       para que sus z-index compitan en el mismo nivel que los popovers
       (p. ej. el selector de IA) y queden SIEMPRE por encima. -->
  <Teleport to="body">
  <!-- Panel flotante del satélite activo (sólo cuando el menú está abierto, hay
       un panel elegido y ese panel NO se dibuja como overlay externo). Crece
       hacia adentro de la ventana para no tapar el botón ni el abanico. -->
  <section
    v-if="open && active && !overlayPanel"
    class="fixed z-40 flex flex-col overflow-hidden rounded-xl border border-sky/60 bg-white shadow-2xl"
    :style="panelStyle"
    role="dialog"
    :aria-label="active.label"
  >
    <header class="flex shrink-0 items-center gap-2 border-b border-sky/50 px-3 py-2">
      <i class="fa-solid text-sm text-steel" :class="active.icon" aria-hidden="true"></i>
      <span class="flex-1 text-sm font-semibold text-night">{{ active.label }}</span>
      <!-- Acciones opcionales de la cabecera (p. ej. el toggle claro/oscuro). -->
      <slot name="header-actions" />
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
    <i class="fa-solid text-xl" :class="sat.icon" aria-hidden="true"></i>
  </button>

  <!-- Botón principal arrastrable con el avatar de Gizmo. La insignia muestra el
       total de tareas pendientes; el detalle vive dentro del panel Módulos. -->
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
    <img :src="gizmoAvatar" alt="Gizmo" class="h-12 w-12 object-contain" draggable="false" />
    <!-- Insignia con el total de tareas pendientes (DEMO + APP). Roja solo si
         hay alguna en FAILED_TESTING. -->
    <span
      v-if="taskSummary?.total > 0"
      class="pointer-events-none absolute -right-1 -top-1 flex min-w-[1.25rem] items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] font-bold text-white"
      :class="taskSummary?.failedTesting > 0 ? 'bg-red-600' : 'bg-navy'"
    >
      {{ taskSummary.total }}
    </span>
  </button>

  <!-- Avisos efímeros de tareas (globo de cómic): no interactivos; se van solos. -->
  <div
    v-if="toasts.length > 0"
    class="pointer-events-none fixed z-[110] flex gap-1.5"
    :class="toastAnchor.stackClass"
    :style="toastAnchor.style"
    aria-live="polite"
  >
    <div
      v-for="toast in toasts"
      :key="toast.id"
      class="relative flex items-center gap-2 rounded-2xl border border-sky/60 bg-white px-3 py-1.5 shadow-lg"
    >
      <!-- Colita del globo apuntando al botón. -->
      <span
        class="absolute top-1/2 h-0 w-0 -translate-y-1/2 border-y-[6px] border-y-transparent"
        :class="toastAnchor.tailSide === 'left'
          ? '-left-2 border-r-[8px] border-r-white'
          : '-right-2 border-l-[8px] border-l-white'"
        aria-hidden="true"
      ></span>
      <img :src="gizmoAvatar" alt="" class="h-5 w-5 shrink-0 object-contain" draggable="false" />
      <span class="text-[11px] font-medium text-night">{{ toast.text }}</span>
    </div>
  </div>
  </Teleport>
</template>

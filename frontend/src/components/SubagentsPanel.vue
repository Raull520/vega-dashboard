<script setup>
/**
 * SubagentsPanel.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: ser el panel "Subagentes" del menú radial. Muestra, en vivo,
 * las delegaciones (tool `task`) que Gizmo o el orquestador lanzan: estado,
 * nombre, objetivo, duración y modelo; al hacer click en una fila se expande la
 * RESPUESTA completa del subagente (`output`).
 *
 * El componente NO conoce el bridge: recibe la lista ya armada (`items`) por el
 * padre, que la construye desde el mapa `subagents` de `useBridge`.
 */
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue';

const props = defineProps({
  // Subagentes ya aplanados por objetivo:
  // `{ key, targetId, targetName, description, subagentType, status, start, end, model, output }`.
  items: {
    type: Array,
    default: () => []
  }
});

// Etiqueta y color del punto de estado. El rojo se reserva SOLO para el error.
const STATUS_META = {
  running: { label: 'En curso', dot: 'bg-steel vega-pulse' },
  completed: { label: 'Listo', dot: 'bg-navy' },
  error: { label: 'Error', dot: 'bg-red-600' },
  pending: { label: 'Pendiente', dot: 'bg-sky' },
  queued: { label: 'Pendiente', dot: 'bg-sky' }
};

// Claves de las filas expandidas (muestran su `output`).
const expanded = reactive(new Set());

// Reloj para la duración de los subagentes en curso: se actualiza cada segundo
// SOLO mientras haya alguno corriendo (si no, no hay nada que recalcular).
const nowTick = ref(Date.now());
let tickTimer = null;

/** Ordena los subagentes por inicio descendente (los nuevos van primero). */
const orderedItems = computed(() =>
  [...props.items].sort((a, b) => (Number(b.start) || 0) - (Number(a.start) || 0))
);

const counts = computed(() => {
  let run = 0;
  let done = 0;
  let err = 0;
  for (const item of props.items) {
    if (item.status === 'running') {
      run += 1;
    } else if (item.status === 'completed') {
      done += 1;
    } else if (item.status === 'error') {
      err += 1;
    }
  }
  return { run, done, err, total: props.items.length };
});

const hasRunning = computed(() => props.items.some((item) => item.status === 'running'));

function stopTick() {
  if (tickTimer) {
    clearInterval(tickTimer);
    tickTimer = null;
  }
}

function startTick() {
  if (!tickTimer) {
    tickTimer = setInterval(() => {
      nowTick.value = Date.now();
    }, 1000);
  }
}

// El reloj corre solo si hay subagentes en curso.
watch(
  hasRunning,
  (running) => {
    if (running) {
      startTick();
    } else {
      stopTick();
    }
  },
  { immediate: true }
);

onBeforeUnmount(stopTick);

/** Clave única de una fila (target + subagente). */
function rowKey(item) {
  return `${item.targetId || ''}|${item.key || item.sessionId || item.description}`;
}

/** Punto de estado de una fila. */
function dotClass(item) {
  return STATUS_META[item.status]?.dot || 'bg-sky';
}

/** Etiqueta legible del estado. */
function statusLabel(item) {
  return STATUS_META[item.status]?.label || item.status || 'Desconocido';
}

/** Duración `mm:ss` (para los que corren, se mide contra el reloj vivo). */
function formatDuration(item) {
  const start = Number(item.start);
  if (!Number.isFinite(start) || start <= 0) {
    return '—';
  }
  const running = item.status === 'running';
  const end = Number(item.end);
  const stop = Number.isFinite(end) && end > 0 ? end : running ? nowTick.value : null;
  if (!stop) {
    return '—';
  }
  const totalSeconds = Math.max(0, Math.floor((stop - start) / 1000));
  const mm = String(Math.floor(totalSeconds / 60)).padStart(2, '0');
  const ss = String(totalSeconds % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

/** Nombre del modelo del subagente (si el bridge lo reportó). */
function modelLabel(item) {
  return item.model?.modelID || item.model?.id || '';
}

/** Expande/colapsa la respuesta de un subagente. */
function toggle(item) {
  const key = rowKey(item);
  if (expanded.has(key)) {
    expanded.delete(key);
  } else {
    expanded.add(key);
  }
}
</script>

<template>
  <section class="flex h-full flex-col overflow-hidden">
    <!-- Encabezado: contadores en vivo. Rojo SOLO para los errores. -->
    <header
      class="flex flex-wrap items-center gap-1.5 border-b border-sky/50 bg-mist/60 px-3 py-2 text-[10px] font-semibold"
    >
      <span class="flex items-center gap-1 text-navy">
        <i class="fa-solid fa-robot text-steel" aria-hidden="true"></i>
        Subagentes
      </span>
      <span class="ml-auto rounded-full bg-ice px-2 py-0.5 text-navy">{{ counts.run }} run</span>
      <span class="rounded-full bg-mist px-2 py-0.5 text-mid">{{ counts.done }} done</span>
      <span
        class="rounded-full px-2 py-0.5"
        :class="counts.err > 0 ? 'bg-red-100 text-red-700' : 'bg-mist text-mid'"
      >
        {{ counts.err }} err
      </span>
      <span class="rounded-full bg-ice px-2 py-0.5 text-night">Σ {{ counts.total }}</span>
    </header>

    <p v-if="orderedItems.length === 0" class="px-3 py-6 text-center text-[11px] text-sky">
      Todavía no hay subagentes. Cuando Gizmo delegue una tarea, aparece acá.
    </p>

    <div v-else class="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-3">
      <article
        v-for="item in orderedItems"
        :key="rowKey(item)"
        class="overflow-hidden rounded-md border border-sky/50 bg-white"
      >
        <button
          type="button"
          class="flex w-full items-start gap-2 px-2 py-1.5 text-left transition hover:bg-ice/40"
          :aria-expanded="expanded.has(rowKey(item))"
          @click="toggle(item)"
        >
          <!-- Punto de estado: late mientras el subagente corre. -->
          <span
            class="mt-1 h-2 w-2 shrink-0 rounded-full"
            :class="dotClass(item)"
            :title="statusLabel(item)"
            aria-hidden="true"
          ></span>

          <span class="min-w-0 flex-1">
            <span class="block truncate text-[11px] font-semibold text-night" :title="item.description">
              {{ item.description }}
            </span>
            <span class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-mid">
              <span class="truncate" :title="item.targetId">{{ item.targetName }}</span>
              <span
                v-if="item.subagentType"
                class="rounded bg-ice px-1.5 py-0.5 font-semibold text-navy"
              >
                {{ item.subagentType }}
              </span>
              <span class="console-font">{{ formatDuration(item) }}</span>
              <span v-if="modelLabel(item)" class="console-font truncate text-steel" :title="modelLabel(item)">
                {{ modelLabel(item) }}
              </span>
            </span>
          </span>

          <i
            class="fa-solid mt-1 text-sky"
            :class="expanded.has(rowKey(item)) ? 'fa-chevron-up' : 'fa-chevron-down'"
            aria-hidden="true"
          ></i>
        </button>

        <!-- Respuesta completa del subagente (monoespaciada, pre-wrap). -->
        <pre
          v-if="expanded.has(rowKey(item))"
          class="console-font max-h-64 overflow-auto whitespace-pre-wrap break-words border-t border-sky/40 bg-night/95 px-2 py-2 text-[10px] leading-relaxed text-ice"
        >{{ item.output || 'Sin respuesta todavía.' }}</pre>
      </article>
    </div>
  </section>
</template>

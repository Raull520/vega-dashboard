<script setup>
/**
 * CameraCard.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: representar un proyecto como una "cámara". Muestra su
 * estado, una vista previa (iframe), la consola de salida plegable y una barra
 * de comando compacta al pie para enviar instrucciones a OpenCode.
 *
 * La tarjeta es una columna flexible a altura completa: el iframe se estira
 * para llenar el espacio y la consola y el comando quedan fijos abajo.
 */
import { computed, ref } from 'vue';
import StatusBadge from './StatusBadge.vue';
import ConsoleDrawer from './ConsoleDrawer.vue';
import CommandInput from './CommandInput.vue';

const props = defineProps({
  project: {
    type: Object,
    required: true
  },
  status: {
    type: String,
    default: 'idle'
  },
  logs: {
    type: Array,
    default: () => []
  },
  active: {
    type: Boolean,
    default: false
  },
  canActivate: {
    type: Boolean,
    default: true
  }
});

// Eventos hacia el padre: activar/desactivar, enviar prompt y limpiar consola.
const emit = defineEmits(['toggle', 'agent-prompt', 'clear-logs']);

// URL de la vista previa y contador para forzar la recarga del iframe.
const previewUrl = ref('http://localhost:5173');
const reloadKey = ref(0);

// ¿La cámara está activada? (habilita el envío de instrucciones).
const isRunning = computed(() => props.status === 'active' || props.status === 'gentle-running');

// Construye la URL del iframe agregando un parámetro para romper la caché.
const iframeSrc = computed(() => {
  const base = previewUrl.value.trim();
  if (!base) {
    return 'about:blank';
  }
  try {
    const url = new URL(base);
    url.searchParams.set('_vegaReload', String(reloadKey.value));
    return url.toString();
  } catch {
    // No es una URL completa; agregamos el parámetro a mano.
    const separator = base.includes('?') ? '&' : '?';
    return `${base}${separator}_vegaReload=${reloadKey.value}`;
  }
});

// Fuerza la recarga cambiando el contador.
function forceReload() {
  reloadKey.value += 1;
}

// Pide activar o desactivar la cámara.
function toggle() {
  emit('toggle', { project: props.project, previewUrl: previewUrl.value });
}

// Envía la instrucción escrita: sube al padre para que use `agent:prompt`.
function handleInput(message) {
  emit('agent-prompt', { project: props.project, message });
}

// Limpia la consola del proyecto.
function handleClear() {
  emit('clear-logs', props.project.id);
}
</script>

<template>
  <article
    class="flex h-full flex-col overflow-hidden rounded-xl border border-sky/60 bg-white shadow-lg shadow-night/5 transition hover:border-steel/60"
  >
    <!-- Cabecera compacta: nombre, estado, activar/desactivar y URL. -->
    <header class="flex flex-col gap-2 border-b border-sky/50 p-3">
      <div class="flex items-start justify-between gap-2">
        <div class="min-w-0">
          <div class="flex items-center gap-2">
            <h2 class="truncate text-sm font-semibold text-night" :title="project.path">{{ project.name }}</h2>
            <StatusBadge :status="status" />
          </div>
          <p class="console-font truncate text-[10px] text-steel" :title="project.path">
            <i class="fa-solid fa-tag mr-1 text-[9px]" aria-hidden="true"></i>{{ project.kind }} — {{ project.path }}
          </p>
        </div>

        <button
          type="button"
          class="flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold transition disabled:opacity-40"
          :class="
            active
              ? 'border-red-300 bg-red-100 text-red-700 hover:bg-red-200'
              : 'border-navy bg-navy text-white hover:border-mid hover:bg-mid'
          "
          :disabled="!active && !canActivate"
          :title="
            active
              ? 'Desactivar la cámara'
              : !canActivate
                ? 'Se alcanzó el límite de concurrencia'
                : 'Activar la cámara'
          "
          :aria-label="active ? 'Desactivar la cámara' : 'Activar la cámara'"
          @click="toggle"
        >
          <i class="fa-solid text-[11px]" :class="active ? 'fa-video-slash' : 'fa-video'" aria-hidden="true"></i>
          {{ active ? 'Desactivar' : 'Activar' }}
        </button>
      </div>

      <!-- URL de vista previa + recarga. -->
      <div class="flex items-center gap-2">
        <div class="flex min-w-0 flex-1 items-center gap-1.5 rounded border border-sky/70 bg-ice/50 px-2 py-1 focus-within:border-steel">
          <i class="fa-solid fa-globe text-[10px] text-steel" aria-hidden="true"></i>
          <input
            v-model="previewUrl"
            type="text"
            aria-label="URL de vista previa"
            class="console-font min-w-0 flex-1 bg-transparent text-[11px] text-night focus:outline-none"
          />
        </div>
        <button
          type="button"
          class="flex items-center gap-1.5 rounded border border-steel bg-white px-2 py-1 text-[11px] font-semibold text-navy transition hover:bg-ice"
          title="Forzar la recarga de la vista previa"
          aria-label="Forzar la recarga de la vista previa"
          @click="forceReload"
        >
          <i class="fa-solid fa-arrows-rotate text-[10px]" aria-hidden="true"></i>
        </button>
      </div>
    </header>

    <!-- Vista previa: el iframe se estira para llenar la tarjeta. -->
    <div class="relative min-h-[200px] flex-1 bg-ice/40">
      <iframe
        :src="iframeSrc"
        class="h-full w-full bg-white"
        title="Vista previa del proyecto"
        loading="lazy"
      ></iframe>
    </div>

    <!-- Consola plegable + barra de comando compacta al pie. -->
    <div class="flex flex-col gap-2 border-t border-sky/50 p-3">
      <ConsoleDrawer :logs="logs" @clear="handleClear" />
      <!-- El campo se habilita cuando la cámara está activada. -->
      <CommandInput :disabled="!isRunning" @send="handleInput" />
    </div>
  </article>
</template>

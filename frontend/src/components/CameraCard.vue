<script setup>
/**
 * CameraCard.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: representar UNA cámara (un módulo cargado) dentro de la
 * grilla central. Muestra su estado, su consola de salida en vivo y una barra
 * de comando para enviarle instrucciones a OpenCode.
 *
 * No hay iframe ni botón de encendido/apagado: la cámara queda disponible de
 * forma automática, así que el campo de comando está siempre habilitado. El
 * iframe se quitó a propósito: las apps de nginx comparten origen y
 * localStorage, por lo que embeberlas pisaba las sesiones.
 */
import StatusBadge from './StatusBadge.vue';
import ConsoleDrawer from './ConsoleDrawer.vue';
import CommandInput from './CommandInput.vue';

const props = defineProps({
  module: {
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
  highlighted: {
    type: Boolean,
    default: false
  },
  // Indica si esta cámara está en modo "foco" (se muestra sola a pantalla).
  focused: {
    type: Boolean,
    default: false
  }
});

const emit = defineEmits(['agent-prompt', 'clear-logs', 'focus', 'unfocus']);

// Envía la instrucción escrita hacia el padre, junto con el módulo destino.
function handleSend(message) {
  emit('agent-prompt', { project: props.module, message });
}
</script>

<template>
  <article
    class="flex h-full min-h-[260px] flex-col overflow-hidden rounded-xl border bg-white shadow-sm transition"
    :class="highlighted ? 'border-steel ring-2 ring-steel/60' : 'border-sky/60'"
  >
    <!-- Cabecera: nombre, tipo y estado de la cámara. -->
    <header class="flex shrink-0 items-center justify-between gap-2 border-b border-sky/50 px-3 py-2">
      <div class="flex min-w-0 items-center gap-2">
        <i class="fa-solid fa-video text-sm text-steel" aria-hidden="true"></i>
        <h3 class="truncate text-sm font-semibold text-night" :title="module.path">{{ module.name }}</h3>
      </div>
      <div class="flex min-w-0 shrink-0 items-center gap-2">
        <span class="console-font hidden truncate text-[10px] text-steel sm:inline" :title="module.kind">
          {{ module.kind }}
        </span>
        <StatusBadge :status="status" />
        <!-- Entrar o salir del modo "trabajar solo este módulo". -->
        <button
          type="button"
          class="rounded p-1 text-steel transition hover:bg-ice hover:text-navy"
          :title="focused ? 'Volver a la grilla' : 'Trabajar solo este módulo'"
          :aria-label="focused ? 'Volver a la grilla' : 'Trabajar solo este módulo'"
          @click="focused ? emit('unfocus') : emit('focus', module.id)"
        >
          <i class="fa-solid text-xs" :class="focused ? 'fa-compress' : 'fa-expand'" aria-hidden="true"></i>
        </button>
      </div>
    </header>

    <!-- Cuerpo: consola de salida en vivo del módulo, llenando el alto restante. -->
    <div class="min-h-0 flex-1 overflow-hidden px-2 py-2">
      <ConsoleDrawer :logs="logs" fill @clear="emit('clear-logs', module.id)" />
    </div>

    <!-- Pie: barra de comando siempre habilitada. -->
    <footer class="shrink-0 border-t border-sky/50 px-3 py-2">
      <CommandInput placeholder="Escribí una instrucción para este módulo" @send="handleSend" />
    </footer>
  </article>
</template>

<script setup>
/**
 * ControlBar.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: barra superior (header compacto y pegajoso) con la marca,
 * el indicador de conexión, la ruta base a escanear, el selector de
 * concurrencia y el filtro rápido de proyectos.
 *
 * En pantallas grandes se acomoda en una sola fila; en pantallas chicas baja
 * de línea de forma ordenada.
 */
const props = defineProps({
  basePath: {
    type: String,
    default: ''
  },
  filter: {
    type: String,
    default: ''
  },
  maxConcurrency: {
    type: Number,
    default: 2
  },
  connected: {
    type: Boolean,
    default: false
  }
});

const emit = defineEmits(['update:basePath', 'update:filter', 'update:maxConcurrency', 'scan']);

// Opciones de concurrencia. `value: 0` significa "sin límite".
const CONCURRENCY_OPTIONS = [
  { label: '1 activo', value: 1 },
  { label: '2 activos', value: 2 },
  { label: '4 activos', value: 4 },
  { label: 'Sin límite', value: 0 }
];

// Cada handler avisa al componente padre del nuevo valor (v-model).
function onBasePathInput(event) {
  emit('update:basePath', event.target.value);
}

function onFilterInput(event) {
  emit('update:filter', event.target.value);
}

function onConcurrencyChange(event) {
  emit('update:maxConcurrency', Number(event.target.value));
}
</script>

<template>
  <header
    class="sticky top-0 z-30 flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-sky/60 bg-white/90 px-3 py-2.5 shadow-sm backdrop-blur-md sm:px-4"
  >
    <!-- Marca + indicador de conexión. -->
    <div class="flex items-center gap-3">
      <div class="flex items-center gap-2">
        <i class="fa-solid fa-satellite-dish text-base text-steel" aria-hidden="true"></i>
        <div class="leading-tight">
          <h1 class="text-sm font-bold tracking-tight text-night">Vega Dashboard</h1>
          <p class="hidden text-[10px] text-steel md:block">Centro de operaciones en vivo</p>
        </div>
      </div>

      <span class="flex items-center gap-1.5 rounded-full border border-sky/70 bg-ice/60 px-2 py-1">
        <i
          class="fa-solid text-[11px]"
          :class="connected ? 'fa-wifi text-steel' : 'fa-plug-circle-xmark text-red-600'"
          aria-hidden="true"
        ></i>
        <span
          class="h-1.5 w-1.5 rounded-full"
          :class="connected ? 'bg-steel shadow-[0_0_8px_rgba(84,131,179,0.7)]' : 'bg-red-500'"
          aria-hidden="true"
        ></span>
        <span class="text-[11px] font-medium" :class="connected ? 'text-navy' : 'text-red-600'">
          {{ connected ? 'Bridge conectado' : 'Bridge desconectado' }}
        </span>
      </span>
    </div>

    <!-- Ruta base + botón de escaneo. -->
    <div class="flex min-w-[240px] flex-1 items-center gap-2">
      <div class="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-sky/70 bg-ice/50 px-2.5 py-1.5 focus-within:border-steel focus-within:ring-1 focus-within:ring-steel/50">
        <i class="fa-solid fa-folder-open text-xs text-steel" aria-hidden="true"></i>
        <input
          :value="basePath"
          type="text"
          placeholder="Ruta base a escanear"
          aria-label="Ruta base a escanear"
          class="console-font min-w-0 flex-1 bg-transparent text-xs text-night placeholder:text-sky focus:outline-none"
          @input="onBasePathInput"
          @keydown.enter.prevent="emit('scan')"
        />
      </div>
      <button
        type="button"
        class="flex items-center gap-2 rounded-lg border border-navy bg-navy px-3 py-1.5 text-xs font-semibold text-white transition hover:border-mid hover:bg-mid active:scale-[0.98]"
        title="Escanear o cargar la ruta base"
        aria-label="Escanear o cargar la ruta base"
        @click="emit('scan')"
      >
        <i class="fa-solid fa-radar" aria-hidden="true"></i>
        <span class="hidden sm:inline">Escanear / Cargar</span>
      </button>
    </div>

    <!-- Concurrencia. -->
    <div class="flex items-center gap-2 rounded-lg border border-sky/70 bg-ice/50 px-2.5 py-1.5">
      <i class="fa-solid fa-layer-group text-xs text-steel" aria-hidden="true"></i>
      <select
        :value="maxConcurrency"
        aria-label="Límite de concurrencia"
        title="Límite de cámaras activas al mismo tiempo"
        class="bg-transparent text-xs text-night focus:outline-none"
        @change="onConcurrencyChange"
      >
        <option class="bg-white" v-for="option in CONCURRENCY_OPTIONS" :key="option.value" :value="option.value">
          {{ option.label }}
        </option>
      </select>
    </div>

    <!-- Filtro rápido. -->
    <div class="flex items-center gap-2 rounded-lg border border-sky/70 bg-ice/50 px-2.5 py-1.5">
      <i class="fa-solid fa-magnifying-glass text-xs text-steel" aria-hidden="true"></i>
      <input
        :value="filter"
        type="text"
        placeholder="Filtrar proyectos..."
        aria-label="Filtrar proyectos por nombre"
        class="w-32 bg-transparent text-xs text-night placeholder:text-sky focus:outline-none sm:w-40"
        @input="onFilterInput"
      />
    </div>
  </header>
</template>

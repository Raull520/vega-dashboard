<script setup>
/**
 * UntaskedModulesPicker.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: ser el apartado "Módulos sin tareas" del panel Módulos.
 * Escanea la ruta base (el html de nginx) y lista los proyectos detectados para
 * que el usuario elija uno o varios y abra sus cámaras. NO arranca workers de
 * Gizmo ni busca tareas: solo carga los módulos en la grilla de cámaras.
 *
 * BLOQUEO DE DUPLICADOS: un proyecto ya cargado en la grilla, o ya elegido en el
 * OTRO apartado ("con tareas"), se muestra deshabilitado. La identidad es el
 * nombre normalizado, la misma clave que usa el apartado de tareas.
 *
 * La detección la hace el bridge (`POST /api/scan`); acá solo se muestra y se
 * elige. El componente no conoce el bridge: recibe una función `scan`.
 */
import { computed, onMounted, ref } from 'vue';
import { normalizeModuleKey } from '../utils/moduleKey.js';

const props = defineProps({
  // Función que escanea la ruta base y devuelve los proyectos (requerida).
  scan: {
    type: Function,
    required: true
  },
  // Ruta base a escanear (el html servido por nginx).
  basePath: {
    type: String,
    default: ''
  },
  // Claves normalizadas (id y nombre) de los módulos YA cargados en la grilla.
  loadedKeys: {
    type: Array,
    default: () => []
  },
  // Claves normalizadas elegidas en el OTRO apartado (bloqueo cruzado).
  blockedKeys: {
    type: Array,
    default: () => []
  },
  // ¿Hay conexión con el bridge? Sin conexión no se puede escanear.
  connected: {
    type: Boolean,
    default: false
  }
});

const emit = defineEmits(['add', 'selection-change']);

// Proyectos detectados en el último escaneo.
const projects = ref([]);
// Estado del escaneo: cargando y error legible.
const loading = ref(false);
const error = ref('');
// Búsqueda por nombre y módulos elegidos (Set de ids).
const query = ref('');
const selected = ref(new Set());

// Claves bloqueadas: ya cargadas en la grilla o elegidas en el otro apartado.
const loadedKeySet = computed(() => new Set(props.loadedKeys));
const blockedKeySet = computed(() => new Set(props.blockedKeys));

// Proyectos filtrados por la búsqueda (sin distinguir mayúsculas).
const filtered = computed(() => {
  const term = query.value.trim().toLowerCase();
  if (!term) {
    return projects.value;
  }
  return projects.value.filter((project) => project.name.toLowerCase().includes(term));
});

// Proyectos con su estado de selección/bloqueo ya resuelto (para el template).
const decorated = computed(() =>
  filtered.value.map((project) => {
    const keyId = normalizeModuleKey(project.id);
    const keyName = normalizeModuleKey(project.name);
    const isLoaded = loadedKeySet.value.has(keyId) || loadedKeySet.value.has(keyName);
    const blockedElsewhere = blockedKeySet.value.has(keyId) || blockedKeySet.value.has(keyName);
    const isSelected = selected.value.has(project.id);
    let reason = '';
    if (isLoaded) {
      reason = 'Ya está cargado en la grilla';
    } else if (blockedElsewhere) {
      reason = 'Elegido en el otro apartado';
    }
    return {
      ...project,
      isSelected,
      isLoaded,
      isBlocked: isLoaded || blockedElsewhere,
      reason
    };
  })
);

const selectedCount = computed(() => selected.value.size);
const canAdd = computed(() => selectedCount.value > 0 && props.connected);

/** Escanea la ruta base (al montar y al refrescar a mano). */
async function refresh() {
  loading.value = true;
  error.value = '';
  try {
    const res = await props.scan(props.basePath);
    if (res?.ok) {
      projects.value = Array.isArray(res.data?.projects) ? res.data.projects : [];
    } else {
      projects.value = [];
      error.value = res?.error || 'No se pudo escanear la ruta base.';
    }
  } catch (err) {
    projects.value = [];
    error.value = err?.message || 'No se pudo escanear la ruta base.';
  } finally {
    loading.value = false;
  }
}

/** Avisa al padre las claves elegidas (para bloquearlas en el otro apartado). */
function emitSelection() {
  const keys = projects.value
    .filter((project) => selected.value.has(project.id))
    .flatMap((project) => [normalizeModuleKey(project.id), normalizeModuleKey(project.name)]);
  emit('selection-change', keys);
}

/** Alterna la selección de un proyecto (clave: id). Ignora los bloqueados. */
function toggle(project) {
  if (project.isBlocked) {
    return;
  }
  const next = new Set(selected.value);
  if (next.has(project.id)) {
    next.delete(project.id);
  } else {
    next.add(project.id);
  }
  selected.value = next;
  emitSelection();
}

/** Emite los proyectos elegidos y limpia la selección. */
function add() {
  if (!canAdd.value) {
    return;
  }
  const chosen = projects.value.filter((project) => selected.value.has(project.id));
  emit('add', chosen);
  selected.value = new Set();
  emitSelection();
}

onMounted(refresh);
</script>

<template>
  <section class="rounded-lg border border-sky/60 bg-mist p-2">
    <!-- Cabecera: título + punto de conexión + botón de re-escanear. -->
    <div class="flex items-center justify-between gap-2">
      <span class="flex items-center gap-1.5 text-[11px] font-semibold text-night">
        <i class="fa-solid fa-folder-open text-steel" aria-hidden="true"></i>
        Módulos sin tareas
        <span
          class="h-1.5 w-1.5 rounded-full"
          :class="connected ? 'bg-green-500' : 'bg-red-500'"
          :title="connected ? 'Bridge conectado' : 'Bridge desconectado'"
          aria-hidden="true"
        ></span>
      </span>
      <button
        type="button"
        class="rounded p-1 text-steel transition hover:bg-ice hover:text-navy disabled:opacity-40"
        title="Volver a escanear"
        aria-label="Volver a escanear"
        :disabled="loading"
        @click="refresh"
      >
        <i class="fa-solid fa-rotate-right" :class="{ 'vega-pulse': loading }" aria-hidden="true"></i>
      </button>
    </div>

    <!-- Estado: escaneando. -->
    <p v-if="loading" class="mt-1.5 flex items-center gap-1.5 text-[11px] text-sky">
      <i class="fa-solid fa-spinner vega-pulse" aria-hidden="true"></i>
      Escaneando {{ basePath }}…
    </p>

    <!-- Estado: error del escaneo. -->
    <p v-else-if="error" class="mt-1.5 flex items-start gap-1.5 text-[11px] text-red-700">
      <i class="fa-solid fa-triangle-exclamation mt-0.5" aria-hidden="true"></i>
      <span>{{ error }}</span>
    </p>

    <!-- Estado: sin proyectos detectados. -->
    <p v-else-if="projects.length === 0" class="mt-1.5 text-[11px] text-sky">
      No se detectaron proyectos en la ruta base.
    </p>

    <template v-else>
      <!-- Búsqueda por nombre. -->
      <div class="mt-2 flex items-center gap-2 rounded-lg border border-sky/70 bg-white px-2.5 py-1.5 focus-within:border-steel focus-within:ring-1 focus-within:ring-steel/50">
        <i class="fa-solid fa-magnifying-glass text-xs text-steel" aria-hidden="true"></i>
        <input
          v-model="query"
          type="text"
          placeholder="Buscar módulo…"
          aria-label="Buscar módulo por nombre"
          class="min-w-0 flex-1 bg-transparent text-xs text-night placeholder:text-sky focus:outline-none"
        />
      </div>

      <!-- Lista de proyectos en grilla: aprovecha el ancho del panel. -->
      <div class="mt-2 grid max-h-80 grid-cols-2 gap-1.5 overflow-y-auto pr-1 md:grid-cols-3 xl:grid-cols-4">
        <button
          v-for="project in decorated"
          :key="project.id"
          type="button"
          class="flex items-center gap-1.5 rounded-md border px-2 py-1.5 text-left transition"
          :class="
            project.isSelected
              ? 'border-navy bg-navy text-white'
              : project.isBlocked
                ? 'cursor-not-allowed border-sky/40 bg-white text-sky'
                : 'border-sky/60 bg-white text-night hover:bg-ice'
          "
          :disabled="project.isBlocked"
          :title="project.reason || project.path"
          :aria-pressed="project.isSelected"
          @click="toggle(project)"
        >
          <i
            class="fa-solid shrink-0"
            :class="project.isSelected ? 'fa-square-check' : project.isBlocked ? 'fa-lock' : 'fa-square'"
            aria-hidden="true"
          ></i>
          <span class="min-w-0 flex-1 truncate text-[11px] font-semibold">{{ project.name }}</span>
          <span
            class="shrink-0 rounded-full px-1.5 text-[10px]"
            :class="project.isSelected ? 'bg-white/20 text-white' : 'bg-ice/70 text-mid'"
          >
            {{ project.kind }}
          </span>
        </button>
      </div>
      <p v-if="decorated.length === 0" class="mt-2 px-2 py-3 text-center text-[11px] text-sky">
        Nada coincide con la búsqueda.
      </p>

      <!-- Acción: abrir una cámara por cada módulo elegido. -->
      <button
        type="button"
        class="mt-2 flex w-full items-center justify-center gap-1.5 rounded-md border border-navy bg-navy px-2.5 py-1 text-[11px] font-semibold text-white transition hover:border-mid hover:bg-mid disabled:opacity-40"
        :disabled="!canAdd"
        title="Abrir una cámara por cada módulo elegido"
        aria-label="Abrir cámaras"
        @click="add"
      >
        <i class="fa-solid fa-camera" aria-hidden="true"></i>
        Abrir ({{ selectedCount }}) cámaras
      </button>
    </template>
  </section>
</template>

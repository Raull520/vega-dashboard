<script setup>
/**
 * GizmoTaskPicker.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: mostrar, DENTRO del chat de Gizmo, la lista de módulos con
 * tareas pendientes como CHIPS seleccionables. El usuario elige uno o varios
 * módulos y pide trabajar: el componente emite `work` con los nombres elegidos
 * y el padre (App) se encarga de mandarlos al bridge.
 *
 * El componente NO conoce el bridge: recibe una función `fetchTasks` que le
 * devuelve el resumen de tareas (misma fuente que la insignia del botón de
 * Gizmo). Así se mantiene desacoplado y testeable.
 *
 * Regla de color: el rojo se reserva SOLO para el peligro (tareas en estado
 * FAILED_TESTING). El resto usa la paleta del tema.
 */
import { computed, onMounted, ref } from 'vue';

const props = defineProps({
  // Función que consulta el resumen de tareas de Gizmo (requerida).
  fetchTasks: {
    type: Function,
    required: true
  },
  // ¿Hay conexión con el bridge? Si no, no se puede pedir trabajo.
  connected: {
    type: Boolean,
    default: false
  },
  // ¿Está Gizmo ocupado con otro turno? Bloquea el botón de trabajo.
  busy: {
    type: Boolean,
    default: false
  }
});

const emit = defineEmits(['work']);

// Última respuesta de `fetchTasks` (`{ ok, total, failedTesting, environments }`).
const data = ref(null);
// Estado de la consulta: cargando y mensaje de error legible.
const loading = ref(false);
const error = ref('');
// Módulos elegidos (Set de nombres). Se reemplaza en cada toggle para que los
// computed reaccionen igual que un array nuevo.
const selected = ref(new Set());

/**
 * Aplana `environments` a una lista única de módulos: deduplica por nombre,
 * suma `count` y `failedTesting`, y acumula los entornos donde aparece. Solo
 * considera entornos `ok` con `modules`. Devuelve la lista ordenada por nombre.
 */
const pendingModules = computed(() => {
  const byName = new Map();
  const environments = Array.isArray(data.value?.environments) ? data.value.environments : [];
  for (const env of environments) {
    if (!env?.ok || !Array.isArray(env.modules)) {
      continue;
    }
    for (const mod of env.modules) {
      if (!mod?.name) {
        continue;
      }
      const entry = byName.get(mod.name) || {
        name: mod.name,
        count: 0,
        failedTesting: 0,
        environments: []
      };
      entry.count += Number(mod.count) || 0;
      entry.failedTesting += Number(mod.failedTesting) || 0;
      if (env.name && !entry.environments.includes(env.name)) {
        entry.environments.push(env.name);
      }
      byName.set(mod.name, entry);
    }
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
});

// Cantidad de módulos elegidos y si se puede pedir trabajo.
const selectedCount = computed(() => selected.value.size);
const canWork = computed(() => selectedCount.value > 0 && props.connected && !props.busy);

/** Consulta el resumen de tareas (al montar y al refrescar a mano). */
async function refresh() {
  loading.value = true;
  error.value = '';
  try {
    const res = await props.fetchTasks();
    if (res?.ok) {
      data.value = res;
    } else {
      data.value = null;
      error.value = res?.error || 'No se pudieron consultar las tareas.';
    }
  } catch (err) {
    data.value = null;
    error.value = err?.message || 'No se pudieron consultar las tareas.';
  } finally {
    loading.value = false;
  }
}

/** Alterna un módulo dentro/fuera de la selección. */
function toggle(name) {
  const next = new Set(selected.value);
  if (next.has(name)) {
    next.delete(name);
  } else {
    next.add(name);
  }
  selected.value = next;
}

/** Emite los nombres elegidos y limpia la selección. */
function work() {
  if (!canWork.value) {
    return;
  }
  emit('work', [...selected.value]);
  selected.value = new Set();
}

onMounted(refresh);
</script>

<template>
  <section class="rounded-lg border border-sky/60 bg-mist p-2">
    <!-- Cabecera: título + botón de refrescar. -->
    <div class="flex items-center justify-between gap-2">
      <span class="flex items-center gap-1.5 text-[11px] font-semibold text-night">
        <i class="fa-solid fa-list-check text-steel" aria-hidden="true"></i>
        Módulos con tareas
      </span>
      <button
        type="button"
        class="rounded p-1 text-steel transition hover:bg-ice hover:text-navy disabled:opacity-40"
        title="Volver a buscar tareas"
        aria-label="Volver a buscar tareas"
        :disabled="loading"
        @click="refresh"
      >
        <i class="fa-solid fa-rotate-right" :class="{ 'vega-pulse': loading }" aria-hidden="true"></i>
      </button>
    </div>

    <!-- Estado: buscando tareas. -->
    <p v-if="loading" class="mt-1.5 flex items-center gap-1.5 text-[11px] text-sky">
      <i class="fa-solid fa-spinner vega-pulse" aria-hidden="true"></i>
      Buscando tareas…
    </p>

    <!-- Estado: error de la consulta. -->
    <p v-else-if="error" class="mt-1.5 flex items-start gap-1.5 text-[11px] text-red-700">
      <i class="fa-solid fa-triangle-exclamation mt-0.5" aria-hidden="true"></i>
      <span>{{ error }}</span>
    </p>

    <!-- Estado: sin módulos con tareas. -->
    <p v-else-if="pendingModules.length === 0" class="mt-1.5 text-[11px] text-sky">
      No hay módulos con tareas pendientes.
    </p>

    <template v-else>
      <!-- Chips seleccionables: nombre + cantidad; el rojo marca FAILED_TESTING. -->
      <div class="mt-1.5 flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
        <button
          v-for="mod in pendingModules"
          :key="mod.name"
          type="button"
          class="flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold transition"
          :class="
            selected.has(mod.name)
              ? 'border-navy bg-navy text-white'
              : 'border-sky/70 bg-white text-navy hover:bg-ice'
          "
          :title="`${mod.name} · entornos: ${mod.environments.join(', ')}`"
          :aria-pressed="selected.has(mod.name)"
          @click="toggle(mod.name)"
        >
          <span class="max-w-[140px] truncate">{{ mod.name }}</span>
          <span
            class="rounded-full px-1 text-[10px]"
            :class="selected.has(mod.name) ? 'bg-white/20 text-white' : 'bg-ice/70 text-mid'"
          >
            {{ mod.count }}
          </span>
          <span
            v-if="mod.failedTesting > 0"
            class="h-1.5 w-1.5 rounded-full bg-red-600"
            :title="`${mod.failedTesting} en FAILED_TESTING`"
            aria-hidden="true"
          ></span>
        </button>
      </div>

      <!-- Acción: trabajar en los módulos elegidos. -->
      <button
        type="button"
        class="mt-2 flex w-full items-center justify-center gap-1.5 rounded-md border border-navy bg-navy px-2.5 py-1 text-[11px] font-semibold text-white transition hover:border-mid hover:bg-mid disabled:opacity-40"
        :disabled="!canWork"
        title="Trabajar en los módulos elegidos"
        aria-label="Trabajar en los módulos elegidos"
        @click="work"
      >
        <i class="fa-solid fa-play" aria-hidden="true"></i>
        Trabajar ({{ selectedCount }})
      </button>
    </template>
  </section>
</template>

<script setup>
/**
 * GizmoWork.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: ser la sección "Trabajar tareas" del panel de Gizmo.
 *
 * Tiene dos partes:
 *  1) Selector: lista los módulos con tareas pendientes (del resumen que ya
 *     trae el asistente) y permite marcarlos para ponerlos a trabajar.
 *  2) Progreso: una fila por worker con su estado en español; si espera una
 *     decisión muestra la pregunta y un campo para responder; si terminó,
 *     muestra el resumen y permite "Pasar a otro".
 *
 * No conoce el bridge: solo emite `work`, `answer` y `stop` hacia el padre.
 */
import { computed, reactive, ref, watch } from 'vue';

const props = defineProps({
  // Respuesta de tareas de Gizmo (`{ ok, environments: [...] }`) o null.
  data: {
    type: Object,
    default: null
  },
  // Lista de trabajos en curso (`{ projectId, name, state, question, summary, error }`).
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

// Texto de cada estado del worker, en español.
const STATE_LABELS = {
  queued: 'En cola',
  working: 'Trabajando',
  awaiting: 'Esperando tu decisión',
  done: 'Listo',
  error: 'Error'
};

// Clases de color por estado. El rojo se reserva SOLO para el error.
const STATE_CLASSES = {
  queued: 'bg-ice/70 text-navy',
  working: 'bg-ice text-navy',
  awaiting: 'bg-steel/20 text-navy',
  done: 'bg-mist text-mid border border-sky/60',
  error: 'bg-red-100 text-red-700'
};

// Estados que consideramos "en curso" (no se vuelven a ofrecer en el selector).
const ACTIVE_STATES = ['queued', 'working', 'awaiting'];

// Nombres marcados en el selector.
const selectedNames = ref(new Set());
// Respuestas escritas para cada worker que espera una decisión.
const answers = reactive({});
// Workers "terminados" que el usuario ya pasó de largo (se ocultan localmente).
const dismissedIds = ref(new Set());

/**
 * Módulos con tareas pendientes, a partir de los entornos que respondieron bien.
 * Se deduplica por nombre (un mismo módulo puede aparecer en DEMO y APP) y se
 * suma su cantidad, guardando de qué entornos proviene.
 */
const pendingModules = computed(() => {
  const environments = props.data?.environments;
  if (!Array.isArray(environments)) {
    return [];
  }
  const byName = new Map();
  for (const env of environments) {
    if (!env?.ok || !Array.isArray(env.modules)) {
      continue;
    }
    for (const mod of env.modules) {
      if (!mod?.name) {
        continue;
      }
      const count = Number(mod.count) || 0;
      const existing = byName.get(mod.name);
      if (existing) {
        existing.count += count;
        if (!existing.envs.includes(env.name)) {
          existing.envs.push(env.name);
        }
      } else {
        byName.set(mod.name, { name: mod.name, count, envs: [env.name] });
      }
    }
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
});

// Nombres de módulos que ya tienen un worker activo: no se vuelven a ofrecer.
const inProgressNames = computed(
  () => new Set(
    props.workItems
      .filter((item) => ACTIVE_STATES.includes(item.state))
      .map((item) => item.name)
  )
);

// Cantidad de módulos marcados para trabajar.
const selectedCount = computed(() => selectedNames.value.size);

// Filas de progreso visibles: ocultamos los "Listo" que el usuario ya pasó.
const visibleItems = computed(() =>
  props.workItems.filter(
    (item) => !(item.state === 'done' && dismissedIds.value.has(item.projectId))
  )
);

// Si un worker vuelve a estar activo, dejamos de ocultarlo (por si lo habían
// pasado de largo y se reinició para el mismo módulo).
watch(
  () => props.workItems.map((item) => `${item.projectId}:${item.state}`).join('|'),
  () => {
    const doneIds = new Set(
      props.workItems.filter((item) => item.state === 'done').map((item) => item.projectId)
    );
    const next = new Set([...dismissedIds.value].filter((id) => doneIds.has(id)));
    if (next.size !== dismissedIds.value.size) {
      dismissedIds.value = next;
    }
  }
);

/** Marca o desmarca un módulo del selector. */
function toggle(name) {
  if (inProgressNames.value.has(name)) {
    return;
  }
  const next = new Set(selectedNames.value);
  if (next.has(name)) {
    next.delete(name);
  } else {
    next.add(name);
  }
  selectedNames.value = next;
}

/** Emite los nombres elegidos para que el padre los ponga a trabajar. */
function startWork() {
  const names = [...selectedNames.value].filter((name) => !inProgressNames.value.has(name));
  if (names.length === 0 || !props.connected) {
    return;
  }
  emit('work', names);
  selectedNames.value = new Set();
}

/** Envía la respuesta escrita para un worker que espera una decisión. */
function submitAnswer(projectId) {
  const value = (answers[projectId] || '').trim();
  if (!value) {
    return;
  }
  emit('answer', { projectId, answer: value });
  answers[projectId] = '';
}

/**
 * "Pasar a otro": oculta la fila terminada localmente y avisa al bridge para
 * que libere el worker (el bridge lo deja en `done`).
 */
function passToAnother(projectId) {
  emit('stop', projectId);
  dismissedIds.value = new Set([...dismissedIds.value, projectId]);
}
</script>

<template>
  <div class="space-y-3">
    <!-- Sección 1: selector de módulos con tareas pendientes. -->
    <section class="rounded-lg border border-sky/60 bg-mist p-2.5">
      <div class="flex items-center gap-2">
        <i class="fa-solid fa-list-check text-xs text-steel" aria-hidden="true"></i>
        <h3 class="text-xs font-bold uppercase tracking-wide text-navy">Módulos con tareas</h3>
      </div>

      <p v-if="pendingModules.length === 0" class="mt-1.5 text-xs text-mid">
        No hay módulos con tareas pendientes para poner a trabajar.
      </p>

      <ul v-else class="mt-2 max-h-44 space-y-0.5 overflow-y-auto pr-1">
        <li v-for="mod in pendingModules" :key="mod.name">
          <label
            class="flex items-center gap-2 rounded-md px-1.5 py-1 transition"
            :class="inProgressNames.has(mod.name)
              ? 'cursor-not-allowed opacity-60'
              : 'cursor-pointer hover:bg-ice/50'"
          >
            <input
              type="checkbox"
              class="h-4 w-4 shrink-0 accent-steel"
              :checked="selectedNames.has(mod.name)"
              :disabled="inProgressNames.has(mod.name)"
              @change="toggle(mod.name)"
            />
            <span class="flex min-w-0 flex-1 flex-col">
              <span class="truncate text-xs font-medium text-night" :title="mod.name">
                {{ mod.name }}
              </span>
              <span class="truncate text-[10px] text-steel">{{ mod.envs.join(', ') }}</span>
            </span>
            <span
              v-if="inProgressNames.has(mod.name)"
              class="shrink-0 rounded-full bg-ice px-1.5 py-0.5 text-[10px] font-semibold text-navy"
            >
              En curso
            </span>
            <span v-else class="shrink-0 text-[11px] font-semibold text-steel">{{ mod.count }}</span>
          </label>
        </li>
      </ul>

      <button
        type="button"
        class="mt-2 flex w-full items-center justify-center gap-2 rounded-md border border-navy bg-navy px-3 py-1.5 text-xs font-semibold text-white transition hover:border-mid hover:bg-mid disabled:opacity-40"
        :disabled="selectedCount === 0 || !connected"
        :title="connected ? '' : 'El bridge no está conectado'"
        @click="startWork"
      >
        <i class="fa-solid fa-play" aria-hidden="true"></i>
        Poner a trabajar ({{ selectedCount }})
      </button>
    </section>

    <!-- Sección 2: progreso de los workers. -->
    <section v-if="visibleItems.length > 0" class="space-y-2">
      <div class="flex items-center gap-2">
        <i class="fa-solid fa-diagram-project text-xs text-steel" aria-hidden="true"></i>
        <h3 class="text-xs font-bold uppercase tracking-wide text-navy">En progreso</h3>
      </div>

      <article
        v-for="item in visibleItems"
        :key="item.projectId"
        class="rounded-lg border border-sky/60 bg-white p-2.5"
      >
        <div class="flex items-center justify-between gap-2">
          <span class="min-w-0 truncate text-xs font-semibold text-night" :title="item.name">
            {{ item.name }}
          </span>
          <span
            class="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold"
            :class="STATE_CLASSES[item.state] || 'bg-ice/70 text-navy'"
          >
            {{ STATE_LABELS[item.state] || item.state }}
          </span>
        </div>

        <!-- Esperando una decisión: pregunta + respuesta. -->
        <template v-if="item.state === 'awaiting'">
          <p v-if="item.question" class="mt-1.5 whitespace-pre-line text-xs text-mid">
            {{ item.question }}
          </p>
          <div class="mt-2 flex items-center gap-1.5">
            <input
              v-model="answers[item.projectId]"
              type="text"
              class="min-w-0 flex-1 rounded-md border border-sky/70 bg-ice/50 px-2 py-1 text-xs text-night placeholder:text-sky focus:border-steel focus:outline-none focus:ring-1 focus:ring-steel/50"
              placeholder="Escribí tu decisión..."
              aria-label="Respuesta para Gizmo"
              @keyup.enter="submitAnswer(item.projectId)"
            />
            <button
              type="button"
              class="shrink-0 rounded-md border border-navy bg-navy px-2.5 py-1 text-xs font-semibold text-white transition hover:border-mid hover:bg-mid disabled:opacity-40"
              :disabled="!(answers[item.projectId] || '').trim()"
              @click="submitAnswer(item.projectId)"
            >
              Responder
            </button>
          </div>
        </template>

        <!-- Terminó: resumen + opción de pasar a otro. -->
        <template v-else-if="item.state === 'done'">
          <p v-if="item.summary" class="mt-1.5 whitespace-pre-line text-xs text-mid">
            {{ item.summary }}
          </p>
          <div class="mt-2 flex items-center justify-between gap-2">
            <span class="text-[11px] text-steel">
              <strong class="font-semibold text-night">{{ item.name }}</strong>
              terminó — ¿revisás o pasás a otro?
            </span>
            <button
              type="button"
              class="shrink-0 rounded-md border border-steel bg-white px-2.5 py-1 text-xs font-semibold text-navy transition hover:bg-ice"
              @click="passToAnother(item.projectId)"
            >
              Pasar a otro
            </button>
          </div>
        </template>

        <!-- Error: se muestra en rojo. -->
        <template v-else-if="item.state === 'error'">
          <p class="mt-1.5 flex items-start gap-1.5 text-xs text-red-700">
            <i class="fa-solid fa-triangle-exclamation mt-0.5" aria-hidden="true"></i>
            <span>{{ item.error || 'Ocurrió un error en este módulo.' }}</span>
          </p>
        </template>
      </article>
    </section>
  </div>
</template>

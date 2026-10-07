<script setup>
/**
 * TaskManagerPanel.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: ser el panel "Gestor de tareas" del menú radial. Muestra los
 * trabajos de Gizmo (un worker por módulo) con su estado, la pregunta pendiente
 * cuando espera una decisión, el resumen cuando termina y el error cuando falla.
 * Reemplaza la franja que antes vivía dentro del Chat Principal
 * (`MainConsole.vue`).
 *
 * El componente NO conoce el bridge: recibe los `workItems` ya armados y emite
 * `answer` (respuesta a una pregunta) y `stop` (pasar a otro / detener).
 */
import { computed, reactive, ref, watch } from 'vue';
import { extractNumberedOptions } from '../utils/messageFormat.js';

const props = defineProps({
  // Workers de Gizmo en curso (`gizmoWorkItems` del padre).
  workItems: {
    type: Array,
    default: () => []
  }
});

const emit = defineEmits(['answer', 'stop']);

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

// Respuestas escritas para cada worker que espera una decisión.
const answers = reactive({});
// Workers "terminados" que el usuario ya pasó de largo (se ocultan localmente).
const dismissedWorkIds = ref(new Set());

// Filas visibles: ocultamos los "Listo" que el usuario ya pasó a otro.
const visibleWorkItems = computed(() =>
  props.workItems.filter(
    (item) => !(item.state === 'done' && dismissedWorkIds.value.has(item.projectId))
  )
);

// Si un worker termina, guardamos su id como descartable; si vuelve a estar
// activo, dejamos de ocultarlo (por si se reinició para el mismo módulo).
watch(
  () => props.workItems.map((item) => `${item.projectId}:${item.state}`).join('|'),
  () => {
    const doneIds = new Set(
      props.workItems.filter((item) => item.state === 'done').map((item) => item.projectId)
    );
    const next = new Set([...dismissedWorkIds.value].filter((id) => doneIds.has(id)));
    if (next.size !== dismissedWorkIds.value.size) {
      dismissedWorkIds.value = next;
    }
  }
);

/** Envía la respuesta escrita para un worker que espera una decisión. */
function submitWorkAnswer(projectId) {
  const value = (answers[projectId] || '').trim();
  if (!value) {
    return;
  }
  emit('answer', { projectId, answer: value });
  answers[projectId] = '';
}

/** Opciones de botón para la pregunta de un worker (si trae lista numerada). */
function workItemOptions(item) {
  return extractNumberedOptions(item?.question || '');
}

/** Responde con una opción elegida (botón) a un worker que espera decisión. */
function answerWorkItem(projectId, option) {
  emit('answer', { projectId, answer: option });
  answers[projectId] = '';
}

/** "Pasar a otro": oculta la fila y avisa al bridge para que libere el worker. */
function passToAnother(projectId) {
  emit('stop', projectId);
  dismissedWorkIds.value = new Set([...dismissedWorkIds.value, projectId]);
}
</script>

<template>
  <section class="flex h-full flex-col overflow-hidden">
    <p v-if="visibleWorkItems.length === 0" class="px-3 py-6 text-center text-[11px] text-sky">
      No hay tareas en curso.
    </p>

    <div v-else class="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-3">
      <article
        v-for="item in visibleWorkItems"
        :key="item.projectId"
        class="rounded-md border border-sky/50 bg-white p-2"
      >
        <div class="flex items-center justify-between gap-2">
          <span class="min-w-0 truncate text-[11px] font-semibold text-night" :title="item.name">
            {{ item.name }}
          </span>
          <span
            class="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold"
            :class="STATE_CLASSES[item.state] || 'bg-ice/70 text-navy'"
          >
            {{ STATE_LABELS[item.state] || item.state }}
          </span>
        </div>

        <!-- Esperando una decisión: pregunta + respuesta inline. -->
        <template v-if="item.state === 'awaiting'">
          <p v-if="item.question" class="mt-1 whitespace-pre-line text-[11px] text-mid">
            {{ item.question }}
          </p>
          <!-- Opciones numeradas: un click responde la pregunta. -->
          <div v-if="workItemOptions(item).length >= 2" class="mt-1.5 flex flex-wrap gap-1.5">
            <button
              v-for="(option, optionIndex) in workItemOptions(item)"
              :key="optionIndex"
              type="button"
              class="rounded-full border border-steel/70 bg-white px-2.5 py-1 text-left text-[11px] text-navy transition hover:border-steel hover:bg-ice"
              :title="option"
              @click="answerWorkItem(item.projectId, option)"
            >
              <span class="console-font mr-1 text-steel">{{ optionIndex + 1 }}.</span>{{ option }}
            </button>
          </div>
          <div class="mt-1.5 flex items-center gap-1.5">
            <input
              v-model="answers[item.projectId]"
              type="text"
              class="min-w-0 flex-1 rounded-md border border-sky/70 bg-ice/50 px-2 py-1 text-xs text-night placeholder:text-sky focus:border-steel focus:outline-none focus:ring-1 focus:ring-steel/50"
              placeholder="Escribí tu decisión..."
              aria-label="Respuesta para Gizmo"
              @keyup.enter="submitWorkAnswer(item.projectId)"
            />
            <button
              type="button"
              class="shrink-0 rounded-md border border-navy bg-navy px-2.5 py-1 text-xs font-semibold text-white transition hover:border-mid hover:bg-mid disabled:opacity-40"
              :disabled="!(answers[item.projectId] || '').trim()"
              @click="submitWorkAnswer(item.projectId)"
            >
              Responder
            </button>
          </div>
        </template>

        <!-- Terminó: resumen + opción de pasar a otro. -->
        <template v-else-if="item.state === 'done'">
          <p v-if="item.summary" class="mt-1 whitespace-pre-line text-[11px] text-mid">
            {{ item.summary }}
          </p>
          <div class="mt-1.5 flex items-center justify-between gap-2">
            <span class="text-[10px] text-steel">
              <strong class="font-semibold text-night">{{ item.name }}</strong> terminó.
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
          <p class="mt-1 flex items-start gap-1.5 text-[11px] text-red-700">
            <i class="fa-solid fa-triangle-exclamation mt-0.5" aria-hidden="true"></i>
            <span>{{ item.error || 'Ocurrió un error en este módulo.' }}</span>
          </p>
        </template>
      </article>
    </div>
  </section>
</template>

<script setup>
/**
 * TaskManagerPanel.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: ser el panel "Gestor de tareas" del menú radial, como un
 * TABLERO KANBAN cuyas tarjetas son las TAREAS de Acme (no los módulos).
 * Cada tarjeta muestra la descripción, el módulo al que pertenece y su estado
 * (`Pendiente` / `Prueba fallida`).
 *
 * Las tarjetas se mueven de a UNA tarea: el bridge sabe qué tarea puntual está
 * trabajando cada módulo porque el agente lo avisa con el marcador
 * `[[VEGA_TASK]] #<id> working|done [[/VEGA_TASK]]` (ver `gizmoManager.js`).
 * Ese aviso llega DURANTE el turno, así que el tablero se mueve en vivo.
 *
 * QUÉ TARJETA VA EN QUÉ COLUMNA lo decide `utils/taskBoard.js` (lógica pura y
 * testeada); este componente solo dibuja y maneja la interacción.
 *
 * El componente NO conoce el bridge: recibe los `workItems` ya armados y la
 * función `fetchTasks` para traer las tareas de Acme; emite `answer`
 * (respuesta a una pregunta) y `stop` (pasar a otro / detener).
 */
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { extractNumberedOptions } from '../utils/messageFormat.js';
import { buildBoard, COLUMN_PAGE } from '../utils/taskBoard.js';

const props = defineProps({
  // Workers de Gizmo en curso (`gizmoWorkItems` del padre).
  workItems: {
    type: Array,
    default: () => []
  },
  // Trae las tareas de Acme (`fetchGizmoTasks` del padre). Devuelve
  // `{ ok, total, failedTesting, environments }`.
  fetchTasks: {
    type: Function,
    default: null
  }
});

const emit = defineEmits(['answer', 'stop']);

// Última respuesta de `fetchTasks` (`{ ok, total, failedTesting, environments }`).
const taskData = ref(null);
const loading = ref(false);
const loadError = ref('');
// Cuántas tarjetas extra pidió ver el usuario en cada columna.
const expanded = reactive({});
// Respuestas escritas para cada worker que espera una decisión.
const answers = reactive({});
// Workers terminados que el usuario ya pasó de largo (se ocultan localmente).
const dismissedWorkIds = ref(new Set());
// Tarjetas con la descripción EXPANDIDA ("Ver más").
const expandedCards = ref(new Set());
// ¿La descripción de esta tarjeta quedó recortada? Se decide MIDIENDO el DOM: es
// lo único exacto, porque cuántas líneas entran depende del ancho real de la
// columna. Un umbral de caracteres mostraría "Ver más" en tarjetas que al
// expandirse no cambian nada.
const descTruncated = reactive({});
// Referencias a los párrafos de descripción, por clave de tarjeta.
const descRefs = new Map();

/** Guarda (o borra) el párrafo de descripción de una tarjeta. */
function setDescRef(key, el) {
  if (el) {
    descRefs.set(key, el);
  } else {
    descRefs.delete(key);
  }
}

/** Recalcula qué descripciones están recortadas comparando el alto real del texto. */
function measureTruncation() {
  // Limpiamos las claves de tarjetas que ya no están en pantalla.
  for (const key of Object.keys(descTruncated)) {
    if (!descRefs.has(key)) {
      delete descTruncated[key];
    }
  }
  for (const [key, el] of descRefs) {
    if (expandedCards.value.has(key)) {
      // Expandida: no está recortada, pero conservamos el "Ver menos".
      continue;
    }
    descTruncated[key] = el.scrollHeight > el.clientHeight + 1;
  }
}

/** ¿Esta tarjeta está expandida? */
function isCardExpanded(key) {
  return expandedCards.value.has(key);
}

/** Expande o recorta la descripción de una tarjeta. */
function toggleCard(key) {
  const next = new Set(expandedCards.value);
  if (next.has(key)) {
    next.delete(key);
  } else {
    next.add(key);
  }
  expandedCards.value = next;
  nextTick(measureTruncation);
}

/** Entornos con tareas listos para mostrar. */
const environments = computed(() => {
  const list = Array.isArray(taskData.value?.environments) ? taskData.value.environments : [];
  return list
    .filter((env) => env?.ok && Array.isArray(env.modules))
    .map((env) => ({
      name: env.name,
      modules: env.modules.filter((mod) => mod?.name)
    }));
});

/** Entornos que fallaron al consultar (config incompleta, HTTP, red). */
const failedEnvironments = computed(() => {
  const list = Array.isArray(taskData.value?.environments) ? taskData.value.environments : [];
  return list
    .filter((env) => env && env.ok === false)
    .map((env) => ({ name: env.name, error: env.error || 'No se pudieron consultar las tareas' }));
});

/** Texto completo del estado de la toolbar (la barra lo trunca, el `title` lo muestra). */
const statusDetail = computed(() => {
  if (loadError.value) {
    return loadError.value;
  }
  if (failedEnvironments.value.length > 0) {
    return failedEnvironments.value.map((env) => `${env.name}: ${env.error}`).join(' · ');
  }
  return 'Tablero de tareas de Acme';
});

/**
 * Color de cada columna, tomado de la PALETA ACTIVA del tema. Va pintada la
 * COLUMNA COMPLETA (fondo + cabecera + borde); las TARJETAS no se tocan: siguen
 * con su superficie (`bg-white`), que es lo que mantiene legible la descripción.
 *
 * Los tokens son una RAMPA (`night → navy → mid → steel → sky → ice → mist`), así
 * que el tablero se lee como un degradado de "sin empezar" a "terminado": *En
 * curso* usa `steel` (el acento real de la paleta) y *Lista* el más cargado.
 *
 * CÓMO SE APLICA EL COLOR (y por qué así): las clases `vg-tone-*` viven en
 * `style.css` y usan `color-mix()` sobre `var(--color-*)`. NO se pueden usar
 * utilidades tipo `bg-steel/30`: Tailwind las resuelve en BUILD TIME y las hornea
 * como un hex de la paleta BASE, con lo que la columna NO cambiaría al cambiar de
 * paleta (verificado en el CSS compilado, ver la nota en `style.css`).
 *
 * El color del TEXTO no depende de `--vg-tone` y va aparte: en modo oscuro
 * `text-night` se remapea a texto claro (`style.css`), así que la columna roja usa
 * su par `bg-red-*` + `text-red-700`, que tiene contraste propio en los dos modos.
 *
 * ¿Qué queda fuera de la paleta? SOLO la columna *Error*: ahí el fallo es del
 * sistema, no de una tarea, y el rojo es la regla del proyecto para eso. Es la
 * única columna que NO cambia de color al cambiar de tema, a propósito.
 */
const PALETTE_SURFACES = { body: 'vg-tone-body', head: 'vg-tone-head', border: 'vg-tone-border' };
const DANGER_SURFACES = { body: 'bg-red-100', head: 'bg-red-300', border: 'border-red-300' };

const COLUMN_TONES = {
  pending: { ...PALETTE_SURFACES, tone: 'vg-tone-pending', text: 'text-night' },
  // "Prueba fallida" NO va en rojo: es una tarea PENDIENTE que volvió de testing,
  // no un fallo del sistema. Pintarla de rojo la hacía gritar más que el resto del
  // tablero y desbalanceaba la lectura, así que comparte el tono de Pendiente.
  // La distinción entre una tarea `PENDING` y una `FAILED_TESTING` queda entonces
  // en el badge de la TARJETA, que es lo único que las diferencia de un vistazo.
  failed: { ...PALETTE_SURFACES, tone: 'vg-tone-pending', text: 'text-night' },
  working: { ...PALETTE_SURFACES, tone: 'vg-tone-working', text: 'text-night' },
  awaiting: { ...PALETTE_SURFACES, tone: 'vg-tone-awaiting', text: 'text-night' },
  done: { ...PALETTE_SURFACES, tone: 'vg-tone-done', text: 'text-night' },
  // La columna Error sí es roja: ahí el fallo es del sistema, no de una tarea.
  error: { ...DANGER_SURFACES, tone: '', text: 'text-red-700' }
};

/** Tono de una columna (cae a neutro si alguna vez aparece una sin tono propio). */
function columnTone(columnId) {
  return (
    COLUMN_TONES[columnId] || {
      ...PALETTE_SURFACES,
      tone: 'vg-tone-pending',
      text: 'text-night'
    }
  );
}

/** El tablero ya resuelto: cada columna con sus tarjetas (lógica pura aparte). */
const board = computed(() =>
  buildBoard({
    workItems: props.workItems,
    environments: environments.value,
    dismissedWorkIds: dismissedWorkIds.value,
    expanded
  })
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

/** Consulta las tareas de Acme. Best-effort: un fallo se muestra, no rompe. */
async function refresh() {
  if (typeof props.fetchTasks !== 'function') {
    return;
  }
  loading.value = true;
  loadError.value = '';
  try {
    const res = await props.fetchTasks();
    if (res && res.ok === false) {
      loadError.value = res.error || 'No se pudieron consultar las tareas.';
      taskData.value = null;
    } else {
      taskData.value = res || null;
    }
  } catch (err) {
    loadError.value = err?.message || 'No se pudieron consultar las tareas.';
    taskData.value = null;
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  refresh();
  window.addEventListener('resize', measureTruncation);
});

onBeforeUnmount(() => {
  window.removeEventListener('resize', measureTruncation);
});

// Cada vez que cambia el tablero (llegan tareas, se mueve una tarjeta, se pagina)
// volvemos a medir: el recorte depende del contenido y del ancho, no de un número.
watch(board, () => nextTick(measureTruncation));

/** Muestra las siguientes tarjetas de una columna. */
function showMore(columnId) {
  expanded[columnId] = (expanded[columnId] || 0) + COLUMN_PAGE;
}

/** Opciones de botón para la pregunta de un worker (si trae lista numerada). */
function cardOptions(card) {
  return extractNumberedOptions(card?.worker?.question || '');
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

/** Responde con una opción elegida (botón) a un worker que espera decisión. */
function answerWith(projectId, option) {
  emit('answer', { projectId, answer: option });
  answers[projectId] = '';
}

/** "Pasar a otro": oculta la tarjeta y avisa al bridge para que libere el worker. */
function passToAnother(projectId) {
  emit('stop', projectId);
  dismissedWorkIds.value = new Set([...dismissedWorkIds.value, projectId]);
}

/** Fecha de entrega en formato corto (día/mes), o cadena vacía. */
function shortDate(value) {
  if (!value) {
    return '';
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value));
  return match ? `${match[3]}/${match[2]}` : String(value);
}
</script>

<template>
  <section class="flex h-full min-h-0 flex-col overflow-hidden">
    <!-- Toolbar: estado de la consulta + refresco manual de las tareas. -->
    <div class="flex shrink-0 items-center justify-between gap-2 px-3 pb-2 pt-1">
      <span class="min-w-0 truncate text-[10px] text-steel" :title="statusDetail">
        <template v-if="loading">Consultando tareas…</template>
        <template v-else-if="loadError">{{ loadError }}</template>
        <template v-else-if="failedEnvironments.length > 0">
          Sin tareas de
          {{ failedEnvironments.map((env) => `${env.name} (${env.error})`).join(', ') }}
        </template>
        <template v-else>Tablero de tareas de Acme</template>
      </span>
      <button
        type="button"
        class="shrink-0 rounded-md border border-sky/70 bg-white px-2 py-0.5 text-[10px] font-semibold text-navy transition hover:bg-ice disabled:opacity-40"
        :disabled="loading"
        title="Volver a consultar las tareas"
        @click="refresh"
      >
        <i class="fa-solid fa-rotate mr-1" aria-hidden="true"></i>Actualizar
      </button>
    </div>

    <!-- Tablero: columnas en fila, con scroll horizontal si no entran. -->
    <div class="flex min-h-0 flex-1 gap-2 overflow-x-auto px-3 pb-3">
      <div
        v-for="column in board"
        :key="column.id"
        class="flex min-h-0 min-w-0 shrink-0 grow basis-52 flex-col overflow-hidden rounded-md border"
        :class="[columnTone(column.id).tone, columnTone(column.id).body, columnTone(column.id).border]"
      >
        <!-- Cabecera de la columna: nombre + cuántas tarjetas tiene. Va un escalón
             más fuerte que el fondo, así se lee como la barra de título. -->
        <div
          class="flex shrink-0 items-center justify-between gap-2 border-b px-2 py-1.5"
          :class="[columnTone(column.id).head, columnTone(column.id).border]"
        >
          <span
            class="min-w-0 truncate text-[11px] font-semibold"
            :class="columnTone(column.id).text"
          >
            {{ column.label }}
          </span>
          <span class="shrink-0 rounded-full bg-mist px-1.5 text-[10px] font-semibold text-mid">
            {{ column.total }}
          </span>
        </div>

        <!-- Cuerpo scrolleable: las tarjetas de la columna. -->
        <div class="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-1.5">
          <p v-if="column.cards.length === 0" class="px-1 py-3 text-center text-[10px] text-mid">
            Sin tareas
          </p>

          <article
            v-for="card in column.cards"
            :key="card.key"
            class="rounded-md border p-2"
            :class="card.kind === 'error' ? 'border-red-300 bg-red-100' : 'border-sky/50 bg-white'"
          >
            <!-- Tarjeta de TAREA: descripción + módulo + estado. -->
            <template v-if="card.kind === 'task'">
              <!-- Descripción a alto FIJO (3 líneas): así todas las tarjetas miden
                   lo mismo. Si el texto no entra, aparece "Ver más". -->
              <p
                :ref="(el) => setDescRef(card.key, el)"
                class="overflow-hidden text-[11px] leading-4 text-night"
                :class="isCardExpanded(card.key) ? '' : 'max-h-12'"
                :title="card.description"
              >
                {{ card.description }}
              </p>
              <button
                v-if="descTruncated[card.key]"
                type="button"
                class="mt-0.5 text-[10px] font-semibold text-steel transition hover:text-navy"
                @click="toggleCard(card.key)"
              >
                {{ isCardExpanded(card.key) ? 'Ver menos' : 'Ver más' }}
              </button>
              <div class="mt-1.5 flex items-center justify-between gap-1.5">
                <!-- Número + entrega: la fecha acompaña al #id. -->
                <span
                  class="min-w-0 truncate text-[10px] text-steel"
                  :title="card.date ? `#${card.id} · entrega ${shortDate(card.date)}` : `#${card.id}`"
                >
                  <span class="console-font">#{{ card.id }}</span>
                  <span v-if="card.date"> · entrega {{ shortDate(card.date) }}</span>
                </span>
                <span
                  class="shrink-0 rounded-full border px-1.5 text-[10px] font-semibold"
                  :class="
                    card.isFailed
                      ? 'border-red-300 bg-red-100 text-red-700'
                      : 'border-sky/60 bg-mist text-mid'
                  "
                >
                  {{ card.statusLabel }}
                </span>
              </div>
              <!-- Dónde vive la tarea: módulo + entorno (hoy solo APP). -->
              <p
                class="mt-1 truncate text-[10px] text-mid"
                :title="`${card.module} · ${card.environment}`"
              >
                <i class="fa-solid fa-cube mr-1 text-sky" aria-hidden="true"></i>{{ card.module }}
                <span class="text-steel">· {{ card.environment }}</span>
              </p>

              <!-- Esperando una decisión: pregunta + respuesta inline. -->
              <template v-if="column.id === 'awaiting' && card.worker">
                <p v-if="card.worker.question" class="mt-1.5 whitespace-pre-line text-[11px] text-mid">
                  {{ card.worker.question }}
                </p>
                <div v-if="cardOptions(card).length >= 2" class="mt-1.5 flex flex-wrap gap-1">
                  <button
                    v-for="(option, optionIndex) in cardOptions(card)"
                    :key="optionIndex"
                    type="button"
                    class="rounded-full border border-steel/70 bg-white px-2 py-0.5 text-left text-[10px] text-navy transition hover:border-steel hover:bg-ice"
                    :title="option"
                    @click="answerWith(card.worker.projectId, option)"
                  >
                    <span class="console-font mr-1 text-steel">{{ optionIndex + 1 }}.</span>{{ option }}
                  </button>
                </div>
                <div class="mt-1.5 flex items-center gap-1">
                  <input
                    v-model="answers[card.worker.projectId]"
                    type="text"
                    class="min-w-0 flex-1 rounded-md border border-sky/70 bg-ice/50 px-2 py-1 text-[11px] text-night placeholder:text-sky focus:border-steel focus:outline-none focus:ring-1 focus:ring-steel/50"
                    placeholder="Escribí tu decisión..."
                    aria-label="Respuesta para Gizmo"
                    @keyup.enter="submitAnswer(card.worker.projectId)"
                  />
                  <button
                    type="button"
                    class="shrink-0 rounded-md border border-navy bg-navy px-2 py-1 text-[11px] font-semibold text-white transition hover:border-mid hover:bg-mid disabled:opacity-40"
                    :disabled="!(answers[card.worker.projectId] || '').trim()"
                    @click="submitAnswer(card.worker.projectId)"
                  >
                    Responder
                  </button>
                </div>
              </template>
            </template>

            <!-- Tarjeta de MÓDULO trabajando, sin tarea identificada. -->
            <template v-else-if="card.kind === 'unknown'">
              <p class="flex items-start gap-1.5 text-[11px] font-semibold text-night">
                <i class="fa-solid fa-cube mt-0.5 text-sky" aria-hidden="true"></i>
                <span class="min-w-0 truncate" :title="card.module">{{ card.module }}</span>
              </p>
              <p class="mt-1 text-[10px] text-steel">
                {{ card.stateLabel }} · tarea sin identificar
              </p>
              <template v-if="card.worker.state === 'awaiting'">
                <p v-if="card.worker.question" class="mt-1.5 whitespace-pre-line text-[11px] text-mid">
                  {{ card.worker.question }}
                </p>
                <div v-if="cardOptions(card).length >= 2" class="mt-1.5 flex flex-wrap gap-1">
                  <button
                    v-for="(option, optionIndex) in cardOptions(card)"
                    :key="optionIndex"
                    type="button"
                    class="rounded-full border border-steel/70 bg-white px-2 py-0.5 text-left text-[10px] text-navy transition hover:border-steel hover:bg-ice"
                    :title="option"
                    @click="answerWith(card.worker.projectId, option)"
                  >
                    <span class="console-font mr-1 text-steel">{{ optionIndex + 1 }}.</span>{{ option }}
                  </button>
                </div>
                <div class="mt-1.5 flex items-center gap-1">
                  <input
                    v-model="answers[card.worker.projectId]"
                    type="text"
                    class="min-w-0 flex-1 rounded-md border border-sky/70 bg-ice/50 px-2 py-1 text-[11px] text-night placeholder:text-sky focus:border-steel focus:outline-none focus:ring-1 focus:ring-steel/50"
                    placeholder="Escribí tu decisión..."
                    aria-label="Respuesta para Gizmo"
                    @keyup.enter="submitAnswer(card.worker.projectId)"
                  />
                  <button
                    type="button"
                    class="shrink-0 rounded-md border border-navy bg-navy px-2 py-1 text-[11px] font-semibold text-white transition hover:border-mid hover:bg-mid disabled:opacity-40"
                    :disabled="!(answers[card.worker.projectId] || '').trim()"
                    @click="submitAnswer(card.worker.projectId)"
                  >
                    Responder
                  </button>
                </div>
              </template>
            </template>

            <!-- Tarjeta de MÓDULO terminado: resumen + pasar a otro. -->
            <template v-else-if="card.kind === 'summary'">
              <p class="flex items-start gap-1.5 text-[11px] font-semibold text-night">
                <i
                  class="fa-solid mt-0.5 text-steel"
                  :class="card.aborted ? 'fa-circle-stop' : 'fa-circle-check'"
                  aria-hidden="true"
                ></i>
                <span class="min-w-0 truncate" :title="card.module">{{ card.module }}</span>
              </p>
              <p v-if="card.summary" class="mt-1 whitespace-pre-line text-[10px] text-mid">
                {{ card.summary }}
              </p>
              <!-- Detenido ≠ Terminó: el icono de check implicaría éxito. -->
              <p v-else-if="card.aborted" class="mt-1 text-[10px] text-steel">Detenido por vos.</p>
              <p v-else class="mt-1 text-[10px] text-steel">Terminó.</p>
              <button
                type="button"
                class="mt-1.5 w-full rounded-md border border-steel bg-white px-2 py-1 text-[10px] font-semibold text-navy transition hover:bg-ice"
                @click="passToAnother(card.worker.projectId)"
              >
                Pasar a otro
              </button>
            </template>

            <!-- Tarjeta de MÓDULO con error: el rojo se reserva para el fallo. -->
            <template v-else-if="card.kind === 'error'">
              <p class="flex items-start gap-1.5 text-[11px] font-semibold text-red-700">
                <i class="fa-solid fa-triangle-exclamation mt-0.5" aria-hidden="true"></i>
                <span class="min-w-0 truncate" :title="card.module">{{ card.module }}</span>
              </p>
              <p class="mt-1 text-[10px] text-red-700">{{ card.error }}</p>
              <button
                type="button"
                class="mt-1.5 w-full rounded-md border border-red-300 bg-white px-2 py-1 text-[10px] font-semibold text-red-700 transition hover:bg-red-100"
                @click="passToAnother(card.worker.projectId)"
              >
                Pasar a otro
              </button>
            </template>
          </article>

          <!-- Tope de render: el resto se pide a mano. -->
          <button
            v-if="column.hasMore"
            type="button"
            class="w-full rounded-md border border-sky/60 bg-white px-2 py-1 text-[10px] font-semibold text-navy transition hover:bg-ice"
            @click="showMore(column.id)"
          >
            Mostrar más ({{ column.total - column.cards.length }})
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup>
/**
 * GizmoTaskPicker.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: mostrar, DENTRO del panel "Módulos", las tareas pendientes
 * de Gizmo agrupadas POR ENTORNO. Hoy hay uno solo (`APP`): Acme dejó de
 * recibir tareas en DEMO y esa instancia se retiró del sistema. El componente
 * sigue recorriendo `environments` en vez de asumir uno, así el día que haya otro
 * no hay que reescribirlo.
 *
 * Por módulo se lista una tabla compacta de sus tareas con el número (#id), el
 * estado, el correo de quien la creó y la fecha estimada. El usuario selecciona
 * módulos y, con "Trabajar (N)", el componente emite `work` con los NOMBRES
 * elegidos; el padre (App) los manda al bridge.
 *
 * BLOQUEO DE DUPLICADOS: un módulo ya cargado en la grilla, o ya elegido en el
 * OTRO apartado ("sin tareas"), se muestra deshabilitado. La clave de identidad
 * es el nombre normalizado, así un mismo módulo no se puede elegir dos veces.
 *
 * El componente NO conoce el bridge: recibe una función `fetchTasks` que le
 * devuelve el resumen de tareas (misma fuente que la insignia del botón de
 * Gizmo). Así se mantiene desacoplado y testeable.
 *
 * Regla de color: el rojo se reserva SOLO para el peligro (tareas en estado
 * FAILED_TESTING). El resto usa la paleta del tema.
 */
import { computed, onMounted, ref } from 'vue';
import { normalizeModuleKey } from '../utils/moduleKey.js';
import { taskStatusLabel, taskTypeLabel } from '../utils/taskLabels.js';
import GizmoTokenModal from './GizmoTokenModal.vue';

const props = defineProps({
  // Función que consulta el resumen de tareas de Gizmo (requerida).
  fetchTasks: {
    type: Function,
    required: true
  },
  // Guarda y valida el token de un entorno (POST /api/gizmo/tokens). Si no
  // viene, el botón de reemplazo y el modal no se ofrecen.
  saveToken: {
    type: Function,
    default: null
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
  },
  // Claves normalizadas de los módulos YA cargados en la grilla (bloqueo).
  loadedKeys: {
    type: Array,
    default: () => []
  },
  // Claves normalizadas elegidas en el OTRO apartado (bloqueo cruzado).
  blockedKeys: {
    type: Array,
    default: () => []
  }
});

const emit = defineEmits(['work', 'selection-change']);

// Última respuesta de `fetchTasks` (`{ ok, total, failedTesting, environments }`).
const data = ref(null);
// Estado de la consulta: cargando y mensaje de error legible.
const loading = ref(false);
const error = ref('');
// Módulos elegidos: clave normalizada -> { name, env }. La clave es el nombre
// normalizado, así un mismo módulo NO se puede elegir dos veces. Guardamos el
// entorno para poder mostrar de dónde salió cada selección.
const selectedByKey = ref(new Map());

// Módulos DESPLEGADOS por el usuario, por clave `ENTORNO|modulo-normalizado`.
//
// Por defecto los módulos arrancan COMPRIMIDOS: el panel abre compacto (nombre,
// cantidad y marca de prueba fallida) y se despliega lo que hace falta. El estado
// persiste en localStorage porque el panel se DESMONTA al cerrarlo (`v-if` en
// App.vue): con estado solo en memoria, desplegar se perdería en cada cierre.
const OPEN_STORAGE_KEY = 'vega:openModules';
// Clave de la versión anterior de esta misma función, con la semántica AL REVÉS
// (guardaba los comprimidos). Se borra al leer para no dejar basura en el storage.
const LEGACY_COLLAPSED_KEY = 'vega:collapsedModules';

/** Lee los módulos desplegados guardados. Nunca lanza. */
function readOpen() {
  try {
    const storage = globalThis.localStorage;
    if (!storage) {
      return new Set();
    }
    storage.removeItem(LEGACY_COLLAPSED_KEY);
    const raw = storage.getItem(OPEN_STORAGE_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(list) ? list.filter((value) => typeof value === 'string') : []);
  } catch {
    return new Set();
  }
}

const openModules = ref(readOpen());

/** Guarda los módulos desplegados. Si el storage no da, el acordeón sigue andando. */
function persistOpen() {
  try {
    globalThis.localStorage?.setItem(OPEN_STORAGE_KEY, JSON.stringify([...openModules.value]));
  } catch {
    // Sin storage: se pierde la preferencia, pero la UI no se rompe.
  }
}

/** Clave de la fila de un módulo (el entorno entra: dos entornos no se pisan). */
function moduleRowKey(envName, moduleName) {
  return `${envName}|${normalizeModuleKey(moduleName)}`;
}

/** ¿La tabla de este módulo está desplegada? */
function isModuleOpen(envName, moduleName) {
  return openModules.value.has(moduleRowKey(envName, moduleName));
}

/** Despliega o comprime la tabla de tareas de un módulo. */
function toggleModuleOpen(envName, moduleName) {
  const key = moduleRowKey(envName, moduleName);
  const next = new Set(openModules.value);
  if (next.has(key)) {
    next.delete(key);
  } else {
    next.add(key);
  }
  openModules.value = next;
  persistOpen();
}

/** ¿Están desplegados TODOS los módulos de este entorno? */
function allModulesOpen(env) {
  const modules = Array.isArray(env?.modules) ? env.modules : [];
  return modules.length > 0 && modules.every((mod) => isModuleOpen(env.name, mod.name));
}

/** Despliega o comprime de una sola vez TODOS los módulos de un entorno. */
function toggleAllModules(env) {
  const modules = Array.isArray(env?.modules) ? env.modules : [];
  const openThemAll = !allModulesOpen(env);
  const next = new Set(openModules.value);
  for (const mod of modules) {
    const key = moduleRowKey(env.name, mod.name);
    if (openThemAll) {
      next.add(key);
    } else {
      next.delete(key);
    }
  }
  openModules.value = next;
  persistOpen();
}

// Claves bloqueadas: ya cargadas en la grilla o elegidas en el otro apartado.
const loadedKeySet = computed(() => new Set(props.loadedKeys));
const blockedKeySet = computed(() => new Set(props.blockedKeys));

/**
 * Entornos con tareas listos para mostrar. Solo incluimos entornos `ok` con
 * módulos y normalizamos los números. No deduplicamos módulos entre entornos,
 * pero cada fila calcula si está seleccionada en SU entorno, bloqueada por la
 * grilla o bloqueada por una selección en otro entorno.
 */
const environments = computed(() => {
  const list = Array.isArray(data.value?.environments) ? data.value.environments : [];
  return list
    .filter((env) => env?.ok && Array.isArray(env.modules))
    .map((env) => ({
      name: env.name,
      count: Number(env.count) || 0,
      failedTesting: Number(env.failedTesting) || 0,
      modules: env.modules
        .filter((mod) => mod?.name)
        .map((mod) => {
          const key = normalizeModuleKey(mod.name);
          const selectedEnv = selectedByKey.value.get(key)?.env;
          const isSelected = selectedEnv === env.name;
          const loaded = loadedKeySet.value.has(key);
          const blockedElsewhere = blockedKeySet.value.has(key);
          const blockedByOtherEnv = !!selectedEnv && selectedEnv !== env.name;
          let reason = '';
          if (loaded) {
            reason = 'Ya está cargado en la grilla';
          } else if (blockedElsewhere) {
            reason = 'Elegido en el otro apartado';
          } else if (blockedByOtherEnv) {
            reason = `Elegido en ${selectedEnv}`;
          }
          return {
            name: mod.name,
            count: Number(mod.count) || 0,
            failedTesting: Number(mod.failedTesting) || 0,
            nextDate: mod.nextDate || null,
            tasks: Array.isArray(mod.tasks) ? mod.tasks : [],
            isSelected,
            isBlocked: loaded || blockedElsewhere || blockedByOtherEnv,
            reason
          };
        })
    }))
    .filter((env) => env.modules.length > 0);
});

// ¿Hay algún entorno con módulos para mostrar?
const hasEnvironments = computed(() => environments.value.length > 0);

// Entornos que fallaron al consultar (config incompleta, HTTP, red). Los
// exponemos para que un problema de configuración no se confunda con "no hay
// tareas pendientes": antes se filtraban y el error quedaba oculto.
const failedEnvironments = computed(() => {
  const list = Array.isArray(data.value?.environments) ? data.value.environments : [];
  return list
    .filter((env) => env && env.ok === false)
    .map((env) => ({
      name: env.name || 'Entorno',
      error: env.error || 'Error desconocido'
    }));
});

// ¿Falló algún entorno? (config incompleta, HTTP o red)
const hasFailures = computed(() => failedEnvironments.value.length > 0);

// ---------------------------------------------------------------------------
// Reemplazo de token: un error de autenticación (401/403 o mensaje de token
// vencido) habilita el modal para pegar un token nuevo sin editar archivos.
// ---------------------------------------------------------------------------
const AUTH_ERROR_PATTERN = /401|403|autentic|vencid/i;

// Entornos que fallaron por autenticación (subconjunto de los fallidos).
const authFailedEnvironments = computed(() =>
  failedEnvironments.value.filter((env) => AUTH_ERROR_PATTERN.test(env.error || ''))
);

// Modal abierto, entornos a mostrar y bandera de auto-apertura (una por montaje).
const tokenModalOpen = ref(false);
const tokenEnvironments = ref([]);
const autoOpened = ref(false);

/** Abre el modal con los entornos indicados (o con todos los fallidos). */
function openTokenModal(envs) {
  tokenEnvironments.value =
    Array.isArray(envs) && envs.length ? envs : failedEnvironments.value;
  tokenModalOpen.value = true;
}

/** Tras guardar un token: cierra el modal y vuelve a consultar las tareas. */
function handleTokenSaved() {
  tokenModalOpen.value = false;
  refresh();
}

// Cantidad de módulos elegidos (por nombre normalizado, sin duplicar entre
// entornos) y si se puede pedir trabajo.
const selectedCount = computed(() => selectedByKey.value.size);
const canWork = computed(() => selectedCount.value > 0 && props.connected && !props.busy);

/** Devuelve las clases del badge de estado: rojo SOLO para FAILED_TESTING. */
function statusClass(status) {
  return status === 'FAILED_TESTING'
    ? 'border-red-300 bg-red-100 text-red-700'
    : 'border-sky/60 bg-ice text-mid';
}

/** Recorta una fecha ISO a su parte de día; sin fecha muestra un guion. */
function shortDate(value) {
  if (typeof value !== 'string' || !value) {
    return '—';
  }
  return value.slice(0, 10);
}

/**
 * Formatea una fecha ISO como `YYYY-MM-DD HH:MM` en hora LOCAL (para la fecha
 * de creación, que sí trae hora). Si no es una fecha válida, cae a `shortDate`.
 */
function shortDateTime(value) {
  if (typeof value !== 'string' || !value) {
    return '—';
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return shortDate(value);
  }
  const pad = (number) => String(number).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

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

  // Auto-abrimos el modal UNA vez por montaje si algún entorno falló por
  // autenticación (token vencido). Sólo si el padre nos dio `saveToken`.
  if (!autoOpened.value && props.saveToken && authFailedEnvironments.value.length > 0) {
    autoOpened.value = true;
    openTokenModal(authFailedEnvironments.value);
  }
}

/** Avisa al padre las claves elegidas (para bloquearlas en el otro apartado). */
function emitSelection() {
  emit('selection-change', [...selectedByKey.value.keys()]);
}

/**
 * Alterna un módulo dentro/fuera de la selección (clave: nombre normalizado).
 * Si ya está elegido en el OTRO entorno, la fila está bloqueada y no hace nada.
 */
function toggle(envName, modName) {
  const key = normalizeModuleKey(modName);
  const next = new Map(selectedByKey.value);
  const selectedEnv = next.get(key)?.env;
  if (selectedEnv === envName) {
    next.delete(key);
  } else if (
    selectedEnv !== undefined ||
    loadedKeySet.value.has(key) ||
    blockedKeySet.value.has(key)
  ) {
    // Bloqueado (otro entorno, grilla o el otro apartado): no se toca.
    return;
  } else {
    next.set(key, { name: modName, env: envName });
  }
  selectedByKey.value = next;
  emitSelection();
}

/** Emite los nombres elegidos (deduplicados) y limpia la selección. */
function work() {
  if (!canWork.value) {
    return;
  }
  emit('work', [...selectedByKey.value.values()].map((entry) => entry.name));
  selectedByKey.value = new Map();
  emitSelection();
}

onMounted(refresh);
</script>

<template>
  <section class="rounded-lg border border-sky/60 bg-mist p-2">
    <!-- Cabecera: título + punto de conexión + botón de refrescar. -->
    <div class="flex items-center justify-between gap-2">
      <span class="flex items-center gap-1.5 text-[11px] font-semibold text-night">
        <i class="fa-solid fa-list-check text-steel" aria-hidden="true"></i>
        Módulos con tareas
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

    <template v-else>
      <!-- Entornos que fallaron: mostramos el error REAL (config incompleta,
           HTTP, red) en vez de ocultarlo como "no hay tareas pendientes". -->
      <div v-if="hasFailures" class="mt-1.5 space-y-1">
        <p
          v-for="env in failedEnvironments"
          :key="env.name"
          class="flex items-start gap-1.5 text-[11px] text-red-700"
        >
          <i class="fa-solid fa-triangle-exclamation mt-0.5" aria-hidden="true"></i>
          <span><span class="font-semibold">{{ env.name }}:</span> {{ env.error }}</span>
        </p>
        <!-- Reemplazo manual del token: abre el modal con los entornos fallidos. -->
        <button
          v-if="saveToken"
          type="button"
          class="flex items-center gap-1.5 rounded-md border border-steel bg-white px-2 py-1 text-[11px] font-semibold text-navy transition hover:bg-ice"
          title="Reemplazar el token de un entorno vencido"
          aria-label="Reemplazar token"
          @click="openTokenModal(failedEnvironments)"
        >
          <i class="fa-solid fa-key" aria-hidden="true"></i>
          Reemplazar token
        </button>
      </div>

      <!-- Estado: sin módulos con tareas (solo si no hubo fallos). -->
      <p v-if="!hasEnvironments && !hasFailures" class="mt-1.5 text-[11px] text-sky">
        No hay módulos con tareas pendientes.
      </p>

      <!-- Una sección por entorno (hoy solo APP). En pantallas anchas van en dos
           columnas; si no, se apilan. El panel padre scrollea si hay mucho. -->
      <!-- Los entornos se muestran en fila SOLO si ambos traen contenido. Si uno
           falló o no tiene tareas, el que queda ocupa todo el ancho (sin hueco). -->
      <div
        v-if="hasEnvironments"
        class="mt-2 grid grid-cols-1 gap-2"
        :class="environments.length >= 2 ? 'lg:grid-cols-2' : ''"
      >
        <section
          v-for="env in environments"
          :key="env.name"
          class="overflow-hidden rounded-md border border-sky/60 bg-white"
        >
          <!-- Cabecera del entorno: nombre + total + marca de FAILED_TESTING. -->
          <header class="flex items-center justify-between gap-2 border-b border-sky/50 bg-ice/50 px-2 py-1">
            <span class="flex items-center gap-1.5 text-[11px] font-semibold text-night">
              <i class="fa-solid fa-layer-group text-steel" aria-hidden="true"></i>
              {{ env.name }}
            </span>
            <span class="flex items-center gap-1.5 text-[10px] text-mid">
              <button
                type="button"
                class="shrink-0 rounded px-1.5 py-0.5 font-semibold text-steel transition hover:bg-ice hover:text-navy"
                :title="
                  allModulesOpen(env)
                    ? 'Comprimir todos los módulos'
                    : `Expandir los ${env.modules.length} módulos`
                "
                @click="toggleAllModules(env)"
              >
                <i
                  class="fa-solid mr-1"
                  :class="allModulesOpen(env) ? 'fa-angles-up' : 'fa-angles-down'"
                  aria-hidden="true"
                ></i>{{ allModulesOpen(env) ? 'Comprimir todo' : 'Expandir todo' }}
              </button>
              <span class="rounded-full bg-ice px-1.5 py-0.5" :title="`${env.count} tareas pendientes`">
                {{ env.count }}
              </span>
              <span
                v-if="env.failedTesting > 0"
                class="flex items-center gap-1 rounded-full border border-red-300 bg-red-100 px-1.5 py-0.5 text-red-700"
                :title="`${env.failedTesting} en prueba fallida`"
              >
                <i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
                {{ env.failedTesting }}
              </span>
            </span>
          </header>

          <div class="divide-y divide-sky/40">
            <!-- Módulo: fila seleccionable + tabla de sus tareas. -->
            <div v-for="mod in env.modules" :key="`${env.name}-${mod.name}`" class="p-2">
              <!-- El caret va APARTE de la fila: la fila ya es un botón de
                   selección y un <button> dentro de otro no es HTML válido. -->
              <div class="flex items-center gap-1">
                <button
                  type="button"
                  class="shrink-0 rounded p-0.5 text-sky transition hover:bg-ice hover:text-navy"
                  :aria-expanded="isModuleOpen(env.name, mod.name)"
                  :aria-label="`${isModuleOpen(env.name, mod.name) ? 'Comprimir' : 'Expandir'} ${mod.name}`"
                  :title="
                    isModuleOpen(env.name, mod.name)
                      ? `Comprimir ${mod.name}`
                      : `Expandir ${mod.name} (${mod.count} tareas)`
                  "
                  @click="toggleModuleOpen(env.name, mod.name)"
                >
                  <i
                    class="fa-solid text-[9px]"
                    :class="isModuleOpen(env.name, mod.name) ? 'fa-chevron-down' : 'fa-chevron-right'"
                    aria-hidden="true"
                  ></i>
                </button>
                <button
                  type="button"
                  class="flex min-w-0 flex-1 items-center gap-1.5 rounded px-1 py-0.5 text-left transition"
                  :class="
                    mod.isSelected
                      ? 'bg-navy text-white'
                      : mod.isBlocked
                        ? 'cursor-not-allowed text-sky'
                        : 'text-night hover:bg-ice'
                  "
                  :disabled="mod.isBlocked"
                  :title="mod.reason || `${mod.name} · ${mod.count} tareas`"
                  :aria-pressed="mod.isSelected"
                  @click="toggle(env.name, mod.name)"
                >
                  <i
                    class="fa-solid"
                    :class="mod.isSelected ? 'fa-square-check' : mod.isBlocked ? 'fa-lock' : 'fa-square'"
                    aria-hidden="true"
                  ></i>
                  <span class="min-w-0 flex-1 truncate text-[11px] font-semibold">{{ mod.name }}</span>
                  <span
                    class="rounded-full px-1.5 text-[10px]"
                    :class="mod.isSelected ? 'bg-white/20 text-white' : 'bg-ice/70 text-mid'"
                  >
                    {{ mod.count }}
                  </span>
                  <span
                    v-if="mod.failedTesting > 0"
                    class="flex items-center gap-1 text-[10px]"
                    :class="mod.isSelected ? 'text-white' : 'text-red-700'"
                    :title="`${mod.failedTesting} en prueba fallida`"
                  >
                    <i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
                    {{ mod.failedTesting }}
                  </span>
                </button>
              </div>

              <!-- Tabla compacta de tareas: id, estado, tipo, creador, creada y entrega.
                   Con `v-if` las tablas comprimidas NO se renderizan: con varios
                   módulos de 20 tareas eso es la diferencia entre scrollear y no. -->
              <div v-if="isModuleOpen(env.name, mod.name)" class="mt-1 overflow-x-auto">
                <table class="w-full min-w-[520px] table-fixed border-collapse text-[10px]">
                  <thead>
                    <tr class="text-left text-sky">
                      <th class="w-9 px-1 py-0.5 font-medium">#</th>
                      <th class="w-24 px-1 py-0.5 font-medium">Estado</th>
                      <th class="w-16 px-1 py-0.5 font-medium">Tipo</th>
                      <th class="px-1 py-0.5 font-medium">Creador</th>
                      <th class="w-28 px-1 py-0.5 font-medium">Creada</th>
                      <th class="w-20 px-1 py-0.5 font-medium">Entrega</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="task in mod.tasks" :key="`${mod.name}-${task.id}`" class="border-t border-sky/30">
                      <td class="px-1 py-0.5 text-mid">{{ task.id ?? '—' }}</td>
                      <td class="px-1 py-0.5">
                        <span
                          class="inline-block rounded border px-1 py-0.5 text-[9px] font-semibold"
                          :class="statusClass(task.status)"
                        >
                          {{ taskStatusLabel(task.status) }}
                        </span>
                      </td>
                      <td class="px-1 py-0.5 text-mid" :title="task.issueType || ''">{{ taskTypeLabel(task.issueType) }}</td>
                      <td class="px-1 py-0.5 text-night">
                        <span class="block truncate" :title="task.email">{{ task.email || '—' }}</span>
                      </td>
                      <td class="px-1 py-0.5 text-mid" :title="task.createdAt || ''">{{ shortDateTime(task.createdAt) }}</td>
                      <td class="px-1 py-0.5 text-mid" :title="task.date || ''">{{ shortDate(task.date) }}</td>
                    </tr>
                    <tr v-if="mod.tasks.length === 0">
                      <td colspan="6" class="px-1 py-0.5 text-sky">Sin detalle de tareas.</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </section>
      </div>

      <!-- Acción: trabajar en los módulos elegidos (solo con entornos OK). -->
      <button
        v-if="hasEnvironments"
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

  <!-- Modal para reemplazar tokens vencidos (valida contra el bridge). -->
  <GizmoTokenModal
    :open="tokenModalOpen"
    :environments="tokenEnvironments"
    :save-token="saveToken"
    @close="tokenModalOpen = false"
    @saved="handleTokenSaved"
  />
</template>

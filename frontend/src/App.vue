<script setup>
/**
 * App.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: componente raíz del dashboard. Conecta el composable
 * useBridge con los componentes de la interfaz y coordina las acciones del
 * usuario.
 *
 * El shell es una columna de altura completa (h-screen): barra de control
 * arriba, y debajo un layout de dos columnas (barra lateral de módulos +
 * grilla central de cámaras). La consola principal queda anclada al pie.
 *
 * La grilla central muestra TODOS los módulos cargados a la vez, cada uno con
 * su consola y su barra de comando. No hay vista previa con iframe ni
 * activación manual: la activación es automática.
 */
import { computed, ref, watch } from 'vue';
import { useBridge } from './composables/useBridge.js';
import ControlBar from './components/ControlBar.vue';
import ModuleSidebar from './components/ModuleSidebar.vue';
import ModulePicker from './components/ModulePicker.vue';
import CameraGrid from './components/CameraGrid.vue';
import MainConsole from './components/MainConsole.vue';
import GizmoAssistant from './components/GizmoAssistant.vue';

// Claves de localStorage PROPIAS de Vega para la lista de módulos cargados y
// el módulo resaltado.
const MODULES_KEY = 'vega:modules';
const SELECTED_KEY = 'vega:selectedModule';

// Estado y acciones que vienen del bridge (WebSocket + REST).
const {
  projects,
  statuses,
  logs,
  connected,
  lastError,
  gizmoModules,
  scan,
  fetchGizmoTasks,
  promptAgent,
  sendPrompt,
  sendGizmoChat,
  clearLogs,
  startGizmoWork,
  answerGizmo,
  stopGizmo
} = useBridge();

/** Lee del localStorage la lista de módulos cargados (best-effort). */
function loadModules() {
  try {
    const raw = localStorage.getItem(MODULES_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Lee del localStorage el id del módulo resaltado (best-effort). */
function loadSelectedId() {
  try {
    return localStorage.getItem(SELECTED_KEY) || null;
  } catch {
    return null;
  }
}

// Ruta base que se va a escanear (valor inicial de ejemplo).
const basePath = ref('C:\\projects');
// Raíz del workspace: es el `cwd` de la consola principal (`__main__`). Por
// defecto, la última ruta base escaneada.
const workspaceRoot = ref(basePath.value);
// Módulos cargados (persistidos) y el id resaltado en la grilla.
const loadedModules = ref(loadModules());
const highlightedId = ref(loadSelectedId());
// ¿Está abierto el modal de selección de módulos?
const pickerOpen = ref(false);
// ¿Está colapsada la barra lateral de módulos?
const sidebarCollapsed = ref(false);
// Id del módulo en modo "foco" (null = grilla normal).
const focusedId = ref(null);

// Persistimos la lista de módulos; si queda vacía, limpiamos el resaltado.
watch(
  loadedModules,
  (modules) => {
    try {
      localStorage.setItem(MODULES_KEY, JSON.stringify(modules));
    } catch {
      // Persistencia best-effort: la sesión sigue aunque falle.
    }
    if (modules.length === 0) {
      highlightedId.value = null;
    }
  },
  { deep: true }
);

// Persistimos (o borramos) el id del módulo resaltado.
watch(highlightedId, (id) => {
  try {
    if (id) {
      localStorage.setItem(SELECTED_KEY, id);
    } else {
      localStorage.removeItem(SELECTED_KEY);
    }
  } catch {
    // Persistencia best-effort.
  }
});

// Dispara el escaneo de la ruta base. Si sale bien, actualizamos la raíz del
// workspace y abrimos el selector de módulos.
async function handleScan() {
  const result = await scan(basePath.value);
  if (result?.ok && result.data?.basePath) {
    workspaceRoot.value = result.data.basePath;
  }
  if (result?.ok) {
    pickerOpen.value = true;
  }
}

// Confirma la selección del modal: reemplaza los módulos cargados.
function handlePickerConfirm(selected) {
  loadedModules.value = selected;
  pickerOpen.value = false;
  if (!selected.some((module) => module.id === highlightedId.value)) {
    highlightedId.value = selected[0]?.id || null;
  }
}

// Resalta un módulo en la grilla (además la grilla lo trae a la vista).
// Si hay un módulo en foco, el foco pasa al módulo seleccionado.
function handleSelectModule(id) {
  highlightedId.value = id;
  if (focusedId.value) {
    focusedId.value = id;
  }
}

// Entra en modo "trabajar solo este módulo".
function handleFocus(id) {
  focusedId.value = id;
}

// Vuelve a la grilla completa.
function handleUnfocus() {
  focusedId.value = null;
}

// Quita un módulo de la lista; si era el resaltado, pasa al primero.
function handleRemoveModule(id) {
  loadedModules.value = loadedModules.value.filter((module) => module.id !== id);
  if (highlightedId.value === id) {
    highlightedId.value = loadedModules.value[0]?.id || null;
  }
  // Si el módulo quitado era el que estaba en foco, volvemos a la grilla.
  if (focusedId.value === id) {
    focusedId.value = null;
  }
}

// Envía un prompt escrito en una tarjeta de cámara al bridge.
function handleAgentPrompt({ project, message }) {
  promptAgent(project, message);
}

// Limpia la consola de un módulo (o de `__main__`).
function handleClearLogs(id) {
  clearLogs(id);
}

/**
 * Envía una instrucción desde la consola principal. La activación de un módulo
 * es automática en el bridge (al recibir el prompt), así que acá sólo reenviamos.
 */
function handleMainSend({ projectId, cwd, message, attachments }) {
  // El asistente Gizmo usa su propio canal de chat (sesión continua). No arranca
  // ninguna cámara y, por ahora, no acepta adjuntos.
  if (projectId === '__gizmo__') {
    sendGizmoChat({ targetId: '__gizmo__', cwd, name: 'Gizmo', message });
    return;
  }
  // El orquestador (`__main__`) y los módulos reales van por `agent:prompt`.
  sendPrompt({ projectId, cwd, message, attachments });
}

/**
 * Replica exacta de `slugifyPath` del bridge (scanner.js). La necesitamos para
 * poder sintetizar el id de un módulo que todavía no fue escaneado, de modo que
 * el id coincida con el que generaría el bridge para la misma ruta.
 */
function slugifyPath(absolutePath) {
  return absolutePath
    .replace(/[\\/]+/g, '-')
    .replace(/[^a-zA-Z0-9._-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase();
}

/**
 * Convierte el NOMBRE de un módulo de tarea (ej. `MOVILNET-SELLER`) en un
 * objetivo de trabajo. Prefiere un proyecto ya escaneado; si no lo encuentra,
 * sintetiza uno apuntando a `C:\projects\<nombre>` con el mismo id que
 * produciría el bridge.
 */
function resolveGizmoTarget(name) {
  const found = projects.value.find(
    (project) => project.name.toLowerCase() === name.toLowerCase()
  );
  if (found) {
    return { ...found };
  }
  const path = 'C:\\projects\\' + name;
  return {
    id: slugifyPath(path),
    name,
    path,
    kind: 'unknown',
    hasPackageJson: false,
    hasGit: false
  };
}

/**
 * Pone a trabajar a Gizmo sobre los módulos elegidos. Agrega a la grilla los
 * módulos que falten (para ver su consola) y luego arranca los workers.
 */
function handleGizmoWork(names) {
  const targets = [];
  const missing = [];
  for (const name of names || []) {
    const target = resolveGizmoTarget(name);
    targets.push({ projectId: target.id, cwd: target.path, name: target.name });
    if (!loadedModules.value.some((module) => module.id === target.id)) {
      missing.push(target);
    }
  }
  if (missing.length > 0) {
    loadedModules.value = [...loadedModules.value, ...missing];
  }
  startGizmoWork(targets);
}

/** Reenvía la respuesta a una pregunta pendiente de un worker de Gizmo. */
function handleGizmoAnswer({ projectId, answer }) {
  answerGizmo(projectId, answer);
}

/** Detiene el worker de Gizmo de un módulo. */
function handleGizmoStop(projectId) {
  stopGizmo(projectId);
}

// Une el estado de cada worker (`gizmoModules`) con su nombre de módulo cargado
// para que la interfaz de trabajo pueda mostrar filas legibles. Se excluyen los
// objetivos virtuales (p. ej. `__gizmo__`), que no son módulos reales.
const gizmoWorkItems = computed(() =>
  Object.values(gizmoModules)
    .filter((entry) => loadedModules.value.some((module) => module.id === entry.projectId))
    .map((entry) => {
      const module = loadedModules.value.find((m) => m.id === entry.projectId);
      return {
        projectId: entry.projectId,
        name: module?.name || entry.name || entry.projectId,
        state: entry.state,
        question: entry.question,
        summary: entry.summary,
        error: entry.error
      };
    })
);
</script>

<template>
  <!-- Shell de altura completa: sin márgenes exteriores desperdiciados. El
       fondo `ice` y el degradado vienen del body; el shell queda transparente. -->
  <div class="flex h-screen flex-col overflow-hidden bg-transparent text-night">
    <ControlBar
      v-model:base-path="basePath"
      :connected="connected"
      @scan="handleScan"
    />

    <!-- Aviso del último error del bridge, si hubo. Único uso semántico del rojo. -->
    <p
      v-if="lastError"
      class="flex items-center gap-2 border-b border-red-300 bg-red-100 px-3 py-1.5 text-[11px] text-red-700 sm:px-4"
    >
      <i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
      {{ lastError }}
    </p>

    <!-- Layout principal: barra lateral de módulos + grilla central de cámaras. -->
    <div class="flex min-h-0 flex-1">
      <ModuleSidebar
        :modules="loadedModules"
        :statuses="statuses"
        :selected-id="highlightedId"
        :collapsed="sidebarCollapsed"
        @select="handleSelectModule"
        @remove="handleRemoveModule"
        @add="pickerOpen = true"
        @toggle-collapse="sidebarCollapsed = !sidebarCollapsed"
      />

      <main class="flex min-w-0 flex-1 flex-col overflow-hidden">
        <CameraGrid
          :modules="loadedModules"
          :statuses="statuses"
          :logs="logs"
          :highlighted-id="highlightedId"
          :focused-id="focusedId"
          @agent-prompt="handleAgentPrompt"
          @clear-logs="handleClearLogs"
          @focus="handleFocus"
          @unfocus="handleUnfocus"
        />
      </main>
    </div>

    <!-- Consola principal anclada al pie de la ventana (plegable). -->
    <MainConsole
      :projects="loadedModules"
      :workspace-root="workspaceRoot"
      :logs="logs"
      :statuses="statuses"
      :connected="connected"
      @send="handleMainSend"
      @clear-logs="handleClearLogs"
    />

    <!-- Modal para elegir qué proyectos cargar como módulos. -->
    <ModulePicker
      :projects="projects"
      :loaded-ids="loadedModules.map((module) => module.id)"
      :open="pickerOpen"
      @confirm="handlePickerConfirm"
      @close="pickerOpen = false"
    />

    <!-- Asistente flotante de Gizmo (tareas pendientes y trabajo por módulo).
         Va al final para quedar por encima del resto de la interfaz. -->
    <GizmoAssistant
      :fetch-tasks="fetchGizmoTasks"
      :gizmo-modules="gizmoModules"
      :work-items="gizmoWorkItems"
      :connected="connected"
      @work="handleGizmoWork"
      @answer="handleGizmoAnswer"
      @stop="handleGizmoStop"
    />
  </div>
</template>

<script setup>
/**
 * App.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: componente raíz del dashboard. Conecta el composable
 * useBridge con los componentes de la interfaz y coordina las acciones del
 * usuario.
 *
 * El shell es una columna de altura completa (h-screen) cuya vista principal
 * es sólo la grilla de cámaras. Un menú radial flotante (botón + satélites)
 * abre, de a un panel por vez, los módulos, el chat principal, el monitoreo de
 * consumo y las normativas.
 *
 * La grilla central muestra TODOS los módulos cargados a la vez, cada uno con
 * su consola y su barra de comando. No hay vista previa con iframe ni
 * activación manual: la activación es automática.
 */
import { computed, ref, watch } from 'vue';
import { useBridge } from './composables/useBridge.js';
import ModulePicker from './components/ModulePicker.vue';
import CameraGrid from './components/CameraGrid.vue';
import MainConsole from './components/MainConsole.vue';
import RadialMenu from './components/RadialMenu.vue';
import ModulesPanel from './components/ModulesPanel.vue';
import PanelPlaceholder from './components/PanelPlaceholder.vue';

// Claves de localStorage PROPIAS de Vega para la lista de módulos cargados, el
// módulo resaltado y la ruta base.
const MODULES_KEY = 'vega:modules';
const SELECTED_KEY = 'vega:selectedModule';
const BASE_PATH_KEY = 'vega:basePath';

// Ruta base por defecto: las apps servidas por nginx viven acá. No hay UI para
// cambiarla; si existe un valor previo en localStorage, se respeta.
const DEFAULT_BASE_PATH = 'C:\\projects';

/** Lee la ruta base guardada o cae al valor por defecto (best-effort). */
function loadBasePath() {
  try {
    return localStorage.getItem(BASE_PATH_KEY) || DEFAULT_BASE_PATH;
  } catch {
    return DEFAULT_BASE_PATH;
  }
}

// Estado y acciones que vienen del bridge (WebSocket + REST).
const {
  projects,
  statuses,
  logs,
  connected,
  lastError,
  gizmoModules,
  gizmoTargets,
  fetchGizmoTasks,
  sendPrompt,
  sendGizmoChat,
  clearLogs,
  appendUserMessage,
  appendSystemMessage,
  answerGizmo,
  stopGizmo,
  stop,
  startGizmoWorkByName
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

// Ruta base que se usa como `cwd` para resolver los módulos con tareas.
const basePath = ref(loadBasePath());
// Raíz del workspace: es el `cwd` de la consola principal (`__main__`) y del
// chat de Gizmo. Coincide con la ruta base.
const workspaceRoot = ref(basePath.value);
// Módulos cargados (persistidos) y el id resaltado en la grilla.
const loadedModules = ref(loadModules());
const highlightedId = ref(loadSelectedId());
// ¿Está abierto el modal de selección de módulos?
const pickerOpen = ref(false);
// Id del módulo en modo "foco" (null = grilla normal).
const focusedId = ref(null);
// Estado del menú radial: si está desplegado y cuál es el panel activo. Vive
// acá para que abrir/cerrar no reinicie la sesión y para elegir qué componente
// llena el slot del menú. La app ENTRA con el panel Módulos abierto: la grilla
// vacía no es el estado de bienvenida.
const menuOpen = ref(true);
const activePanel = ref('modules');
// Objetivo del Chat Principal. Gizmo es el objetivo por defecto.
const chatTarget = ref('__gizmo__');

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

// Confirma la selección del modal: reemplaza los módulos cargados.
function handlePickerConfirm(selected) {
  loadedModules.value = selected;
  pickerOpen.value = false;
  if (!selected.some((module) => module.id === highlightedId.value)) {
    highlightedId.value = selected[0]?.id || null;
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

// Envía un prompt escrito en una tarjeta de cámara al worker de Gizmo de ESE
// módulo (con sus adjuntos opcionales). El eco local del mensaje se agrega solo
// si hay texto.
function handleModulePrompt({ project, message, attachments }) {
  if (message) {
    appendUserMessage(project.id, message);
  }
  // Un mensaje que arranca con `/` es un comando de opencode: se ejecuta como
  // comando (`--command`) por el camino de procesos, no como chat de Gizmo. El
  // bridge valida el nombre y avisa si el comando no existe.
  const isCommand = typeof message === 'string' && message.trim().startsWith('/');
  const ok = isCommand
    ? sendPrompt({ projectId: project.id, cwd: project.path, message, attachments })
    : sendGizmoChat({
        targetId: project.id,
        cwd: project.path,
        name: project.name,
        message,
        attachments
      });
  if (!ok) {
    appendSystemMessage(project.id, 'No se pudo enviar: el bridge no está conectado.');
  }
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
    // Eco local del mensaje del usuario (el bridge no lo reemite). Solo si hay
    // texto: los adjuntos no se soportan en el chat de Gizmo.
    if (message) {
      appendUserMessage('__gizmo__', message);
    }
    sendGizmoChat({ targetId: '__gizmo__', cwd, name: 'Gizmo', message });
    return;
  }
  // El orquestador (`__main__`) y los módulos reales van por `agent:prompt`.
  sendPrompt({ projectId, cwd, message, attachments });
}

/**
 * Abre/cierra el menú radial desde el botón principal. Al cerrarlo se colapsan
 * todos los satélites y se cierra el panel activo.
 */
function handleMenuToggle() {
  menuOpen.value = !menuOpen.value;
  if (!menuOpen.value) {
    activePanel.value = null;
  }
}

/** Activa el panel elegido; sólo puede haber uno activo a la vez. */
function handleSelectPanel(id) {
  if (id === 'chat') {
    // El Chat Principal siempre arranca apuntando a Gizmo.
    chatTarget.value = '__gizmo__';
  }
  activePanel.value = id;
}

/** Cierra el panel activo sin colapsar el menú. */
function handleClosePanel() {
  activePanel.value = null;
}

/** Reenvía la respuesta a una pregunta pendiente de un worker de Gizmo. */
function handleGizmoAnswer({ projectId, answer }) {
  answerGizmo(projectId, answer);
}

/** Detiene el worker de Gizmo de un módulo. */
function handleGizmoStop(projectId) {
  stopGizmo(projectId);
}

/**
 * Quita un módulo del dashboard: suelta su worker de Gizmo, detiene el proceso
 * del módulo (si corresponde), lo saca de la lista cargada y limpia el
 * resaltado/foco si era el elegido. Los watchers de `loadedModules` y
 * `highlightedId` persisten el cambio en localStorage. Así, tras recargar la
 * página, un módulo "trabado" siempre se puede sacar.
 */
function handleRemoveModule(moduleId) {
  if (!moduleId) {
    return;
  }
  const project = loadedModules.value.find((module) => module.id === moduleId);
  // El worker de Gizmo se detiene siempre; el proceso del módulo, si existe.
  stopGizmo(moduleId);
  if (project) {
    stop(project);
  }
  loadedModules.value = loadedModules.value.filter((module) => module.id !== moduleId);
  if (highlightedId.value === moduleId) {
    highlightedId.value = null;
  }
  if (focusedId.value === moduleId) {
    focusedId.value = null;
  }
}

/**
 * Arranca workers de Gizmo a partir de los NOMBRES de módulo elegidos en el
 * panel Módulos. El bridge los resuelve contra la ruta base y responde con
 * `gizmo:targets`; el watcher de abajo levanta las cámaras correspondientes.
 */
function handleGizmoWorkByName(names) {
  const ok = startGizmoWorkByName(names, basePath.value);
  if (!ok) {
    appendSystemMessage('__gizmo__', 'No se pudo pedir trabajo: el bridge no está conectado.');
  }
}

// ¿Gizmo (chat) está ocupado con un turno? Se usa para bloquear el botón de
// trabajo del panel Módulos mientras hay una respuesta en curso.
const gizmoChatBusy = computed(() => {
  const state = gizmoModules['__gizmo__']?.state;
  return state === 'working' || state === 'queued';
});

// Objetivos virtuales que no son módulos reales y no deben aparecer como
// trabajos (el worker de chat de Gizmo es `__gizmo__`).
const VIRTUAL_TARGETS = ['__main__', '__gizmo__'];

// Une el estado de cada worker (`gizmoModules`) con el nombre de su módulo (si
// está cargado) para que la franja del chat muestre filas legibles. El bridge
// resuelve los workers contra las carpetas reales, así que NO filtramos por
// módulos cargados: puede haber workers de carpetas que no están en la grilla.
const gizmoWorkItems = computed(() =>
  Object.values(gizmoModules)
    .filter((entry) => entry.projectId && !VIRTUAL_TARGETS.includes(entry.projectId))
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

// Cuando Gizmo pide trabajar módulos por nombre, el bridge los resuelve contra
// la ruta base y emite `gizmo:targets`. Por cada objetivo NUEVO cargamos un
// módulo, así aparecen sus cámaras y los procesos corren EN PARALELO. Nunca
// duplicamos un id que ya esté en la lista.
watch(gizmoTargets, (targets) => {
  for (const target of targets) {
    if (!target?.projectId) {
      continue;
    }
    if (loadedModules.value.some((module) => module.id === target.projectId)) {
      continue;
    }
    loadedModules.value.push({
      id: target.projectId,
      name: target.name,
      path: target.cwd,
      kind: target.kind || 'module',
      hasPackageJson: !!target.hasPackageJson,
      hasGit: !!target.hasGit
    });
  }
});
</script>

<template>
  <!-- Shell de altura completa: sin márgenes exteriores desperdiciados. El
       fondo `ice` y el degradado vienen del body; el shell queda transparente. -->
  <div class="flex h-screen flex-col overflow-hidden bg-transparent text-night">
    <!-- Vista principal: sólo la grilla de cámaras a pantalla completa. -->
    <main class="flex min-h-0 flex-1 flex-col overflow-hidden">
      <CameraGrid
        :modules="loadedModules"
        :statuses="statuses"
        :logs="logs"
        :highlighted-id="highlightedId"
        :focused-id="focusedId"
        :gizmo-modules="gizmoModules"
        @module-prompt="handleModulePrompt"
        @clear-logs="handleClearLogs"
        @focus="handleFocus"
        @unfocus="handleUnfocus"
        @answer="handleGizmoAnswer"
        @remove="handleRemoveModule"
      />
    </main>

    <!-- Modal para elegir qué proyectos cargar como módulos. -->
    <ModulePicker
      :projects="projects"
      :loaded-ids="loadedModules.map((module) => module.id)"
      :open="pickerOpen"
      @confirm="handlePickerConfirm"
      @close="pickerOpen = false"
    />

    <!-- Menú radial: botón flotante + satélites + panel activo (slot). El
         contenido del slot lo decide `activePanel`. Va al final para quedar por
         encima del resto. -->
    <RadialMenu
      :open="menuOpen"
      :active-panel="activePanel"
      @toggle="handleMenuToggle"
      @select-panel="handleSelectPanel"
      @close-panel="handleClosePanel"
    >
      <!-- Módulos: el selector de "Módulos con tareas". Elegir chips y
           "Trabajar" arranca los workers vía `gizmo:work`. -->
      <ModulesPanel
        v-if="activePanel === 'modules'"
        :connected="connected"
        :last-error="lastError"
        :busy="gizmoChatBusy"
        :fetch-tasks="fetchGizmoTasks"
        @work="handleGizmoWorkByName"
      />

      <!-- Chat Principal: consola de chat. Arranca VACÍA: el primer turno lo
           dispara el primer mensaje del usuario. -->
      <MainConsole
        v-else-if="activePanel === 'chat'"
        :projects="loadedModules"
        :workspace-root="workspaceRoot"
        :logs="logs"
        :statuses="statuses"
        :connected="connected"
        :target="chatTarget"
        :work-items="gizmoWorkItems"
        :gizmo-modules="gizmoModules"
        @send="handleMainSend"
        @clear-logs="handleClearLogs"
        @update:target="chatTarget = $event"
        @answer="handleGizmoAnswer"
        @stop="handleGizmoStop"
      />

      <!-- Consumo y normativas: marcador de posición en esta etapa. -->
      <PanelPlaceholder
        v-else-if="activePanel === 'consumption'"
        title="Monitoreo de Consumo"
        icon="fa-gauge-high"
      />

      <PanelPlaceholder
        v-else-if="activePanel === 'norms'"
        title="Normativas"
        icon="fa-scroll"
      />
    </RadialMenu>
  </div>
</template>

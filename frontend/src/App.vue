<script setup>
/**
 * App.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: componente raíz del dashboard. Conecta el composable
 * useBridge con los componentes de la interfaz y coordina las acciones del
 * usuario.
 *
 * El shell es una columna de altura completa (h-screen) cuya vista principal
 * es sólo la grilla de proyectos. Un menú radial flotante (botón + satélites)
 * abre, de a un panel por vez, los módulos, el chat principal, el monitoreo de
 * consumo y la configuración visual.
 *
 * La grilla central muestra TODOS los módulos cargados a la vez, cada uno con
 * su consola y su barra de comando. No hay vista previa con iframe ni
 * activación manual: la activación es automática.
 */
import { computed, onMounted, ref, watch } from 'vue';
import { useBridge } from './composables/useBridge.js';
import { normalizeModuleKey } from './utils/moduleKey.js';
import ModulePicker from './components/ModulePicker.vue';
import ProjectGrid from './components/ProjectGrid.vue';
import MainConsole from './components/MainConsole.vue';
import RadialMenu from './components/RadialMenu.vue';
import ModulesPanel from './components/ModulesPanel.vue';
import TaskManagerPanel from './components/TaskManagerPanel.vue';
import SubagentsPanel from './components/SubagentsPanel.vue';
import ConsumptionPanel from './components/ConsumptionPanel.vue';
import VisualSettingsPanel from './components/VisualSettingsPanel.vue';
import ServicesPanel from './components/ServicesPanel.vue';
import ClipboardPanel from './components/ClipboardPanel.vue';
import ThemeModeToggle from './components/ThemeModeToggle.vue';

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
  subagents,
  gizmoTargets,
  fetchGizmoTasks,
  fetchSessions,
  fetchModels,
  saveGizmoToken,
  scan,
  sendPrompt,
  sendGizmoChat,
  clearLogs,
  appendUserMessage,
  appendSystemMessage,
  answerGizmo,
  stopGizmo,
  resetGizmoChat,
  loadGizmoSession,
  deleteSession,
  setModuleModel,
  seedModelChoice,
  stop,
  maxConcurrency,
  setConcurrency,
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
// Catálogo de modelos/variantes disponibles (para los selectores de IA).
const models = ref([]);
// IA configurada en gentle-ai (default cuando un objetivo no eligió un modelo).
const defaultModel = ref({ model: '', variant: '' });
// IA ya guardada por objetivo en el bridge (`choices` de `/api/models`). Se
// siembra en los objetivos que están en pantalla para que el selector muestre
// lo aplicado aunque ese objetivo todavía no tenga un worker.
const modelChoices = ref({});

// Cargamos el catálogo y el default una vez, al montar.
onMounted(async () => {
  const res = await fetchModels();
  if (res?.ok && Array.isArray(res.models)) {
    models.value = res.models;
  }
  if (res?.defaultModel) {
    defaultModel.value = res.defaultModel;
  }
  if (res?.choices && typeof res.choices === 'object') {
    modelChoices.value = res.choices;
  }
});

// Sembramos la IA guardada en los objetivos visibles (módulos cargados y el chat
// principal). Solo cuando ese objetivo todavía no tiene estado de worker: si ya
// lo tiene, ese estado es más nuevo que la elección leída al arrancar.
watch(
  [loadedModules, modelChoices],
  () => {
    const targets = [...loadedModules.value.map((module) => module.id), '__gizmo__'];
    for (const targetId of targets) {
      const choice = modelChoices.value[targetId];
      if (choice && !gizmoModules[targetId]) {
        seedModelChoice(targetId, choice);
      }
    }
  },
  { immediate: true, deep: true }
);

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

// Envía un prompt escrito en una tarjeta de proyecto al worker de Gizmo de ESE
// módulo (con sus adjuntos opcionales). El eco local del mensaje se agrega solo
// si hay texto.
function handleModulePrompt({ project, message, attachments }) {
  if (message || attachments?.length) {
    appendUserMessage(project.id, message, attachments);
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
  const isCommand = typeof message === 'string' && message.trim().startsWith('/');
  // Los comandos son orquestación: si se piden desde el chat de Gizmo, corren en
  // el Orquestador (y el panel cambia a ese objetivo para que veas la salida).
  if (isCommand && projectId === '__gizmo__') {
    chatTarget.value = '__main__';
    if (message) {
      appendUserMessage('__main__', message);
    }
    sendPrompt({ projectId: '__main__', cwd, message, attachments });
    return;
  }
  // El asistente Gizmo usa su propio canal de chat (sesión continua). No arranca
  // ningún proyecto. Acepta adjuntos (imágenes) igual que los módulos.
  if (projectId === '__gizmo__') {
    // Eco local del mensaje del usuario con sus imágenes (el bridge no lo
    // reemite). El chat de Gizmo SÍ acepta adjuntos: el bridge los escribe a
    // temporales y los pasa al proceso con `--file` para que Gizmo los analice.
    if (message || attachments?.length) {
      appendUserMessage('__gizmo__', message, attachments);
    }
    sendGizmoChat({ targetId: '__gizmo__', cwd, name: 'Gizmo', message, attachments });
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

/** Cambia la IA/variante de un objetivo (proyecto o chat de Gizmo). */
function handleChangeModel({ targetId, model, variant }) {
  const ok = setModuleModel({ targetId, model, variant });
  if (!ok) {
    appendSystemMessage(targetId, 'No se pudo cambiar la IA: el bridge no está conectado.');
  }
}

/** Empieza una conversación nueva: resetea la sesión del bridge y limpia la vista. */
function handleNewConversation(targetId) {
  resetGizmoChat(targetId);
  clearLogs(targetId);
}

/**
 * Retoma una sesión de opencode anterior: trae sus mensajes y la continúa. El
 * evento trae `cwd`/`name` para el caso de un módulo (su carpeta); el chat
 * principal no los manda y cae al workspace raíz.
 */
async function handleSelectSession({ targetId, sessionId, cwd, name }) {
  const result = await loadGizmoSession({
    targetId,
    cwd: cwd || workspaceRoot.value,
    name: name || 'Gizmo',
    sessionId
  });
  if (!result?.ok) {
    appendSystemMessage(targetId, result?.error || 'No se pudo cargar la sesión anterior.');
  }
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
 * `gizmo:targets`; el watcher de abajo levanta los proyectos correspondientes.
 */
function handleGizmoWorkByName(names) {
  const ok = startGizmoWorkByName(names, basePath.value);
  if (!ok) {
    appendSystemMessage('__gizmo__', 'No se pudo pedir trabajo: el bridge no está conectado.');
  }
}

/**
 * Carga como módulos los proyectos elegidos en "Módulos sin tareas": cada uno
 * aparece como proyecto en la grilla. No arranca workers de Gizmo; la activación
 * del proceso es automática cuando el módulo recibe un prompt.
 */
function handleAddModules(modules) {
  if (!Array.isArray(modules) || modules.length === 0) {
    return;
  }
  for (const project of modules) {
    if (!project?.id) {
      continue;
    }
    if (loadedModules.value.some((module) => module.id === project.id)) {
      continue;
    }
    loadedModules.value.push({
      id: project.id,
      name: project.name,
      path: project.path,
      kind: project.kind || 'module',
      hasPackageJson: !!project.hasPackageJson,
      hasGit: !!project.hasGit
    });
  }
  if (!highlightedId.value && loadedModules.value.length > 0) {
    highlightedId.value = loadedModules.value[0].id;
  }
}

// Claves normalizadas (id y nombre) de los módulos YA cargados en la grilla. El
// panel Módulos las usa para bloquear volver a seleccionar una app que ya tiene
// su proyecto abierto, tanto en "con tareas" como en "sin tareas".
const loadedModuleKeys = computed(() =>
  loadedModules.value.flatMap((module) => [
    normalizeModuleKey(module.id),
    normalizeModuleKey(module.name)
  ])
);

// Índice id -> nombre de los módulos cargados. Evita un `find` lineal (O(N)) por
// cada worker o subagente al armar los paneles, que en máquinas lentas se nota.
const moduleNameById = computed(() => {
  const map = new Map();
  for (const module of loadedModules.value) {
    map.set(module.id, module.name);
  }
  return map;
});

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
// está cargado) para que el gestor de tareas muestre filas legibles. El bridge
// resuelve los workers contra las carpetas reales, así que NO filtramos por
// módulos cargados: puede haber workers de carpetas que no están en la grilla.
const gizmoWorkItems = computed(() =>
  Object.values(gizmoModules)
    .filter((entry) => entry.projectId && !VIRTUAL_TARGETS.includes(entry.projectId))
    .map((entry) => {
      return {
        projectId: entry.projectId,
        name: moduleNameById.value.get(entry.projectId) || entry.name || entry.projectId,
        state: entry.state,
        question: entry.question,
        summary: entry.summary,
        error: entry.error,
        // Tarea de Acme que el worker avisó estar trabajando y las que ya
        // terminó (marcador `[[VEGA_TASK]]`). El tablero Kanban mueve tarjetas de
        // TAREA con esto, no el módulo entero.
        taskId: entry.taskId || null,
        taskState: entry.taskState || null,
        doneTaskIds: Array.isArray(entry.doneTaskIds) ? entry.doneTaskIds : [],
        // ¿El último turno lo detuvo el usuario? El tablero lo muestra como
        // "Detenido" en vez de "Terminó".
        aborted: entry.aborted === true
      };
    })
);

/** Etiqueta legible del objetivo que corre un subagente (módulo o chat). */
function subagentTargetName(targetId) {
  if (targetId === '__gizmo__') {
    return 'Chat Principal';
  }
  if (targetId === '__main__') {
    return 'Orquestador';
  }
  return moduleNameById.value.get(targetId) || targetId;
}

// Subagentes (delegaciones `task`) aplanados para el panel: una fila por
// subagente de cada objetivo, con el nombre del objetivo resuelto.
const subagentItems = computed(() => {
  const items = [];
  for (const [targetId, byKey] of Object.entries(subagents)) {
    for (const entry of Object.values(byKey || {})) {
      const id = entry?.targetId || targetId;
      items.push({ ...entry, targetId: id, targetName: subagentTargetName(id) });
    }
  }
  return items;
});

// Cuando Gizmo pide trabajar módulos por nombre, el bridge los resuelve contra
// la ruta base y emite `gizmo:targets`. Por cada objetivo NUEVO cargamos un
// módulo, así aparecen sus proyectos y los procesos corren EN PARALELO. Nunca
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
    <!-- Vista principal: sólo la grilla de proyectos a pantalla completa. -->
    <main class="flex min-h-0 flex-1 flex-col overflow-hidden">
      <ProjectGrid
        :modules="loadedModules"
        :statuses="statuses"
        :logs="logs"
        :highlighted-id="highlightedId"
        :focused-id="focusedId"
        :gizmo-modules="gizmoModules"
        :models="models"
        :default-model="defaultModel"
        :fetch-sessions="fetchSessions"
        :delete-session="deleteSession"
        @module-prompt="handleModulePrompt"
        @clear-logs="handleClearLogs"
        @focus="handleFocus"
        @unfocus="handleUnfocus"
        @answer="handleGizmoAnswer"
        @remove="handleRemoveModule"
        @change-model="handleChangeModel"
        @select-session="handleSelectSession"
        @new-conversation="handleNewConversation"
        @stop="handleGizmoStop"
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
      :fetch-tasks="fetchGizmoTasks"
      @toggle="handleMenuToggle"
      @select-panel="handleSelectPanel"
      @close-panel="handleClosePanel"
    >
      <!-- Acciones de la cabecera: el toggle claro/oscuro sólo en Configuración visual. -->
      <template #header-actions>
        <ThemeModeToggle v-if="activePanel === 'visual'" />
      </template>

      <!-- Módulos: dos apartados. "Módulos sin tareas" escanea el html y abre
           proyectos de los elegidos; "Módulos con tareas" arranca workers vía
           `gizmo:work`. -->
      <ModulesPanel
        v-if="activePanel === 'modules'"
        :connected="connected"
        :last-error="lastError"
        :busy="gizmoChatBusy"
        :fetch-tasks="fetchGizmoTasks"
        :save-token="saveGizmoToken"
        :scan="scan"
        :base-path="basePath"
        :loaded-keys="loadedModuleKeys"
        :max-concurrency="maxConcurrency"
        @work="handleGizmoWorkByName"
        @add-modules="handleAddModules"
        @change-concurrency="setConcurrency"
      />

      <!-- Gestor de tareas: tablero Kanban por TAREA (una por tarea de
           Acme, no por módulo). El bridge avisa qué tarea puntual está
           trabajando cada módulo con el marcador `[[VEGA_TASK]]`. -->
      <TaskManagerPanel
        v-else-if="activePanel === 'tasks'"
        :work-items="gizmoWorkItems"
        :fetch-tasks="fetchGizmoTasks"
        @answer="handleGizmoAnswer"
        @stop="handleGizmoStop"
      />

      <!-- Subagentes: delegaciones `task` en vivo (estado, duración y respuesta). -->
      <SubagentsPanel
        v-else-if="activePanel === 'subagents'"
        :items="subagentItems"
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
        :gizmo-modules="gizmoModules"
        :fetch-sessions="fetchSessions"
        :delete-session="deleteSession"
        :models="models"
        :default-model="defaultModel"
        @send="handleMainSend"
        @clear-logs="handleClearLogs"
        @update:target="chatTarget = $event"
        @answer="handleGizmoAnswer"
        @stop="handleGizmoStop"
        @new-conversation="handleNewConversation"
        @select-session="handleSelectSession"
        @change-model="handleChangeModel"
      />

      <!-- Consumo: monitoreo de los proyectos activos (modelo, tokens, costo). -->
      <ConsumptionPanel
        v-else-if="activePanel === 'consumption'"
        :gizmo-modules="gizmoModules"
        :modules="loadedModules"
      />

      <!-- Servicios: explorador y probador de APIs (caja flotante del menú). -->
      <ServicesPanel
        v-else-if="activePanel === 'services'"
        @close="handleClosePanel"
      />

      <!-- Configuración visual: elección de paleta (actual clara / inversa oscura). -->
      <VisualSettingsPanel v-else-if="activePanel === 'visual'" />

      <!-- Portapapeles: bloc de notas con varias notas (pegar/escribir, copiar,
           borrar). Se guardan en localStorage, por eso siguen ahí al reabrir. -->
      <ClipboardPanel v-else-if="activePanel === 'clipboard'" />
    </RadialMenu>
  </div>
</template>

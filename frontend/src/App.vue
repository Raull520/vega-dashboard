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
 * grilla central de cámaras). El chat flotante de Gizmo se superpone al shell.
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
  gizmoTargets,
  scan,
  fetchGizmoTasks,
  sendPrompt,
  sendGizmoChat,
  clearLogs,
  appendUserMessage,
  appendSystemMessage,
  answerGizmo,
  stopGizmo,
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
// Estado del panel flotante de chat de Gizmo, controlado desde App para que
// sobreviva a abrirlo/cerrarlo. Gizmo es el objetivo por defecto.
const chatOpen = ref(false);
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

// Envía un prompt escrito en una tarjeta de cámara al worker de Gizmo de ESE
// módulo (con sus adjuntos opcionales). El eco local del mensaje se agrega solo
// si hay texto.
function handleModulePrompt({ project, message, attachments }) {
  if (message) {
    appendUserMessage(project.id, message);
  }
  const ok = sendGizmoChat({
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
 * Abre/cierra el panel flotante de chat desde el botón de Gizmo. Al abrirlo
 * siempre apunta a Gizmo, que es el chat por defecto.
 */
function handleToggleGizmoConsole() {
  const nextOpen = !chatOpen.value;
  chatOpen.value = nextOpen;
  if (nextOpen) {
    chatTarget.value = '__gizmo__';
  }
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
 * Arranca workers de Gizmo a partir de los NOMBRES de módulo elegidos en el
 * chat. El bridge los resuelve contra la ruta base y responde con
 * `gizmo:targets`; el watcher de abajo levanta las cámaras correspondientes.
 */
function handleGizmoWorkByName(names) {
  const ok = startGizmoWorkByName(names, workspaceRoot.value);
  if (!ok) {
    appendSystemMessage('__gizmo__', 'No se pudo pedir trabajo: el bridge no está conectado.');
  }
}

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

// Bandera local: el arranque automático del chat de Gizmo se dispara como
// máximo una vez por carga de página.
let gizmoAutoStarted = false;

// Arranque automático: cuando el panel de chat está abierto y apuntando a
// Gizmo, hay conexión y todavía no existe conversación previa, pedimos el
// primer turno con `start: true` (el bridge reencuadra a Gizmo con la ruta base
// y el protocolo).
watch(
  () => [
    chatOpen.value,
    chatTarget.value,
    connected.value,
    logs['__gizmo__']?.length || 0
  ],
  () => {
    if (gizmoAutoStarted) {
      return;
    }
    if (!chatOpen.value || chatTarget.value !== '__gizmo__') {
      return;
    }
    if (!connected.value || logs['__gizmo__']?.length) {
      return;
    }
    gizmoAutoStarted = true;
    sendGizmoChat({
      targetId: '__gizmo__',
      cwd: workspaceRoot.value,
      name: 'Gizmo',
      message: '',
      start: true
    });
  },
  { immediate: true }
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
          :gizmo-modules="gizmoModules"
          @module-prompt="handleModulePrompt"
          @clear-logs="handleClearLogs"
          @focus="handleFocus"
          @unfocus="handleUnfocus"
        />
      </main>
    </div>

    <!-- Modal para elegir qué proyectos cargar como módulos. -->
    <ModulePicker
      :projects="projects"
      :loaded-ids="loadedModules.map((module) => module.id)"
      :open="pickerOpen"
      @confirm="handlePickerConfirm"
      @close="pickerOpen = false"
    />

    <!-- Asistente flotante de Gizmo. Al abrirlo despliega el panel de chat con
         MainConsole adentro (slot). Va al final para quedar por encima del resto. -->
    <GizmoAssistant
      :fetch-tasks="fetchGizmoTasks"
      :connected="connected"
      :open="chatOpen"
      @toggle-console="handleToggleGizmoConsole"
    >
      <MainConsole
        :projects="loadedModules"
        :workspace-root="workspaceRoot"
        :logs="logs"
        :statuses="statuses"
        :connected="connected"
        :target="chatTarget"
        :work-items="gizmoWorkItems"
        :gizmo-modules="gizmoModules"
        :fetch-tasks="fetchGizmoTasks"
        @send="handleMainSend"
        @clear-logs="handleClearLogs"
        @update:target="chatTarget = $event"
        @answer="handleGizmoAnswer"
        @stop="handleGizmoStop"
        @work="handleGizmoWorkByName"
      />
    </GizmoAssistant>
  </div>
</template>

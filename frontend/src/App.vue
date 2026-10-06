<script setup>
/**
 * App.vue
 * ---------------------------------------------------------------------------
 * Responsabilidad: componente raíz del dashboard. Conecta el composable
 * useBridge con los componentes de la interfaz (barra de control, grilla de
 * proyectos y consola principal) y coordina las acciones del usuario.
 *
 * El shell es una columna de altura completa (h-screen): header arriba, grilla
 * que ocupa el espacio disponible con scroll interno, y la consola principal
 * anclada al pie de la ventana.
 */
import { computed, ref } from 'vue';
import { useBridge } from './composables/useBridge.js';
import ControlBar from './components/ControlBar.vue';
import MainConsole from './components/MainConsole.vue';
import ProjectGrid from './components/ProjectGrid.vue';

// Estado y acciones que vienen del bridge (WebSocket + REST).
const {
  projects,
  statuses,
  logs,
  connected,
  maxConcurrency,
  lastError,
  mainLogs,
  mainStatus,
  scan,
  start,
  stop,
  promptAgent,
  sendPrompt,
  setConcurrency,
  clearLogs,
  getPreviewUrl,
  setPreviewUrl
} = useBridge();

// Bloqueo de vista previa única: a lo sumo UNA cámara monta su iframe a la
// vez. Todas las apps de nginx comparten origen y localStorage, así que montar
// dos iframes a la vez haría que sus tokens se pisen y ambas caigan al login.
const livePreviewId = ref(null);

// Ruta base que se va a escanear (valor inicial de ejemplo).
const basePath = ref('C:\\Proyectos');
// Raíz del workspace: es el `cwd` de la consola principal (`__main__`). Por
// defecto, la última ruta base escaneada.
const workspaceRoot = ref(basePath.value);
// Texto del filtro de proyectos.
const filter = ref('');

// Un proyecto está "activo" mientras su estado sea active o gentle-running.
// Lo derivamos del estado que reporta el bridge para que quede correcto incluso
// si un proceso termina por su cuenta.
const activeIds = computed(() => {
  const ids = new Set();
  for (const project of projects.value) {
    const status = statuses[project.id];
    if (status === 'active' || status === 'gentle-running') {
      ids.add(project.id);
    }
  }
  return ids;
});

// Dispara el escaneo de la ruta base. Si sale bien, actualizamos la raíz del
// workspace con la ruta resuelta por el bridge.
async function handleScan() {
  const result = await scan(basePath.value);
  if (result?.ok && result.data?.basePath) {
    workspaceRoot.value = result.data.basePath;
  }
}

// Activa o desactiva una cámara según su estado actual.
function handleToggle({ project }) {
  if (activeIds.value.has(project.id)) {
    stop(project);
    // Si la cámara que se apaga era la que se veía, liberamos la vista previa.
    if (livePreviewId.value === project.id) {
      livePreviewId.value = null;
    }
  } else if (maxConcurrency.value === 0 || activeIds.value.size < maxConcurrency.value) {
    start(project, getPreviewUrl(project));
    // Al activar una cámara, pasa a ser la única vista previa en vivo.
    livePreviewId.value = project.id;
  }
}

// Hace que una tarjeta pase a ser la única vista previa en vivo, sin tocar su
// lugar de concurrencia.
function handlePreview(project) {
  if (project?.id) {
    livePreviewId.value = project.id;
  }
}

// Persiste la URL de vista previa editada para un proyecto.
function handleUpdatePreviewUrl({ projectId, url }) {
  setPreviewUrl(projectId, url);
}

// Envía un prompt escrito en una tarjeta al bridge (lanza `opencode run`).
function handleAgentPrompt({ project, message }) {
  promptAgent(project, message);
}

/**
 * Envía una instrucción desde la consola principal. Si el objetivo es un
 * proyecto real, primero aseguramos que su cámara esté visible (activada);
 * si es el orquestador (`__main__`), no hace falta activar nada.
 */
function handleMainSend({ projectId, cwd, message, attachments }) {
  if (projectId !== '__main__') {
    const project = projects.value.find((item) => item.id === projectId);
    if (project && !activeIds.value.has(projectId)) {
      start(project);
    }
  }
  sendPrompt({ projectId, cwd, message, attachments });
}

// Limpia la consola de un proyecto.
function handleClearLogs(projectId) {
  clearLogs(projectId);
}
</script>

<template>
  <!-- Shell de altura completa: sin márgenes exteriores desperdiciados. El
       fondo `ice` y el degradado vienen del body; el shell queda transparente. -->
  <div class="flex h-screen flex-col overflow-hidden bg-transparent text-night">
    <ControlBar
      v-model:base-path="basePath"
      v-model:filter="filter"
      :max-concurrency="maxConcurrency"
      :connected="connected"
      @scan="handleScan"
      @update:max-concurrency="setConcurrency"
    />

    <main class="flex min-h-0 flex-1 flex-col gap-3 px-3 py-3 sm:px-4">
      <!-- Aviso del último error del bridge, si hubo. Único uso semántico del rojo. -->
      <p
        v-if="lastError"
        class="flex items-center gap-2 rounded-lg border border-red-300 bg-red-100 px-3 py-1.5 text-[11px] text-red-700"
      >
        <i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
        {{ lastError }}
      </p>

      <!-- Grilla de proyectos: ocupa el alto disponible y hace scroll interno. -->
      <ProjectGrid
        :projects="projects"
        :filter="filter"
        :statuses="statuses"
        :logs="logs"
        :active-ids="activeIds"
        :max-concurrency="maxConcurrency"
        :live-preview-id="livePreviewId"
        :get-preview-url="getPreviewUrl"
        @toggle="handleToggle"
        @agent-prompt="handleAgentPrompt"
        @clear-logs="handleClearLogs"
        @preview="handlePreview"
        @update:preview-url="handleUpdatePreviewUrl"
      />
    </main>

    <!-- Consola principal anclada al pie de la ventana (plegable). -->
    <MainConsole
      :projects="projects"
      :workspace-root="workspaceRoot"
      :main-logs="mainLogs"
      :main-status="mainStatus"
      :connected="connected"
      @send="handleMainSend"
      @clear-logs="handleClearLogs"
    />
  </div>
</template>

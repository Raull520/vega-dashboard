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
import { ref, watch } from 'vue';
import { useBridge } from './composables/useBridge.js';
import ControlBar from './components/ControlBar.vue';
import ModuleSidebar from './components/ModuleSidebar.vue';
import ModulePicker from './components/ModulePicker.vue';
import CameraGrid from './components/CameraGrid.vue';
import MainConsole from './components/MainConsole.vue';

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
  mainLogs,
  mainStatus,
  scan,
  promptAgent,
  sendPrompt,
  clearLogs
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
 * Envía una instrucción desde la consola principal. La activación es
 * automática en el bridge, así que acá sólo reenviamos el prompt.
 */
function handleMainSend({ projectId, cwd, message, attachments }) {
  sendPrompt({ projectId, cwd, message, attachments });
}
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
      :main-logs="mainLogs"
      :main-status="mainStatus"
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
  </div>
</template>

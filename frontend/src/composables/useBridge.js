/**
 * useBridge.js
 * ---------------------------------------------------------------------------
 * Responsabilidad: ser el único punto de contacto entre la interfaz y el
 * bridge. Maneja la conexión WebSocket, expone el estado del dashboard y
 * envía los mensajes que piden acciones.
 *
 * Flujo de un prompt:
 *   CameraCard → App → useBridge.send('agent:prompt') → WebSocket → bridge
 *   bridge → 'log'/'project:state' → useBridge → tarjeta
 */
import { computed, onBeforeUnmount, reactive, ref } from 'vue';

// Puerto donde escucha el bridge. Debe coincidir con bridge/server.js.
const WS_PORT = 8787;
// Máximo de líneas de consola que guardamos por proyecto (para no crecer sin fin).
const MAX_LOG_LINES = 500;
// Tiempos de reconexión automática (base y tope), en milisegundos.
const RECONNECT_BASE_MS = 500;
const RECONNECT_MAX_MS = 10000;

// Clave de localStorage PROPIA de Vega (no de las apps de nginx) donde se
// guarda la URL de vista previa elegida para cada proyecto.
const PREVIEW_URLS_KEY = 'vega:previewUrls';
// Host por defecto de las apps servidas por nginx.
const DEFAULT_PREVIEW_HOST = 'http://localhost';

/** Lee del localStorage de Vega el mapa projectId -> preview URL (best-effort). */
function loadPreviewUrls() {
  try {
    const raw = localStorage.getItem(PREVIEW_URLS_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Deduce el host del bridge a partir de la URL de la página, para que el
 * dashboard funcione igual desde localhost, 127.0.0.1 o una IP de la red local.
 */
function resolveHost() {
  if (typeof window === 'undefined' || !window.location.hostname) {
    return 'localhost';
  }
  return window.location.hostname;
}

/**
 * Composable que mantiene la conexión con el bridge y todo el estado del
 * centro de operaciones (proyectos, estados, logs, concurrencia).
 */
export function useBridge() {
  const host = resolveHost();
  const wsUrl = `ws://${host}:${WS_PORT}/ws`;
  const httpBase = `http://${host}:${WS_PORT}`;

  // Estado reactivo compartido con los componentes.
  const projects = ref([]);
  const statuses = reactive({});
  const logs = reactive({});
  const connected = ref(false);
  const maxConcurrency = ref(2);
  const lastError = ref(null);
  // Mapa reactivo projectId -> URL de vista previa, persistido en localStorage.
  const previewUrls = reactive(loadPreviewUrls());

  // Logs y estado del objetivo virtual de la consola principal (`__main__`).
  // Son atajos de conveniencia sobre los mapas ya existentes.
  const mainLogs = computed(() => logs['__main__'] || []);
  const mainStatus = computed(() => statuses['__main__'] || 'idle');

  // Variables internas de la conexión (no reactivas).
  let socket = null;
  let reconnectAttempts = 0;
  let reconnectTimer = null;
  let disposed = false;

  /** Devuelve (creando si hace falta) la lista de logs de un proyecto. */
  function ensureLogBucket(projectId) {
    if (!logs[projectId]) {
      logs[projectId] = [];
    }
    return logs[projectId];
  }

  /** Agrega una línea de log y recorta la lista si supera el máximo. */
  function appendLog({ projectId, stream, line, ts }) {
    if (!projectId) {
      return;
    }
    const bucket = ensureLogBucket(projectId);
    bucket.push({ stream, line, ts: ts || Date.now() });
    if (bucket.length > MAX_LOG_LINES) {
      bucket.splice(0, bucket.length - MAX_LOG_LINES);
    }
  }

  /** Actualiza el estado de un proyecto. */
  function setStatus(projectId, status) {
    if (projectId) {
      statuses[projectId] = status;
    }
  }

  /** Envía un mensaje `{ type, payload }` al bridge. Devuelve si se pudo. */
  function send(type, payload) {
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      lastError.value = 'Bridge is not connected';
      return false;
    }
    socket.send(JSON.stringify({ type, payload }));
    return true;
  }

  /** Procesa un mensaje entrante del bridge según su `type`. */
  function handleMessage(raw) {
    let message;
    try {
      message = JSON.parse(raw);
    } catch {
      lastError.value = 'Received malformed message from bridge';
      return;
    }

    const { type, payload = {} } = message || {};

    switch (type) {
      case 'scan:result':
        projects.value = Array.isArray(payload.projects) ? payload.projects : [];
        break;
      case 'project:state':
        setStatus(payload.projectId, payload.status);
        break;
      case 'log':
        appendLog(payload);
        break;
      case 'process:exit':
        // El bridge también emite project:state; esto es solo una red de seguridad.
        if (payload.projectId && !statuses[payload.projectId]) {
          setStatus(payload.projectId, 'idle');
        }
        break;
      case 'concurrency:state':
        maxConcurrency.value = payload.max;
        break;
      case 'error':
        lastError.value = payload.message || 'Unknown bridge error';
        console.error('[vega] bridge error:', lastError.value);
        break;
      default:
        console.warn('[vega] unknown message type:', type);
    }
  }

  /** Programa un reintento de conexión con espera exponencial. */
  function scheduleReconnect() {
    if (disposed || reconnectTimer) {
      return;
    }
    const delay = Math.min(RECONNECT_BASE_MS * 2 ** reconnectAttempts, RECONNECT_MAX_MS);
    reconnectAttempts += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, delay);
  }

  /** Abre (o reabre) la conexión WebSocket con el bridge. */
  function connect() {
    if (disposed) {
      return;
    }
    try {
      socket = new WebSocket(wsUrl);
    } catch (err) {
      lastError.value = `WebSocket failed: ${err.message}`;
      scheduleReconnect();
      return;
    }

    socket.addEventListener('open', () => {
      connected.value = true;
      reconnectAttempts = 0;
      lastError.value = null;
    });

    socket.addEventListener('message', (event) => handleMessage(event.data));

    socket.addEventListener('close', () => {
      connected.value = false;
      socket = null;
      scheduleReconnect();
    });

    socket.addEventListener('error', () => {
      // El handler de 'close' se encarga de reconectar.
      connected.value = false;
    });
  }

  /** Escanea una carpeta base usando el endpoint REST del bridge. */
  async function scan(basePath) {
    lastError.value = null;
    try {
      const response = await fetch(`${httpBase}/api/scan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ basePath })
      });
      const data = await response.json();
      if (!response.ok) {
        lastError.value = data.error || `Scan failed (${response.status})`;
        return { ok: false, error: lastError.value };
      }
      projects.value = Array.isArray(data.projects) ? data.projects : [];
      return { ok: true, data };
    } catch (err) {
      lastError.value = `Scan request failed: ${err.message}`;
      return { ok: false, error: lastError.value };
    }
  }

  /** Activa una cámara (reserva un lugar de concurrencia). No lanza procesos. */
  function start(project, previewUrl) {
    if (!project) {
      return false;
    }
    return send('process:start', {
      projectId: project.id,
      cwd: project.path,
      previewUrl
    });
  }

  /** Desactiva una cámara y mata cualquier ejecución en curso. */
  function stop(project) {
    if (!project) {
      return false;
    }
    return send('process:stop', { projectId: project.id });
  }

  /**
   * Envía un prompt compuesto al bridge. Es el canal que usa la consola
   * principal: incluye el objetivo (`projectId`), el `cwd`, el mensaje y una
   * lista opcional de adjuntos `{ name, mime, dataBase64 }`.
   *
   * `projectId` puede ser un proyecto real o el objetivo virtual `__main__`
   * (orquestador gentle-ai, que no ocupa un lugar de concurrencia).
   */
  function sendPrompt({ projectId, cwd, message, attachments } = {}) {
    if (!projectId) {
      return false;
    }
    return send('agent:prompt', { projectId, cwd, message, attachments });
  }

  /**
   * Envía un prompt al proyecto. El bridge lanzará `opencode run` (modo no
   * interactivo) en el cwd del proyecto y devolverá la salida por el WebSocket.
   */
  function promptAgent(project, message) {
    if (!project) {
      return false;
    }
    return sendPrompt({ projectId: project.id, cwd: project.path, message });
  }

  /** Cambia el límite de concurrencia (0 = sin límite). */
  function setConcurrency(max) {
    return send('set:concurrency', { max: Number(max) });
  }

  /** Borra los logs de un proyecto. */
  function clearLogs(projectId) {
    logs[projectId] = [];
  }

  /** URL por defecto de un proyecto: http://localhost/<nombre>/ */
  function defaultPreviewUrl(project) {
    const name = project?.name ? String(project.name) : '';
    return name ? `${DEFAULT_PREVIEW_HOST}/${name}/` : '';
  }

  /** URL efectiva: la guardada si existe (aunque sea vacía), si no la por defecto. */
  function getPreviewUrl(project) {
    if (!project?.id) {
      return '';
    }
    if (Object.prototype.hasOwnProperty.call(previewUrls, project.id)) {
      return previewUrls[project.id];
    }
    return defaultPreviewUrl(project);
  }

  /** Guarda (y persiste) la URL de vista previa de un proyecto. */
  function setPreviewUrl(projectId, url) {
    if (!projectId) {
      return;
    }
    previewUrls[projectId] = String(url ?? '');
    try {
      localStorage.setItem(PREVIEW_URLS_KEY, JSON.stringify({ ...previewUrls }));
    } catch {
      // Persistencia best-effort: la sesión sigue funcionando aunque falle.
    }
  }

  /** Cierra la conexión y cancela reconexiones (al desmontar la app). */
  function disconnect() {
    disposed = true;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (socket) {
      socket.close();
      socket = null;
    }
  }

  // Al crearse el composable, ya intentamos conectar.
  connect();

  onBeforeUnmount(disconnect);

  return {
    host,
    wsUrl,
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
    previewUrls,
    getPreviewUrl,
    setPreviewUrl,
    disconnect
  };
}

export default useBridge;

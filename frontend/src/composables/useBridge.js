/**
 * useBridge.js
 * ---------------------------------------------------------------------------
 * Responsabilidad: ser el único punto de contacto entre la interfaz y el
 * bridge. Maneja la conexión WebSocket, expone el estado del dashboard y
 * envía los mensajes que piden acciones.
 *
 * Flujo de un prompt:
 *   ProjectCard → App → useBridge.send('agent:prompt') → WebSocket → bridge
 *   bridge → 'log'/'project:state' → useBridge → módulo
 */
import { onBeforeUnmount, reactive, ref } from 'vue';

// Puerto donde escucha el bridge en desarrollo. Debe coincidir con bridge/server.js.
const WS_PORT = 8787;
// `import.meta.env.DEV` lo inyecta Vite: `true` bajo `vite dev`, y ausente en el
// build de producción y en un entorno Node. Con optional chaining el módulo
// sigue siendo importable fuera de Vite (por ejemplo en un test en Node).
const IS_DEV = import.meta.env?.DEV === true;
// Tope OPCIONAL de líneas de consola que guardamos por proyecto. Por defecto NO
// hay tope (0): la conversación completa se conserva, porque el operador
// necesita poder releerla de punta a punta (antes se recortaba a 200 líneas y el
// comienzo de la conversación desaparecía a medida que llegaban mensajes). En una
// máquina lenta se puede imponer un tope con localStorage['vega:maxLogLines']
// (entero mayor que 0). Ausente o inválido = sin tope.
const DEFAULT_MAX_LOG_LINES = 0;
const MAX_LOG_LINES_STORAGE_KEY = 'vega:maxLogLines';
// Ventana de agrupado de logs ENTRANTES (~50 ms), espejo del bridge (T5): una
// ráfaga de frames `log` se aplica en un solo tick para no re-renderizar por línea.
const INBOUND_LOG_FLUSH_MS = 50;
// Tiempos de reconexión automática (base y tope), en milisegundos.
const RECONNECT_BASE_MS = 500;
const RECONNECT_MAX_MS = 10000;

/**
 * Resuelve el tope de historial de logs: `localStorage['vega:maxLogLines']` si
 * es un entero > 0; en cualquier otro caso, SIN tope (0). Así el historial solo
 * se recorta si el operador lo pide a propósito.
 */
function resolveMaxLogLines() {
  if (typeof window === 'undefined' || !window.localStorage) {
    return DEFAULT_MAX_LOG_LINES;
  }
  const raw = window.localStorage.getItem(MAX_LOG_LINES_STORAGE_KEY);
  const parsed = Number.parseInt(raw ?? '', 10);
  if (Number.isInteger(parsed) && parsed > 0) {
    return parsed;
  }
  return DEFAULT_MAX_LOG_LINES;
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
 * Base HTTP del bridge. En desarrollo el frontend lo sirve Vite y el bridge
 * escucha en `:8787`. En el build de producción el bridge sirve la interfaz en
 * el MISMO origen, así que usamos `window.location.origin` y funciona con
 * cualquier `PORT`. Está a nivel de módulo para poder ofrecer `fetchCommands()`
 * sin abrir una conexión WebSocket (los compositores de los proyectos lo usan y
 * no deben crear su propio socket).
 */
function resolveHttpBase() {
  if (!IS_DEV && typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin;
  }
  return `http://${resolveHost()}:${WS_PORT}`;
}

/**
 * URL del WebSocket del bridge. En desarrollo apunta a `:8787`; en el build de
 * producción usa el MISMO origen que sirvió la página (mismo host y puerto),
 * respetando `wss:` cuando la página corre bajo HTTPS.
 */
function resolveWsUrl() {
  if (!IS_DEV && typeof window !== 'undefined' && window.location?.host) {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws`;
  }
  return `ws://${resolveHost()}:${WS_PORT}/ws`;
}

/**
 * Consulta los slash-commands disponibles en el bridge (GET /api/commands).
 * Devuelve `{ ok: true, commands: [{ name, description }] }` o, ante cualquier
 * error, `{ ok: false, error }`. Nunca lanza.
 */
export async function fetchCommands() {
  try {
    const response = await fetch(`${resolveHttpBase()}/api/commands`);
    const data = await response.json();
    if (!response.ok || data?.ok === false) {
      return { ok: false, error: data?.error || `Commands request failed (${response.status})` };
    }
    return { ok: true, commands: Array.isArray(data?.commands) ? data.commands : [] };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

/**
 * Lista las APIs Swagger administradas por el panel de Servicios
 * (GET /api/services). Devuelve `{ ok: true, apis: [...] }` o, ante cualquier
 * error, `{ ok: false, error }`. Nunca lanza.
 */
export async function fetchServiceApis() {
  try {
    const response = await fetch(`${resolveHttpBase()}/api/services`);
    const data = await response.json();
    if (!response.ok || data?.ok === false) {
      return { ok: false, error: data?.error || `Services request failed (${response.status})` };
    }
    return { ok: true, apis: Array.isArray(data?.apis) ? data.apis : [] };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

/**
 * Agrega una API por su ruta de Swagger UI (POST /api/services). El bridge
 * intenta resolver su título/versión/endpoints reales leyendo el spec. Nunca
 * lanza: devuelve `{ ok: true, api }` o `{ ok: false, error }`.
 */
export async function addServiceApi({ url, title } = {}) {
  try {
    const response = await fetch(`${resolveHttpBase()}/api/services`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, title })
    });
    const data = await response.json();
    if (!response.ok || data?.ok === false) {
      return { ok: false, error: data?.error || `Add service failed (${response.status})` };
    }
    return { ok: true, api: data?.api || null };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

/**
 * Elimina una API de la lista (DELETE /api/services?url=…). Nunca lanza:
 * devuelve `{ ok: true }` o `{ ok: false, error }`.
 */
export async function removeServiceApi(url) {
  try {
    const response = await fetch(
      `${resolveHttpBase()}/api/services?url=${encodeURIComponent(url)}`,
      { method: 'DELETE' }
    );
    const data = await response.json();
    if (!response.ok || data?.ok === false) {
      return { ok: false, error: data?.error || `Remove service failed (${response.status})` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

/**
 * Resuelve y resume el spec de una API (GET /api/services/spec). `refresh`
 * fuerza a ignorar la cache en memoria del bridge. La carga puede tardar
 * varios segundos (arma el formulario de hasta 2445 endpoints). Nunca lanza:
 * devuelve `{ ok: true, spec, fetchedAt }` o `{ ok: false, error }`.
 */
export async function fetchServiceSpec(url, refresh = false) {
  try {
    const params = new URLSearchParams({ url });
    if (refresh) {
      params.set('refresh', '1');
    }
    const response = await fetch(`${resolveHttpBase()}/api/services/spec?${params.toString()}`);
    const data = await response.json();
    if (!response.ok || data?.ok === false) {
      return { ok: false, error: data?.error || `Spec request failed (${response.status})` };
    }
    return { ok: true, spec: data?.spec || null, fetchedAt: data?.fetchedAt || Date.now() };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

/**
 * Ejecuta un request real contra el servicio por medio del proxy del bridge
 * (POST /api/services/request), que evita el CORS del navegador. Devuelve el
 * resultado parseado — `{ ok, status, timeMs, headers, body }` o
 * `{ ok: false, error }` — sin lanzar.
 */
export async function runServiceRequest(payload) {
  try {
    const response = await fetch(`${resolveHttpBase()}/api/services/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload || {})
    });
    return await response.json();
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

/**
 * Composable que mantiene la conexión con el bridge y todo el estado del
 * centro de operaciones (proyectos, estados, logs, concurrencia).
 */
export function useBridge() {
  const wsUrl = resolveWsUrl();
  const httpBase = resolveHttpBase();

  // Estado reactivo compartido con los componentes.
  const projects = ref([]);
  const statuses = reactive({});
  const logs = reactive({});
  const connected = ref(false);
  const maxConcurrency = ref(1);
  const lastError = ref(null);

  // Estado de los "trabajos" de Gizmo: mapa projectId -> último payload
  // `gizmo:module` recibido (`{ projectId, state, question?, summary?, error? }`).
  const gizmoModules = reactive({});

  // Subagentes (delegaciones `task`) por objetivo: `subagents[targetId][key]` es
  // el último payload `subagent` recibido. Se hace UPSERT por `key`: cada
  // actualización (running → completed/error) REEMPLAZA la entrada anterior.
  const subagents = reactive({});

  // Objetivos que el bridge resolvió tras un `gizmo:work` por NOMBRE. Cada
  // entrada es `{ projectId, cwd, name, kind, hasPackageJson, hasGit }` y el
  // frontend levanta un proyecto por cada una. Reemplazamos el array en cada
  // recepción para que los watchers disparen.
  const gizmoTargets = ref([]);

  // Variables internas de la conexión (no reactivas).
  let socket = null;
  let reconnectAttempts = 0;
  let reconnectTimer = null;
  let disposed = false;

  // Tope de historial resuelto una vez por instancia (0 = sin tope, conservar
  // todo; override explícito con `vega:maxLogLines`).
  const maxLogLines = resolveMaxLogLines();

  // Cola de logs entrantes (T7c). Acumulamos los frames `log` que llegan
  // juntos y los aplicamos en un único vaciado, para colapsar una ráfaga en
  // UNA sola actualización reactiva de Vue. El shape de cada entrada no cambia.
  let pendingLogs = [];
  let pendingLogTimer = null;

  /** Devuelve (creando si hace falta) la lista de logs de un proyecto. */
  function ensureLogBucket(projectId) {
    if (!logs[projectId]) {
      logs[projectId] = [];
    }
    return logs[projectId];
  }

  /**
   * Recorta el historial SOLO si hay un tope configurado. Sin tope (0) la
   * conversación completa se conserva.
   */
  function trimBucket(bucket) {
    if (maxLogLines > 0 && bucket.length > maxLogLines) {
      bucket.splice(0, bucket.length - maxLogLines);
    }
  }

  /** Agrega una línea de log y aplica el tope (si lo hay). */
  function appendLog({ projectId, stream, line, ts }) {
    if (!projectId) {
      return;
    }
    const bucket = ensureLogBucket(projectId);
    bucket.push({ stream, line, ts: ts || Date.now() });
    trimBucket(bucket);
  }

  /**
   * Vacía la cola de logs entrantes aplicándolos en orden de llegada. Como todo
   * el lote se aplica en el mismo tick, Vue hace una sola actualización.
   */
  function flushPendingLogs() {
    pendingLogTimer = null;
    if (pendingLogs.length === 0) {
      return;
    }
    const batch = pendingLogs;
    pendingLogs = [];
    for (const payload of batch) {
      appendLog(payload);
    }
  }

  /** Encola un frame `log` entrante y programa el vaciado si no hay uno pendiente. */
  function enqueueInboundLog(payload) {
    pendingLogs.push(payload);
    if (pendingLogTimer === null) {
      pendingLogTimer = setTimeout(flushPendingLogs, INBOUND_LOG_FLUSH_MS);
    }
  }

  /**
   * Normaliza los adjuntos de un mensaje del usuario a `{ name, src }`, con
   * `src` como data-URL autocontenida. Así la miniatura del eco no depende del
   * blob temporal que el compositor libera al enviar. Ignora adjuntos sin datos.
   */
  function normalizeUserAttachments(attachments) {
    if (!Array.isArray(attachments)) {
      return [];
    }
    return attachments
      .map((attachment) => {
        const raw = typeof attachment?.dataBase64 === 'string' ? attachment.dataBase64.trim() : '';
        if (!raw) {
          return null;
        }
        const src = raw.startsWith('data:')
          ? raw
          : `data:${attachment.mime || 'application/octet-stream'};base64,${raw}`;
        return { name: attachment.name || 'adjunto', src };
      })
      .filter(Boolean);
  }

  /**
   * Agrega el eco local de un mensaje que escribió el usuario en el chat. Usa
   * el mismo bucket de logs del objetivo (`projectId`) y aplica el tope (si lo
   * hay). El stream `user` es una convención del frontend: el bridge nunca lo
   * emite. Si el mensaje trae imágenes, guarda sus miniaturas para mostrarlas.
   */
  function appendUserMessage(projectId, line, attachments = []) {
    if (!projectId) {
      return;
    }
    // Aplicamos primero lo que ya llegó del bridge para que el eco del usuario
    // quede después de los mensajes previos y no se mezcle el orden.
    flushPendingLogs();
    const bucket = ensureLogBucket(projectId);
    const entry = { stream: 'user', line, ts: Date.now() };
    const images = normalizeUserAttachments(attachments);
    if (images.length > 0) {
      entry.attachments = images;
    }
    bucket.push(entry);
    trimBucket(bucket);
  }

  /**
   * Agrega una línea de sistema (ciclo de vida del chat de Gizmo) al mismo
   * bucket de logs del objetivo. El bridge también emite `stream: 'system'`;
   * esta puerta permite al frontend anotar sus propios mensajes.
   */
  function appendSystemMessage(projectId, line) {
    // Igual que el eco del usuario: primero vaciamos lo pendiente para no
    // adelantar el mensaje de sistema respecto de líneas ya recibidas.
    flushPendingLogs();
    appendLog({ projectId, stream: 'system', line, ts: Date.now() });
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
        // Agrupamos los `log` entrantes (~50 ms, espejo del bridge) para que una
        // ráfaga se aplique en una sola actualización reactiva.
        enqueueInboundLog(payload);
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
      case 'gizmo:module':
        // Guardamos el último estado del worker de ese módulo. El bridge no
        // reenvía el nombre; el frontend lo reconstruye desde los módulos cargados.
        // MEZCLAMOS (no reemplazamos) para que un evento parcial actualice solo lo
        // que trae. El bridge manda `question`/`summary`/`error` como `null` cuando
        // están vacíos, así el merge limpia el valor viejo (pregunta pegada, etc.).
        if (payload.projectId) {
          gizmoModules[payload.projectId] = { ...gizmoModules[payload.projectId], ...payload };
        }
        break;
      case 'gizmo:targets':
        // Objetivos resueltos por el bridge (nombre -> carpeta real). El array
        // se REEMPLAZA para que el watcher de App.vue levante los proyectos.
        gizmoTargets.value = Array.isArray(payload.targets) ? payload.targets : [];
        break;
      case 'subagent':
        // Delegación a un subagente (tool `task`): upsert por `key` dentro de su
        // objetivo. El bridge lo re-emite en cada cambio de estado.
        if (payload.targetId && payload.key !== undefined && payload.key !== null) {
          if (!subagents[payload.targetId]) {
            subagents[payload.targetId] = {};
          }
          subagents[payload.targetId][payload.key] = {
            ...subagents[payload.targetId][payload.key],
            ...payload
          };
        }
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

  /**
   * Consulta el resumen de tareas pendientes de Gizmo. No lanza: ante
   * cualquier error devuelve un objeto con `{ ok: false, error }`.
   */
  async function fetchGizmoTasks() {
    try {
      const response = await fetch(`${httpBase}/api/gizmo/tasks`);
      return await response.json();
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  /**
   * Reemplaza el token de un entorno de Gizmo (POST /api/gizmo/tokens). El
   * bridge lo valida contra la API y recién ahí lo persiste. No lanza: devuelve
   * `{ ok, environment }` o `{ ok: false, error }`.
   */
  async function saveGizmoToken({ environment, token } = {}) {
    if (!environment || !token) {
      return { ok: false, error: 'Faltan el entorno o el token' };
    }
    try {
      const response = await fetch(`${httpBase}/api/gizmo/tokens`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ environment, token })
      });
      return await response.json();
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  /**
   * Lista las sesiones de opencode de un directorio (para "volver" a una
   * conversación anterior). No lanza: devuelve `{ ok, sessions }` o
   * `{ ok: false, error }`.
   */
  async function fetchSessions(directory) {
    try {
      const response = await fetch(
        `${httpBase}/api/sessions?directory=${encodeURIComponent(directory)}`
      );
      return await response.json();
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  /**
   * Catálogo de modelos y variantes disponibles (GET /api/models). No lanza.
   */
  async function fetchModels() {
    try {
      const response = await fetch(`${httpBase}/api/models`);
      return await response.json();
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  /**
   * Pide los mensajes de una sesión de opencode (para replayear la conversación
   * al volver a ella). No lanza.
   */
  async function fetchSessionMessages(directory, sessionId) {
    try {
      const response = await fetch(
        `${httpBase}/api/session/messages?directory=${encodeURIComponent(directory)}&id=${encodeURIComponent(sessionId)}`
      );
      return await response.json();
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  /**
   * "Vuelve" a una sesión anterior: trae sus mensajes, reemplaza la conversación
   * del objetivo con ellos y le dice al bridge que continúe esa sesión.
   */
  async function loadGizmoSession({ targetId, cwd, name, sessionId } = {}) {
    if (!targetId || !sessionId) {
      return { ok: false, error: 'targetId and sessionId are required' };
    }
    const res = await fetchSessionMessages(cwd, sessionId);
    if (!res?.ok) {
      return { ok: false, error: res?.error || 'No se pudo cargar la sesión' };
    }
    // Reemplazamos la conversación del objetivo con los mensajes de la sesión.
    // Antes vaciamos lo pendiente para que líneas batcheadas viejas NO resuciten
    // por encima de la conversación recién cargada.
    flushPendingLogs();
    // Las imágenes adjuntas se restauran como miniaturas (con su orden).
    logs[targetId] = (Array.isArray(res.messages) ? res.messages : []).map((message) => {
      const entry = {
        stream: message.role === 'user' ? 'user' : 'gizmo',
        line: message.text || '',
        ts: message.ts || Date.now()
      };
      if (Array.isArray(message.images) && message.images.length > 0) {
        entry.attachments = message.images.map((image, index) => ({
          name: `imagen ${index + 1}`,
          src: image.src
        }));
      }
      return entry;
    });
    send('gizmo:session', { targetId, cwd, name, sessionId });
    return { ok: true };
  }

  /**
   * Borra una sesión de opencode de un directorio (para limpiar sesiones viejas).
   * No lanza.
   */
  async function deleteSession(directory, sessionId) {
    try {
      const response = await fetch(
        `${httpBase}/api/sessions?directory=${encodeURIComponent(directory)}&id=${encodeURIComponent(sessionId)}`,
        { method: 'DELETE' }
      );
      return await response.json();
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  /** Desactiva un proyecto y mata cualquier ejecución en curso. */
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
   * Envía un mensaje al asistente Gizmo como conversación interactiva. El
   * bridge lanza `opencode run --agent gizmo --format json` y continúa la
   * misma sesión en los mensajes siguientes; la respuesta vuelve como `log`
   * con `stream: 'gizmo'` y el `targetId` como `projectId`.
   *
   * `attachments` es una lista opcional de `{ name, mime, dataBase64 }`. Si el
   * `targetId` es el de un módulo, se continúa (o crea) el worker de Gizmo de
   * ESE módulo.
   */
  function sendGizmoChat({ targetId, cwd, name, message, start, attachments } = {}) {
    if (!targetId) {
      return false;
    }
    const sent = send('gizmo:chat', { targetId, cwd, name, message, start, attachments });
    if (sent) {
      // Enviar un mensaje es responder: damos por resuelta la pregunta pendiente
      // de ese objetivo. El bridge también la limpia al continuar la sesión, pero
      // esto hace que el bloque desaparezca al instante (sin esperar el ida y vuelta).
      clearPendingQuestion(targetId);
    }
    return sent;
  }

  /**
   * Da por respondida la pregunta pendiente de un objetivo: limpia el `question`
   * local para que el bloque "Pregunta pendiente" (y sus opciones) desaparezca de
   * inmediato. No-op si el objetivo no tiene pregunta pendiente.
   */
  function clearPendingQuestion(targetId) {
    if (targetId && gizmoModules[targetId]?.question) {
      gizmoModules[targetId] = { ...gizmoModules[targetId], question: null };
    }
  }

  /** Cambia el límite de concurrencia (0 = sin límite). */
  function setConcurrency(max) {
    return send('set:concurrency', { max: Number(max) });
  }

  /** Borra los logs de un proyecto. */
  function clearLogs(projectId) {
    // Vaciamos lo pendiente ANTES de limpiar: si no, al vencer la ventana de
    // batch esas líneas volverían a aparecer sobre la lista ya vaciada.
    flushPendingLogs();
    logs[projectId] = [];
  }

  /**
   * Pone a trabajar a Gizmo a partir de NOMBRES de módulo (los que el usuario
   * elige en las opciones del chat). El bridge resuelve cada nombre contra la
   * ruta base, arranca un worker en paralelo por módulo y responde con
   * `gizmo:targets` para que el frontend levante los proyectos.
   */
  function startGizmoWorkByName(names, cwd) {
    return send('gizmo:work', { names, cwd });
  }

  /** Responde una pregunta pendiente de un worker de Gizmo y continúa su sesión. */
  function answerGizmo(projectId, answer) {
    const text = String(answer ?? '').trim();
    if (!projectId || !text) {
      return false;
    }
    const sent = send('gizmo:answer', { projectId, answer: text });
    if (!sent) {
      return false;
    }
    // Dejamos el eco del usuario en el historial (convención `stream: 'user'`) y
    // quitamos la pregunta pendiente ya mismo: así el bloque "Pregunta pendiente"
    // desaparece al enviar, sin esperar el próximo `gizmo:module`.
    appendUserMessage(projectId, text);
    clearPendingQuestion(projectId);
    return true;
  }

  /** Detiene el worker de Gizmo de un módulo. */
  function stopGizmo(projectId) {
    return send('gizmo:stop', { projectId });
  }

  /**
   * Cambia el modelo/variante de un objetivo (proyecto o chat de Gizmo). El bridge
   * lo valida contra el catálogo y lo persiste; aplica desde el próximo turno.
   * La confirmación llega por `gizmo:module` (también cuando todavía no hay
   * worker), así que la etiqueta del selector se actualiza sola.
   */
  function setModuleModel({ targetId, model, variant } = {}) {
    if (!targetId) {
      return false;
    }
    return send('gizmo:setModel', { targetId, model, variant });
  }

  /**
   * Siembra en `gizmoModules` la IA que el bridge ya tiene guardada para un
   * objetivo, para que el selector muestre lo aplicado ANTES del primer turno
   * (los workers nacen ahí). Solo mezcla `model`/`variant`: no inventa estado de
   * worker. Se usa al cargar el catálogo (`choices` de `/api/models`).
   */
  function seedModelChoice(targetId, { model, variant } = {}) {
    if (!targetId) {
      return;
    }
    gizmoModules[targetId] = {
      ...gizmoModules[targetId],
      projectId: targetId,
      model: model || null,
      variant: variant || null
    };
  }

  /**
   * Empieza una conversación NUEVA para un objetivo de Gizmo: el bridge olvida
   * la sesión de opencode y el próximo turno nace limpio.
   */
  function resetGizmoChat(targetId) {
    return send('gizmo:reset', { targetId });
  }

  /** Cierra la conexión y cancela reconexiones (al desmontar la app). */
  function disconnect() {
    disposed = true;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    // Descartamos el vaciado pendiente de logs entrantes para no dejar timers vivos.
    if (pendingLogTimer !== null) {
      clearTimeout(pendingLogTimer);
      pendingLogTimer = null;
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
    projects,
    statuses,
    logs,
    connected,
    maxConcurrency,
    lastError,
    gizmoModules,
    subagents,
    gizmoTargets,
    scan,
    fetchGizmoTasks,
    saveGizmoToken,
    fetchSessions,
    fetchModels,
    loadGizmoSession,
    deleteSession,
    stop,
    sendPrompt,
    sendGizmoChat,
    setConcurrency,
    clearLogs,
    startGizmoWorkByName,
    appendUserMessage,
    appendSystemMessage,
    answerGizmo,
    stopGizmo,
    setModuleModel,
    seedModelChoice,
    resetGizmoChat
  };
}

export default useBridge;

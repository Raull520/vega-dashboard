/**
 * server.js
 * ---------------------------------------------------------------------------
 * Responsabilidad: punto de entrada del bridge. Crea el servidor HTTP
 * (Express), monta los endpoints REST y conecta el hub de WebSockets con el
 * ProcessManager.
 *
 * Endpoints REST:
 *  - GET  /api/health   → { ok: true }
 *  - POST /api/scan     → { basePath, projects: [...] }
 *  - GET  /api/commands → { ok: true, commands: [...] } (slash-commands)
 *  - GET  /api/gizmo/tasks  → resumen de tareas pendientes (APP)
 *  - GET  /api/gizmo/tokens → { ok, environments: [{ name, configured }] }
 *  - POST /api/gizmo/tokens → valida y persiste el token de un entorno
 *  - GET  /api/services         → { ok, apis: [...] } (lista de APIs Swagger)
 *  - POST /api/services         → agrega una API y resuelve sus metadatos
 *  - DELETE /api/services       → elimina una API por URL
 *  - GET  /api/services/spec    → resuelve y resume el spec de una API
 *  - POST /api/services/request → proxy de prueba (ejecuta el request real)
 *
 * WebSocket: ws://localhost:<PORT>/ws
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import express from 'express';
import cors from 'cors';

import { scanProjects } from './src/scanner.js';
import { fetchGizmoTasks, validateToken } from './src/gizmo.js';
import { applyToEnv, setStoredToken, tokenStatus } from './src/gizmoTokens.js';
import { syncGizmoAgent } from './src/gizmoAgent.js';
import { listSessions, exportSessionMessages, deleteSession } from './src/sessions.js';
import { listCommands } from './src/commands.js';
import { readModelCatalog } from './src/models.js';
import { getAllModelChoices } from './src/moduleModels.js';
import { fetchSpec, summarizeSpec, buildFormModel } from './src/services.js';
import { listApis, addApi, updateApiMeta, removeApi, executeRequest } from './src/serviceApis.js';
import { ProcessManager } from './src/processManager.js';
import { GizmoManager } from './src/gizmoManager.js';
import { createRunLimiter } from './src/runLimiter.js';
import { createWsHub } from './src/wsHub.js';

// Puerto del bridge (se puede cambiar con la variable PORT).
const PORT = Number(process.env.PORT) || 8787;

// Host de escucha. Por defecto SOLO loopback: el bridge puede lanzar procesos
// hijos, así que no debe quedar expuesto a la LAN. Se puede sobreescribir con
// la variable HOST a sabiendas del riesgo.
const HOST = process.env.HOST || '127.0.0.1';

/**
 * ¿El origen de una petición es local? Aceptamos peticiones SIN `Origin`
 * (clientes nativos y el mismo origen) y orígenes cuyo host sea loopback. Esto
 * deja funcionar a Vite en desarrollo (`http://localhost:5173`) y al build
 * liviano servido por el propio bridge (mismo origen), pero bloquea páginas web
 * ajenas y orígenes remotos.
 */
function isLocalOrigin(origin) {
  if (!origin) {
    return true;
  }
  try {
    const { hostname } = new URL(origin);
    return ['localhost', '127.0.0.1', '::1', '[::1]'].includes(hostname);
  } catch {
    return false;
  }
}

/**
 * Parsea `MAX_CONCURRENCY` a prueba de errores:
 *  - ausente, vacía o no numérica → 1 (valor por defecto).
 *  - `0` explícito → sin límite.
 * Así un typo (por ejemplo `MAX_CONCURRENCY=abc`) ya NO quita el límite en
 * silencio, que era el problema del viejo `Number(env) || 0`.
 */
function parseMaxConcurrency(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return 1;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : 1;
}

// Límite de ejecuciones simultáneas (cupos). 0 = sin límite.
const DEFAULT_MAX_CONCURRENCY = parseMaxConcurrency(process.env.MAX_CONCURRENCY);

// Sincronizamos `process.env` con el token vivo del store al arrancar, así los
// procesos hijos de `opencode` heredan el token vigente (la variable externa,
// si existe, siempre gana). Reemplazar un token vuelve a llamar a applyToEnv().
applyToEnv();

// Sincronizamos el agente Gizmo del repo al directorio global de opencode en
// cada arranque (namespaced `vega-gizmo.md`, idempotente). Es BEST-EFFORT: si
// falla, lo avisamos y seguimos; el bridge nunca se cae por esto.
const agentSync = syncGizmoAgent();
if (agentSync.ok) {
  console.log(
    agentSync.installed
      ? `[vega-bridge] Agente Gizmo sincronizado en ${agentSync.target}`
      : `[vega-bridge] Agente Gizmo ya al día en ${agentSync.target}`
  );
} else {
  console.warn(`[vega-bridge] No se pudo sincronizar el agente Gizmo: ${agentSync.error}`);
}

const app = express();
// CORS restringido a orígenes locales: el frontend (otro puerto en desarrollo)
// puede llamar al bridge, pero NO reflejamos cualquier origen ajeno.
app.use(cors({ origin: (origin, callback) => callback(null, isLocalOrigin(origin)) }));
app.use(express.json({ limit: '1mb' }));

const server = http.createServer(app);

// Limitador COMPARTIDO: un único presupuesto de procesos para los proyectos y los
// turnos de Gizmo, así el total de `opencode` corriendo nunca se desborda.
const runLimiter = createRunLimiter({ max: DEFAULT_MAX_CONCURRENCY });

// El ProcessManager es el dueño de los proyectos y de los procesos hijos. Le
// inyectamos el limitador compartido (solo visibilidad al activar; el cupo se
// pide al ejecutar).
const processManager = new ProcessManager({
  maxConcurrency: DEFAULT_MAX_CONCURRENCY,
  limiter: runLimiter
});
// El GizmoManager orquesta los turnos de trabajo del agente Gizmo. Recibe el
// mismo limitador compartido (su uso llega en un slice posterior).
const gizmoManager = new GizmoManager({ limiter: runLimiter });
// El hub comparte el mismo servidor HTTP y usa el ProcessManager + GizmoManager.
// Le pasamos el predicado de origen local para que rechace handshakes remotos.
const hub = createWsHub({
  server,
  processManager,
  gizmoManager,
  isOriginAllowed: isLocalOrigin
});

// Chequeo de salud simple.
app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

// Escaneo de proyectos. El resultado también se difunde por WebSocket para que
// todas las pestañas abiertas queden sincronizadas.
app.post('/api/scan', async (req, res) => {
  const { basePath } = req.body || {};
  try {
    const result = await scanProjects(basePath);
    hub.broadcast('scan:result', result);
    res.json(result);
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message || 'Scan failed' });
  }
});

// Tareas pendientes de Gizmo (entorno APP de Acme). El resumen se
// calcula en el bridge para no exponer tokens ni URLs al frontend.
app.get('/api/gizmo/tasks', async (_req, res) => {
  try {
    const result = await fetchGizmoTasks();
    res.json(result);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message || 'Gizmo tasks failed' });
  }
});

// Estado de configuración de los tokens de Gizmo. Devuelve SOLO booleanos
// (nunca los valores): `configured` indica si hay token en la variable externa
// o en el store local. El token por defecto del agente no se cuenta acá.
app.get('/api/gizmo/tokens', (_req, res) => {
  const status = tokenStatus();
  res.json({
    ok: true,
    environments: [{ name: 'APP', configured: Boolean(status.APP) }]
  });
});

// Reemplaza el token de un entorno: primero lo VALIDA contra la API con el
// token candidato; solo si responde OK lo persiste en el store y lo inyecta en
// `process.env`. Nunca devuelve ni registra el valor del token.
app.post('/api/gizmo/tokens', async (req, res) => {
  const { environment, token } = req.body || {};
  const name = typeof environment === 'string' ? environment.trim().toUpperCase() : '';
  if (name !== 'APP') {
    return res.status(400).json({ ok: false, error: `Entorno no válido: ${environment ?? ''}` });
  }
  const value = typeof token === 'string' ? token.trim() : '';
  if (!value) {
    return res.status(400).json({ ok: false, error: 'El token está vacío' });
  }

  const validation = await validateToken(name, value);
  if (!validation.ok) {
    return res.json({ ok: false, error: validation.error });
  }

  const stored = setStoredToken(name, value);
  if (!stored.ok) {
    return res.json({ ok: false, error: stored.error });
  }

  res.json({ ok: true, environment: name });
});

// Slash-commands disponibles para el compositor. Solo exponemos nombre y
// descripción; nunca rutas, tokens ni URLs de tareas.
app.get('/api/commands', (_req, res) => {
  res.json({ ok: true, commands: listCommands() });
});

// Catálogo de modelos y variantes disponibles (solo ids; sin credenciales), el
// modelo por defecto configurado en gentle-ai (para preseleccionarlo) y las
// elecciones ya guardadas por objetivo (para mostrarlas antes de que exista un
// worker).
app.get('/api/models', (_req, res) => {
  res.json({
    ok: true,
    models: readModelCatalog(),
    defaultModel: gizmoManager.getDefaultModel(),
    choices: getAllModelChoices()
  });
});

// Sesiones de opencode de un directorio (para "volver" a una conversación).
// Solo id, título y fechas; nunca tokens ni contenido.
app.get('/api/sessions', async (req, res) => {
  try {
    const result = await listSessions(req.query.directory);
    res.json(result);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message || 'Sessions failed' });
  }
});

// Mensajes de una sesión de opencode (para replayear la conversación al volver).
app.get('/api/session/messages', async (req, res) => {
  try {
    const result = await exportSessionMessages(req.query.directory, req.query.id);
    res.json(result);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message || 'Session export failed' });
  }
});

// Borra una sesión de opencode.
app.delete('/api/sessions', async (req, res) => {
  try {
    const result = await deleteSession(req.query.directory, req.query.id);
    res.json(result);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message || 'Session delete failed' });
  }
});

// ---------------------------------------------------------------------------
// Servicios: explorador de APIs OpenAPI/Swagger.
// La lista de rutas se persiste en `bridge/data/service-apis.json` (NO
// versionado). El bridge hace de proxy porque el navegador no puede llamar a los
// hosts de la LAN (CORS). Todo es REST: no se agrega ningún `type` de WebSocket,
// y estas llamadas NO pasan por `runLimiter` (no lanzan ningún proceso de
// `opencode`).
// ---------------------------------------------------------------------------

// Lista de APIs cargadas.
app.get('/api/services', (_req, res) => {
  res.json({ ok: true, apis: listApis() });
});

// Agrega una API por su ruta de Swagger UI. Tras guardarla, intenta resolver el
// título/versión/cantidad de endpoints REALES con el spec; si la red falla,
// conserva lo que se haya provisto (o vacío).
app.post('/api/services', async (req, res) => {
  const { url, title } = req.body || {};
  const added = addApi({ url, title });
  if (!added.ok) {
    return res.status(400).json({ ok: false, error: added.error });
  }
  try {
    const { spec } = await fetchSpec(added.api.url, { refresh: true });
    const summary = summarizeSpec(spec, added.api.url);
    const updated = updateApiMeta(added.api.url, {
      title: summary.title || added.api.title,
      version: summary.version,
      paths: summary.endpoints.length
    });
    return res.json({ ok: true, api: updated.api || added.api });
  } catch {
    // Sin red: la API queda igual con el título provisto (si lo hubo).
    return res.json({ ok: true, api: added.api });
  }
});

// Elimina una API por su URL.
app.delete('/api/services', (req, res) => {
  const result = removeApi(req.query.url);
  if (!result.ok) {
    return res.status(400).json({ ok: false, error: result.error });
  }
  res.json({ ok: true });
});

// Resuelve y resume el spec de una API. `refresh=1` ignora la cache EN MEMORIA
// (no hay cache en disco: cada consulta puede traer un servicio nuevo) y actualiza
// los metadatos persistidos.
app.get('/api/services/spec', async (req, res) => {
  const url = req.query.url;
  try {
    const { spec, sourceUrl } = await fetchSpec(url, { refresh: req.query.refresh === '1' });
    const summary = summarizeSpec(spec, sourceUrl || url);
    // Cada endpoint viaja con su modelo de formulario adaptativo YA resuelto
    // (los `$ref` y enums se aplanan en el bridge, no en el navegador).
    for (const endpoint of summary.endpoints) {
      endpoint.form = buildFormModel(spec, endpoint, endpoint.method);
    }
    updateApiMeta(url, {
      title: summary.title,
      version: summary.version,
      paths: summary.endpoints.length
    });
    res.json({ ok: true, spec: summary, fetchedAt: Date.now() });
  } catch (err) {
    res.status(502).json({ ok: false, error: err.message || 'No se pudo obtener el spec' });
  }
});

// Proxy de prueba: ejecuta un request real desde el bridge para evitar el CORS
// del navegador. Devuelve el resultado de `executeRequest` tal cual.
app.post('/api/services/request', async (req, res) => {
  const { method, url, headers, body, timeoutMs } = req.body || {};
  const result = await executeRequest({ method, url, headers, body, timeoutMs });
  res.json(result);
});

// ---------------------------------------------------------------------------
// Modo liviano: el bridge sirve el build del frontend (`frontend/dist`) cuando
// existe, así la app corre sin un servidor Vite residente (y el WebSocket queda
// en el mismo origen). En desarrollo, sin build, no montamos nada y Vite sigue
// sirviendo la interfaz.
// ---------------------------------------------------------------------------
// Resolvemos `frontend/dist` relativo a la ubicación de ESTE archivo ESM, para
// que funcione sin importar el directorio desde el que se lance el bridge.
const BRIDGE_DIR = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(BRIDGE_DIR, '../frontend/dist');
const INDEX_HTML = path.join(DIST_DIR, 'index.html');
const HAS_DIST = fs.existsSync(INDEX_HTML);

if (HAS_DIST) {
  // Assets estáticos del build (`/assets/*.js`, `/gizmo.png`, etc.).
  app.use(express.static(DIST_DIR));
  // Fallback SPA: cualquier GET/HEAD que NO sea `/api` ni `/ws` y que no haya
  // matcheado un archivo real devuelve `index.html`. Las rutas de la API se
  // registran antes (nunca quedan tapadas) y el upgrade `/ws` lo maneja el hub
  // de WebSockets fuera de Express.
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return next();
    }
    if (req.path.startsWith('/api') || req.path.startsWith('/ws')) {
      return next();
    }
    res.sendFile(INDEX_HTML);
  });
}

// Cualquier otra ruta devuelve 404 en JSON.
app.use((_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

server.listen(PORT, HOST, () => {
  console.log(`[vega-bridge] HTTP + WebSocket listening on http://${HOST}:${PORT}`);
  console.log(`[vega-bridge] WebSocket endpoint: ws://${HOST}:${PORT}/ws`);
  console.log(`[vega-bridge] Max concurrency: ${processManager.maxConcurrency === 0 ? 'unlimited' : processManager.maxConcurrency}`);
});

/** Apagado ordenado: mata procesos hijos y cierra el servidor. */
function shutdown() {
  console.log('[vega-bridge] Shutting down, stopping child processes...');
  processManager.stopAll();
  gizmoManager.stopAll();
  hub.close().finally(() => {
    server.close(() => process.exit(0));
    // Red de seguridad por si algún socket mantiene vivo el servidor.
    setTimeout(() => process.exit(0), 1500).unref();
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

export { app, server };

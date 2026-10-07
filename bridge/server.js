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
 *
 * WebSocket: ws://localhost:<PORT>/ws
 */
import http from 'node:http';
import express from 'express';
import cors from 'cors';

import { scanProjects } from './src/scanner.js';
import { fetchGizmoTasks } from './src/gizmo.js';
import { listSessions, exportSessionMessages, deleteSession } from './src/sessions.js';
import { listCommands } from './src/commands.js';
import { readModelCatalog } from './src/models.js';
import { ProcessManager } from './src/processManager.js';
import { GizmoManager } from './src/gizmoManager.js';
import { createWsHub } from './src/wsHub.js';

// Puerto del bridge (se puede cambiar con la variable PORT).
const PORT = Number(process.env.PORT) || 8787;
// Límite de concurrencia inicial (se puede cambiar con MAX_CONCURRENCY).
// Por defecto 0 = sin límite: todas las cámaras pueden estar activas a la vez.
const DEFAULT_MAX_CONCURRENCY = Number(process.env.MAX_CONCURRENCY) || 0;

const app = express();
// Habilitamos CORS para que el frontend (otro puerto) pueda llamar al bridge.
app.use(cors({ origin: true }));
app.use(express.json({ limit: '1mb' }));

const server = http.createServer(app);

// El ProcessManager es el dueño de las cámaras y de los procesos hijos.
const processManager = new ProcessManager({ maxConcurrency: DEFAULT_MAX_CONCURRENCY });
// El GizmoManager orquesta los turnos de trabajo del agente Gizmo.
const gizmoManager = new GizmoManager();
// El hub comparte el mismo servidor HTTP y usa el ProcessManager + GizmoManager.
const hub = createWsHub({
  server,
  processManager,
  gizmoManager,
  scan: scanProjects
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

// Tareas pendientes de Gizmo (entornos DEMO y APP de Acme). El resumen se
// calcula en el bridge para no exponer tokens ni URLs al frontend.
app.get('/api/gizmo/tasks', async (_req, res) => {
  try {
    const result = await fetchGizmoTasks();
    res.json(result);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message || 'Gizmo tasks failed' });
  }
});

// Slash-commands disponibles para el compositor. Solo exponemos nombre y
// descripción; nunca rutas, tokens ni URLs de tareas.
app.get('/api/commands', (_req, res) => {
  res.json({ ok: true, commands: listCommands() });
});

// Catálogo de modelos y variantes disponibles (solo ids; sin credenciales) y el
// modelo por defecto configurado en gentle-ai (para preseleccionarlo).
app.get('/api/models', (_req, res) => {
  res.json({
    ok: true,
    models: readModelCatalog(),
    defaultModel: gizmoManager.getDefaultModel()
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

// Cualquier otra ruta devuelve 404 en JSON.
app.use((_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

server.listen(PORT, () => {
  console.log(`[vega-bridge] HTTP + WebSocket listening on http://localhost:${PORT}`);
  console.log(`[vega-bridge] WebSocket endpoint: ws://localhost:${PORT}/ws`);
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

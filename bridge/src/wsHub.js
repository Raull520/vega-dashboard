/**
 * wsHub.js
 * ---------------------------------------------------------------------------
 * Responsabilidad: concentrar el servidor WebSocket y enrutar los mensajes
 * entre el frontend y el ProcessManager (y el GizmoManager).
 *
 * Contrato de todos los frames: `{ type, payload }` en JSON.
 *
 * Flujo típico:
 *   navegador → wsHub → processManager → proceso hijo → eventos → broadcast
 *   navegador → wsHub → gizmoManager   → proceso hijo → eventos → broadcast
 */
import { WebSocketServer } from 'ws';

/**
 * Crea el hub WebSocket sobre el servidor HTTP compartido, en la ruta `/ws`.
 *
 * @param {object} options
 * @param {import('node:http').Server} options.server
 * @param {import('./processManager.js').ProcessManager} options.processManager
 * @param {(basePath: string) => Promise<{ basePath: string, projects: object[] }>} [options.scan]
 * @param {import('./gizmoManager.js').GizmoManager} [options.gizmoManager]
 * @param {(origin: string|undefined) => boolean} [options.isOriginAllowed]
 *   Predicado que decide si se acepta un `Origin` en el handshake. Si no se
 *   provee, se permite todo (el hub aislado no conoce la política del bridge).
 */
export function createWsHub({ server, processManager, scan, gizmoManager, isOriginAllowed } = {}) {
  // Por defecto permitimos todos los orígenes; `server.js` inyecta la política
  // real (solo loopback) para bloquear orígenes remotos/ajenos.
  const allowOrigin = typeof isOriginAllowed === 'function' ? isOriginAllowed : () => true;
  const wss = new WebSocketServer({
    server,
    path: '/ws',
    // Rechaza el handshake de un origen NO local antes de aceptar el socket.
    verifyClient: (info) => allowOrigin(info.origin)
  });

  /** Envía un mensaje a TODOS los clientes conectados. */
  function broadcast(type, payload) {
    const message = JSON.stringify({ type, payload });
    for (const client of wss.clients) {
      if (client.readyState === client.OPEN) {
        client.send(message);
      }
    }
  }

  /** Envía un mensaje a un único cliente (respuestas y errores). */
  function safeSend(socket, type, payload) {
    if (socket.readyState === socket.OPEN) {
      socket.send(JSON.stringify({ type, payload }));
    }
  }

  // --- Agrupado de logs salientes (ventana de ~50 ms) -----------------------
  // En vez de emitir un frame por línea, encolamos los `log` y los vaciamos
  // juntos al vencer la ventana. Se conserva EXACTAMENTE el frame
  // `{ type: 'log', payload: { projectId, stream, line, ts } }` y el orden de
  // producción original (FIFO). Las líneas `debug` NO se filtran: siguen
  // llegando al frontend, que decide mostrarlas u ocultarlas.
  const LOG_FLUSH_MS = 50;
  let logQueue = [];
  let logFlushTimer = null;

  /** Vacía la cola de logs emitiendo cada frame en su orden de llegada. */
  function flushLogs() {
    logFlushTimer = null;
    if (logQueue.length === 0) {
      return;
    }
    const batch = logQueue;
    logQueue = [];
    for (const payload of batch) {
      broadcast('log', payload);
    }
  }

  /** Encola una línea de log y programa el vaciado si aún no hay uno pendiente. */
  function queueLog(payload) {
    logQueue.push(payload);
    if (logFlushTimer === null) {
      logFlushTimer = setTimeout(flushLogs, LOG_FLUSH_MS);
    }
  }

  // Reenvía los eventos del ProcessManager a todos los clientes conectados.
  processManager.on('state', (payload) => broadcast('project:state', payload));
  processManager.on('log', (payload) => queueLog(payload));
  processManager.on('exit', (payload) => broadcast('process:exit', payload));
  processManager.on('concurrency', (payload) => broadcast('concurrency:state', payload));

  // Reenvía los eventos del GizmoManager (si está presente) a los clientes.
  // Los turnos de Gizmo emiten `gizmo:module` (estado) y `log` (líneas).
  if (gizmoManager) {
    gizmoManager.on('module', (payload) => broadcast('gizmo:module', payload));
    gizmoManager.on('log', (payload) => queueLog(payload));
    // Targets resueltos: el frontend levanta un proyecto por módulo.
    gizmoManager.on('targets', (payload) => broadcast('gizmo:targets', payload));
    // Delegaciones a subagentes (tool `task`): estado + respuesta por `key`.
    gizmoManager.on('subagent', (payload) => broadcast('subagent', payload));
  }

  /** Procesa un mensaje entrante del frontend. */
  async function handleMessage(socket, raw) {
    let message;
    try {
      message = JSON.parse(raw.toString());
    } catch {
      safeSend(socket, 'error', { message: 'Invalid JSON message' });
      return;
    }

    const { type, payload = {} } = message || {};

    switch (type) {
      // Activa un proyecto (reserva un lugar). No lanza ningún proceso.
      case 'process:start': {
        const result = processManager.activate(payload);
        if (!result.ok) {
          safeSend(socket, 'error', { message: result.error });
        }
        break;
      }
      // Desactiva un proyecto y mata cualquier ejecución en curso.
      case 'process:stop': {
        const result = processManager.deactivate(payload.projectId);
        if (!result.ok) {
          safeSend(socket, 'error', { message: result.error });
        }
        break;
      }
      // Envía un prompt y lanza `opencode run` de forma no interactiva.
      // Acepta adjuntos (imágenes) y un agente opcional; `runPrompt` es async
      // porque escribe los adjuntos en archivos temporales antes de lanzar.
      case 'agent:prompt': {
        const result = await processManager.runPrompt(payload);
        if (!result.ok) {
          safeSend(socket, 'error', { message: result.error });
        }
        break;
      }
      // Arranca el trabajo de Gizmo sobre uno o más módulos. Cada turno es un
      // proceso `opencode run` independiente que continúa su propia sesión.
      case 'gizmo:work': {
        if (!gizmoManager) {
          safeSend(socket, 'error', { message: 'Gizmo is not available on the bridge' });
          break;
        }
        // Dos formas: `targets` ya resueltos, o `names` + `cwd` para que el
        // bridge los resuelva contra la ruta base (y avise los `gizmo:targets`).
        if (Array.isArray(payload.names) && payload.names.length > 0) {
          const result = await gizmoManager.startByName(payload.names, payload.cwd);
          if (!result.ok) {
            safeSend(socket, 'error', { message: result.error });
          }
        } else {
          gizmoManager.start(payload.targets || []);
        }
        break;
      }
      // Envía un mensaje de chat a Gizmo (asistente interactivo). Reusa la
      // máquina de sesiones: cada mensaje continúa la sesión de ese objetivo.
      case 'gizmo:chat': {
        if (!gizmoManager) {
          safeSend(socket, 'error', { message: 'Gizmo is not available on the bridge' });
          break;
        }
        const result = await gizmoManager.chat(payload.targetId, payload);
        if (!result.ok) {
          safeSend(socket, 'error', { message: result.error });
        }
        break;
      }
      // Responde una pregunta de Gizmo y continúa la misma sesión.
      case 'gizmo:answer': {
        if (!gizmoManager) {
          safeSend(socket, 'error', { message: 'Gizmo is not available on the bridge' });
          break;
        }
        const result = gizmoManager.answer(payload.projectId, payload.answer);
        if (!result.ok) {
          safeSend(socket, 'error', { message: result.error });
        }
        break;
      }
      // Detiene el worker de Gizmo de un módulo.
      case 'gizmo:stop': {
        if (!gizmoManager) {
          safeSend(socket, 'error', { message: 'Gizmo is not available on the bridge' });
          break;
        }
        gizmoManager.stop(payload.projectId);
        break;
      }
      // Empieza una conversación nueva: olvida la sesión de opencode del objetivo.
      case 'gizmo:reset': {
        if (!gizmoManager) {
          safeSend(socket, 'error', { message: 'Gizmo is not available on the bridge' });
          break;
        }
        const result = gizmoManager.reset(payload.targetId);
        if (!result.ok) {
          safeSend(socket, 'error', { message: result.error });
        }
        break;
      }
      // Retoma una sesión de opencode anterior por id (volver a una conversación).
      case 'gizmo:session': {
        if (!gizmoManager) {
          safeSend(socket, 'error', { message: 'Gizmo is not available on the bridge' });
          break;
        }
        const result = gizmoManager.setSession(payload.targetId, payload);
        if (!result.ok) {
          safeSend(socket, 'error', { message: result.error });
        }
        break;
      }
      // Cambia el modelo/variante de un objetivo (proyecto o chat).
      case 'gizmo:setModel': {
        if (!gizmoManager) {
          safeSend(socket, 'error', { message: 'Gizmo is not available on the bridge' });
          break;
        }
        const result = gizmoManager.setModel(payload.targetId, payload);
        if (!result.ok) {
          safeSend(socket, 'error', { message: result.error });
        }
        break;
      }
      // Cambia el límite de concurrencia (0 = sin límite).
      case 'set:concurrency': {
        // ProcessManager emite 'concurrency' y el hub ya lo difunde. Además,
        // `setConcurrency` ya aplica el nuevo máximo al limitador compartido y
        // re-empuja la cola, así que NO hay que volver a llamar `setMax` acá
        // (evita aplicarlo dos veces).
        processManager.setConcurrency(payload.max);
        break;
      }
      // Pide un escaneo de proyectos por WebSocket.
      case 'scan:request': {
        if (typeof scan !== 'function') {
          safeSend(socket, 'error', { message: 'Scan is not available on the bridge' });
          break;
        }
        try {
          const result = await scan(payload.basePath);
          broadcast('scan:result', result);
        } catch (err) {
          safeSend(socket, 'error', { message: err.message || 'Scan failed' });
        }
        break;
      }
      default:
        safeSend(socket, 'error', { message: `Unknown message type: ${type}` });
    }
  }

  wss.on('connection', (socket) => {
    // Al conectarse, le contamos al cliente el límite de concurrencia actual.
    safeSend(socket, 'concurrency:state', { max: processManager.maxConcurrency });

    socket.on('message', (raw) => {
      handleMessage(socket, raw).catch((err) => {
        safeSend(socket, 'error', { message: err.message || 'Message handling failed' });
      });
    });

    socket.on('error', (err) => {
      console.error('[ws] client error:', err.message);
    });
  });

  return {
    wss,
    broadcast,
    close: () =>
      new Promise((resolve) => {
        // Antes de cerrar, vaciamos lo que quede pendiente para no perder líneas.
        if (logFlushTimer !== null) {
          clearTimeout(logFlushTimer);
          logFlushTimer = null;
        }
        flushLogs();
        wss.close(resolve);
      })
  };
}

export default createWsHub;

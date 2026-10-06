/**
 * wsHub.js
 * ---------------------------------------------------------------------------
 * Responsabilidad: concentrar el servidor WebSocket y enrutar los mensajes
 * entre el frontend y el ProcessManager.
 *
 * Contrato de todos los frames: `{ type, payload }` en JSON.
 *
 * Flujo típico:
 *   navegador → wsHub → processManager → proceso hijo → eventos → broadcast
 */
import { WebSocketServer } from 'ws';

/**
 * Crea el hub WebSocket sobre el servidor HTTP compartido, en la ruta `/ws`.
 *
 * @param {object} options
 * @param {import('node:http').Server} options.server
 * @param {import('./processManager.js').ProcessManager} options.processManager
 * @param {(basePath: string) => Promise<{ basePath: string, projects: object[] }>} [options.scan]
 */
export function createWsHub({ server, processManager, scan }) {
  const wss = new WebSocketServer({ server, path: '/ws' });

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

  // Reenvía los eventos del ProcessManager a todos los clientes conectados.
  processManager.on('state', (payload) => broadcast('project:state', payload));
  processManager.on('log', (payload) => broadcast('log', payload));
  processManager.on('exit', (payload) => broadcast('process:exit', payload));
  processManager.on('concurrency', (payload) => broadcast('concurrency:state', payload));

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
      // Activa una cámara (reserva un lugar). No lanza ningún proceso.
      case 'process:start': {
        const result = processManager.activate(payload);
        if (!result.ok) {
          safeSend(socket, 'error', { message: result.error });
        }
        break;
      }
      // Desactiva una cámara y mata cualquier ejecución en curso.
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
      // Cambia el límite de concurrencia (0 = sin límite).
      case 'set:concurrency': {
        // ProcessManager emite 'concurrency' y el hub ya lo difunde.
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
    close: () => new Promise((resolve) => wss.close(resolve))
  };
}

export default createWsHub;

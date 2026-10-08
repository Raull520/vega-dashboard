/**
 * sessions.js
 * ---------------------------------------------------------------------------
 * Responsabilidad: hablar con las sesiones de opencode para el dashboard:
 *  - listar las sesiones de un DIRECTORIO ("volver" a una conversación),
 *  - exportar los mensajes de una sesión (replayear la conversación, con sus
 *    imágenes adjuntas),
 *  - borrar una sesión.
 *
 * Envuelve los comandos `opencode session list|delete` y `opencode export`.
 *
 * Seguridad: no expone tokens ni URLs de tareas; solo id, título, fechas,
 * mensajes y las imágenes que el usuario adjuntó.
 */
import { spawnCommand } from './spawnCommand.js';

const OPENCODE_BIN = process.env.OPENCODE_BIN || 'opencode';
// Cuántas sesiones devolvemos como máximo (las más recientes).
const MAX_SESSIONS = 20;
// Tope de espera de cada comando (ms).
const TIMEOUT_MS = 20000;

/** Normaliza un directorio para comparar: sin separador final y en minúsculas. */
function normalizeDir(value) {
  return String(value || '')
    .replace(/[\\/]+$/, '')
    .toLowerCase();
}

/**
 * Corre `opencode <args>` en un directorio y devuelve `{ ok, stdout, error }`.
 * Nunca lanza. El CLI puede escribir logs en stderr; solo capturamos stdout.
 */
function runOpencode(directory, args) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawnCommand({ command: OPENCODE_BIN, args, cwd: directory });
    } catch (err) {
      resolve({ ok: false, error: err.message });
      return;
    }

    let stdout = '';
    let settled = false;
    const finish = (result) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // best-effort
      }
      finish({ ok: false, error: 'opencode timed out' });
    }, TIMEOUT_MS);

    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr?.on('data', () => {
      // Ignoramos los logs del CLI.
    });
    child.on('error', (err) => finish({ ok: false, error: err.message }));
    child.on('close', (code) => {
      if (code !== 0) {
        finish({ ok: false, error: `opencode exited ${code}` });
        return;
      }
      finish({ ok: true, stdout });
    });
  });
}

/**
 * Extrae el array JSON de la salida del CLI y lo filtra por directorio. El CLI
 * puede imprimir líneas de log (p. ej. `[skill-registry] ...`) ANTES del JSON,
 * así que buscamos el arranque del array (`[{` o `[]`). Nunca lanza.
 */
export function parseSessionList(stdout, directory) {
  const text = String(stdout || '');
  const match = text.match(/\[\s*[{}\]]/);
  if (!match || match.index === undefined) {
    return [];
  }
  let parsed;
  try {
    parsed = JSON.parse(text.slice(match.index));
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) {
    return [];
  }
  const target = normalizeDir(directory);
  return parsed
    .filter(
      (session) =>
        session &&
        typeof session.id === 'string' &&
        normalizeDir(session.directory) === target
    )
    .sort((a, b) => (Number(b.updated) || 0) - (Number(a.updated) || 0))
    .slice(0, MAX_SESSIONS)
    .map((session) => ({
      id: session.id,
      title: session.title || '(sin título)',
      updated: Number(session.updated) || 0,
      created: Number(session.created) || 0
    }));
}

/**
 * Quita del texto de un mensaje de usuario el "ruido" que inyecta Vega: las
 * comillas envolventes que agrega opencode al guardar y los preámbulos de
 * arranque del chat. Corta por frases finales conocidas (robusto ante escapes).
 */
function stripInjectedText(text) {
  let value = String(text || '').trim();
  value = value.replace(/^"+/, '').replace(/"+$/, '').trim();
  const preambleEnd = 'en el próximo mensaje.';
  const preambleIndex = value.indexOf(preambleEnd);
  if (preambleIndex >= 0 && preambleIndex < 500) {
    value = value.slice(preambleIndex + preambleEnd.length).trim();
  }
  const startupEnd = 'No uses la herramienta question.';
  const startupIndex = value.indexOf(startupEnd);
  if (startupIndex >= 0 && startupIndex < 500) {
    value = value.slice(startupIndex + startupEnd.length).trim();
  }
  // El arranque de la consola de un módulo INDEPENDIENTE agrega una frase extra
  // DESPUÉS del preámbulo; la recortamos para que al retomar la sesión la
  // primera burbuja del usuario no muestre el texto inyectado.
  const moduleEnd = 'trabajá directo sobre este módulo.';
  const moduleIndex = value.indexOf(moduleEnd);
  if (moduleIndex >= 0 && moduleIndex < 700) {
    value = value.slice(moduleIndex + moduleEnd.length).trim();
  }
  value = value.replace(/^"+/, '').replace(/"+$/, '').trim();
  return value;
}

/**
 * Parsea la salida de `opencode export <id>` (`{ info, messages }`) y la
 * normaliza a `[{ role, text, ts, images? }]`. Los `file` parts de imagen se
 * devuelven como `images: [{ src, mime }]` (con `src` = data URL). Los mensajes
 * sin texto ni imagen se omiten.
 */
export function parseSessionMessages(stdout) {
  const text = String(stdout || '');
  const match = text.match(/\{\s*"info"/);
  const start = match && match.index !== undefined ? match.index : text.indexOf('{');
  if (start < 0) {
    return [];
  }
  let parsed;
  try {
    parsed = JSON.parse(text.slice(start));
  } catch {
    return [];
  }
  const messages = Array.isArray(parsed?.messages) ? parsed.messages : [];
  const out = [];
  for (const message of messages) {
    const role = message?.info?.role;
    if (role !== 'user' && role !== 'assistant') {
      continue;
    }
    const parts = Array.isArray(message?.parts) ? message.parts : [];
    const joined = parts
      .filter((part) => part?.type === 'text' && typeof part.text === 'string')
      .map((part) => part.text)
      .join('\n')
      .trim();
    const images = parts
      .filter(
        (part) =>
          part?.type === 'file' &&
          typeof part.url === 'string' &&
          part.url.startsWith('data:image/')
      )
      .map((part) => ({ src: part.url, mime: part.mime || 'image/*' }));
    if (!joined && images.length === 0) {
      continue;
    }
    const clean = role === 'user' ? stripInjectedText(joined) : joined;
    if (!clean && images.length === 0) {
      continue;
    }
    const entry = { role, text: clean, ts: Number(message?.info?.time?.created) || 0 };
    if (images.length > 0) {
      entry.images = images;
    }
    out.push(entry);
  }
  return out;
}

/**
 * Lista las sesiones de opencode del directorio dado. Nunca lanza.
 *
 * @param {string} directory
 * @returns {Promise<{ok:true,sessions:Array}|{ok:false,error:string}>}
 */
export async function listSessions(directory) {
  if (typeof directory !== 'string' || directory.trim() === '') {
    return { ok: false, error: 'directory is required' };
  }
  const res = await runOpencode(directory, ['session', 'list', '--format', 'json', '-n', '50']);
  if (!res.ok) {
    return { ok: false, error: res.error };
  }
  return { ok: true, sessions: parseSessionList(res.stdout, directory) };
}

/**
 * Exporta los mensajes de una sesión de opencode (para replayear la
 * conversación al "volver" a ella), incluidas las imágenes adjuntas. Nunca lanza.
 *
 * @param {string} directory
 * @param {string} sessionId
 * @returns {Promise<{ok:true,messages:Array}|{ok:false,error:string}>}
 */
export async function exportSessionMessages(directory, sessionId) {
  if (typeof directory !== 'string' || directory.trim() === '') {
    return { ok: false, error: 'directory is required' };
  }
  if (typeof sessionId !== 'string' || sessionId.trim() === '') {
    return { ok: false, error: 'sessionId is required' };
  }
  const res = await runOpencode(directory, ['export', sessionId.trim()]);
  if (!res.ok) {
    return { ok: false, error: res.error };
  }
  return { ok: true, messages: parseSessionMessages(res.stdout) };
}

/**
 * Borra una sesión de opencode. Nunca lanza.
 *
 * @param {string} directory
 * @param {string} sessionId
 * @returns {Promise<{ok:true}|{ok:false,error:string}>}
 */
export async function deleteSession(directory, sessionId) {
  if (typeof directory !== 'string' || directory.trim() === '') {
    return { ok: false, error: 'directory is required' };
  }
  if (typeof sessionId !== 'string' || sessionId.trim() === '') {
    return { ok: false, error: 'sessionId is required' };
  }
  const res = await runOpencode(directory, ['session', 'delete', sessionId.trim()]);
  if (!res.ok) {
    return { ok: false, error: res.error };
  }
  return { ok: true };
}

export default listSessions;

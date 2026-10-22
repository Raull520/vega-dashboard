/**
 * sessions.js
 * ---------------------------------------------------------------------------
 * Responsabilidad: hablar con las sesiones de opencode para el dashboard:
 *  - listar las sesiones de un DIRECTORIO ("volver" a una conversación),
 *  - exportar los mensajes de una sesión (replayear la conversación, con sus
 *    imágenes adjuntas),
 *  - borrar una sesión.
 *
 * Envuelve los comandos `opencode session list|export|delete`.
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
    // Solo el FINAL de stderr: ahí está el motivo real de un fallo (por ejemplo
    // "session not found"). Sin esto el usuario veía un "opencode exited 1" sin
    // pista alguna de qué comando o por qué había fallado.
    let stderrTail = '';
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
    child.stderr?.on('data', (chunk) => {
      // Lo último que escribe el CLI es lo que explica el fallo; los logs de
      // arranque no aportan, así que nos quedamos con una cola acotada.
      stderrTail = (stderrTail + chunk).slice(-400);
    });
    child.on('error', (err) => finish({ ok: false, error: err.message }));
    child.on('close', (code) => {
      if (code !== 0) {
        const detail = stderrTail.replace(/\s+/g, ' ').trim();
        finish({
          ok: false,
          error: detail ? `opencode exited ${code}: ${detail}` : `opencode exited ${code}`
        });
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
 * Normaliza UNA entrada de `opencode session export` a `{ role, text, ts,
 * images }`. Soporta las dos formas publicadas:
 *
 *  - opencode v2: el usuario es `{ type: 'user', time, text, files }` (las
 *    imágenes viven en `files`, con `data` en base64) y el asistente es
 *    `{ type: 'assistant', time, content: [{ type: 'text'|'reasoning'|'tool' }] }`.
 *  - opencode v1: `{ info: { role, time }, parts: [{ type: 'text'|'file' }] }`.
 *
 * Devuelve `null` si el mensaje no aporta nada visible (p. ej. un turno que solo
 * tiene razonamiento y herramientas).
 */
function normalizeMessage(message) {
  // v2 identifica el rol en `type`; v1, en `info.role`.
  const isV2 = typeof message?.type === 'string';
  const role = isV2 ? message.type : message?.info?.role;
  if (role !== 'user' && role !== 'assistant') {
    return null;
  }

  const parts = isV2
    ? role === 'user'
      ? [{ type: 'text', text: message.text }]
      : Array.isArray(message.content)
        ? message.content
        : []
    : Array.isArray(message.parts)
      ? message.parts
      : [];

  const text = parts
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();

  const images = [];
  if (isV2) {
    // v2: `files: [{ data, mime, source, name }]` con `data` en base64 pelado.
    for (const file of Array.isArray(message.files) ? message.files : []) {
      const mime = typeof file?.mime === 'string' ? file.mime : '';
      const data = typeof file?.data === 'string' ? file.data : '';
      if (!mime.startsWith('image/') || data === '') {
        continue;
      }
      const src = data.startsWith('data:') ? data : `data:${mime};base64,${data}`;
      images.push({ src, mime });
    }
  } else {
    // v1: los adjuntos son `file` parts con la data URL ya armada.
    for (const part of parts) {
      if (
        part?.type === 'file' &&
        typeof part.url === 'string' &&
        part.url.startsWith('data:image/')
      ) {
        images.push({ src: part.url, mime: part.mime || 'image/*' });
      }
    }
  }

  const ts = Number(isV2 ? message?.time?.created : message?.info?.time?.created) || 0;
  return { role, text, ts, images };
}

/**
 * Parsea la salida de `opencode session export <id>` (`{ info, messages }`) y la
 * normaliza a `[{ role, text, ts, images? }]`. Las imágenes se devuelven como
 * `images: [{ src, mime }]` (con `src` = data URL). Los mensajes sin texto ni
 * imagen se omiten.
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
    const normalized = normalizeMessage(message);
    if (!normalized) {
      continue;
    }
    const clean = normalized.role === 'user' ? stripInjectedText(normalized.text) : normalized.text;
    if (!clean && normalized.images.length === 0) {
      continue;
    }
    const entry = { role: normalized.role, text: clean, ts: normalized.ts };
    if (normalized.images.length > 0) {
      entry.images = normalized.images;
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
  // opencode v2 movió el export debajo de `session`: el `opencode export` de
  // primer nivel ya no existe y salía con código 1 (la sesión no se cargaba).
  const res = await runOpencode(directory, ['session', 'export', sessionId.trim()]);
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

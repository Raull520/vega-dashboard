/**
 * attachments.js
 * ---------------------------------------------------------------------------
 * Responsabilidad: validar y escribir en disco los adjuntos (imágenes) que
 * llegan por la consola, como archivos temporales únicos, y limpiarlos después.
 *
 * Se comparte entre `processManager` (prompts de módulos/orquestador) y
 * `gizmoManager` (chat de Gizmo) para no duplicar la lógica.
 *
 * Cada adjunto tiene la forma `{ name, mime, dataBase64 }`. Se acepta tanto
 * base64 "pelado" como una data-URL completa (`data:image/png;base64,...`).
 */
import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { randomUUID } from 'node:crypto';

// Límites de los adjuntos (imágenes pegadas o elegidas con el selector).
export const MAX_ATTACHMENTS = 3;
export const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024; // ~8 MB por archivo

/**
 * Valida los adjuntos y los escribe como archivos temporales únicos.
 * Devuelve `{ ok: true, files: [rutas] }` o `{ ok: false, error }`.
 */
export async function writeAttachments(attachments) {
  if (attachments == null) {
    return { ok: true, files: [] };
  }
  if (!Array.isArray(attachments)) {
    return { ok: false, error: 'attachments must be an array' };
  }
  if (attachments.length === 0) {
    return { ok: true, files: [] };
  }
  if (attachments.length > MAX_ATTACHMENTS) {
    return { ok: false, error: `Too many attachments (max ${MAX_ATTACHMENTS})` };
  }

  // Carpeta temporal propia, dentro del tmpdir del sistema.
  const dir = path.join(os.tmpdir(), 'vega-dashboard');
  await fs.mkdir(dir, { recursive: true });

  const files = [];
  try {
    for (const attachment of attachments) {
      const { name, dataBase64 } = attachment || {};
      if (typeof dataBase64 !== 'string' || dataBase64.trim() === '') {
        throw new Error('attachment dataBase64 is required');
      }

      // Quitamos el prefijo de data-URL si vino incluido.
      let base64 = dataBase64.trim();
      if (base64.startsWith('data:')) {
        const comma = base64.indexOf(',');
        base64 = comma >= 0 ? base64.slice(comma + 1) : '';
      }

      const buffer = Buffer.from(base64, 'base64');
      if (buffer.length === 0) {
        throw new Error(`attachment is empty: ${name || 'unnamed'}`);
      }
      if (buffer.length > MAX_ATTACHMENT_BYTES) {
        const maxMb = MAX_ATTACHMENT_BYTES / (1024 * 1024);
        throw new Error(`attachment too large (max ${maxMb} MB): ${name || 'unnamed'}`);
      }

      // Nombre único; conservamos la extensión original (saneada y corta).
      const ext = path.extname(typeof name === 'string' ? name : '').slice(0, 12);
      const filePath = path.join(dir, `vega-${Date.now()}-${randomUUID()}${ext}`);
      await fs.writeFile(filePath, buffer);
      files.push(filePath);
    }
  } catch (err) {
    // Si algo falla a mitad de camino, borramos lo que ya se escribió.
    await cleanupFiles(files);
    return { ok: false, error: err.message };
  }

  return { ok: true, files };
}

/**
 * Borra archivos temporales de adjuntos. Es "best-effort": nunca lanza, así no
 * rompe el flujo si un archivo ya no está o el disco falla.
 */
export async function cleanupFiles(files) {
  if (!Array.isArray(files) || files.length === 0) {
    return;
  }
  await Promise.all(files.map((filePath) => fs.unlink(filePath).catch(() => {})));
}

export default { writeAttachments, cleanupFiles, MAX_ATTACHMENTS, MAX_ATTACHMENT_BYTES };

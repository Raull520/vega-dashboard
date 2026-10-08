/**
 * gizmoAgent.js
 * ---------------------------------------------------------------------------
 * Responsabilidad: sincronizar el agente Gizmo del repositorio
 * (`agents/gizmo.md`) al directorio global de agentes de opencode, con un
 * nombre namespaced `vega-gizmo.md`.
 *
 * ¿Por qué namespaced? El `gizmo.md` global del usuario puede ser suyo y no
 * queremos pisarlo. Vega instala su propio `vega-gizmo.md`, así el agente del
 * repo es la ÚNICA fuente y las actualizaciones se resuelven solas en cada
 * arranque del bridge (idempotente: si el contenido ya coincide, no escribe).
 *
 * ¿Por qué en el directorio global? Los workers de Gizmo corren con el `cwd`
 * del MÓDULO (`C:\projects\<módulo>`): opencode descubre agentes del
 * directorio global y de los `.opencode/` recorriendo HACIA ARRIBA desde ese
 * cwd, así que un `.opencode/` dentro de vega-dashboard nunca se vería.
 *
 * Esta función NUNCA lanza: devuelve un resultado para que el arranque del
 * bridge sea best-effort y un fallo no lo tumbe.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

// Origen por defecto: el agente del repo, resuelto desde la ubicación de este
// módulo (`bridge/src` → `../../agents/gizmo.md`).
export const DEFAULT_SOURCE_FILE = path.join(here, '..', '..', 'agents', 'gizmo.md');

// Destino por defecto: el directorio global de agentes de opencode.
export const DEFAULT_TARGET_DIR = path.join(os.homedir(), '.config', 'opencode', 'agent');

// Nombre namespaced: no colisiona con un `gizmo.md` global del usuario.
export const DEFAULT_TARGET_NAME = 'vega-gizmo.md';

/**
 * Copia el agente Gizmo del repo al directorio global de opencode.
 *
 * Idempotente: si el destino ya existe con el MISMO contenido, no escribe y
 * devuelve `installed: false`. Si falta o cambió, lo copia (`installed: true`).
 *
 * @param {object} [options]
 * @param {string} [options.sourceFile] Archivo origen (por defecto el del repo).
 * @param {string} [options.targetDir] Directorio destino (por defecto el global).
 * @param {string} [options.targetName] Nombre del archivo destino.
 * @returns {{ok:true, installed:boolean, target:string}|{ok:false, error:string}}
 */
export function syncGizmoAgent({
  sourceFile = DEFAULT_SOURCE_FILE,
  targetDir = DEFAULT_TARGET_DIR,
  targetName = DEFAULT_TARGET_NAME
} = {}) {
  try {
    const target = path.join(targetDir, targetName);

    // El origen se lee primero: si falta o no se puede leer, no creamos el
    // directorio destino ni escribimos nada.
    const source = readFileSync(sourceFile, 'utf8');

    // Si el destino ya tiene exactamente el mismo contenido, es un no-op.
    if (existsSync(target)) {
      let current = null;
      try {
        current = readFileSync(target, 'utf8');
      } catch {
        current = null;
      }
      if (current === source) {
        return { ok: true, installed: false, target };
      }
    }

    mkdirSync(targetDir, { recursive: true });
    copyFileSync(sourceFile, target);
    return { ok: true, installed: true, target };
  } catch (err) {
    return { ok: false, error: err?.message || 'No se pudo sincronizar el agente Gizmo' };
  }
}

export default syncGizmoAgent;

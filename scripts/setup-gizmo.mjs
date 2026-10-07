/**
 * setup-gizmo.mjs
 * ---------------------------------------------------------------------------
 * Responsabilidad: instalar el agente Gizmo del repositorio en el directorio
 * global de agentes de opencode, para que cualquier PC clonada desde este repo
 * tenga Gizmo disponible.
 *
 * ¿Por qué hace falta? opencode descubre los agentes desde el directorio global
 * de configuración (~/.config/opencode/agent) y desde los `.opencode/` de los
 * proyectos recorriendo HACIA ARRIBA desde el cwd del proceso. Los workers de
 * Gizmo corren con el cwd del MÓDULO (C:\projects\<módulo>), así que un
 * `.opencode/agent/` dentro de vega-dashboard NUNCA se descubre: el agente tiene
 * que estar instalado en el directorio global.
 *
 * Uso: `npm run setup:gizmo`. Copia `agents/gizmo.md` al destino, creando las
 * carpetas que falten. Nunca imprime tokens: solo la ruta destino.
 */
import { copyFileSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Resolvemos el origen relativo a ESTE archivo, así funciona sin importar desde
// dónde se invoque el script.
const here = path.dirname(fileURLToPath(import.meta.url));
const source = path.join(here, '..', 'agents', 'gizmo.md');

// Destino: el directorio global de agentes de opencode.
const targetDir = path.join(os.homedir(), '.config', 'opencode', 'agent');
const target = path.join(targetDir, 'gizmo.md');

// Creamos el directorio si falta y copiamos el agente (sobrescribe).
mkdirSync(targetDir, { recursive: true });
copyFileSync(source, target);

console.log(`[vega] Agente Gizmo instalado en: ${target}`);

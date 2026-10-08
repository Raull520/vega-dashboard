/**
 * setup-gizmo.mjs
 * ---------------------------------------------------------------------------
 * Responsabilidad: instalar el agente Gizmo del repositorio en el directorio
 * global de agentes de opencode, con el nombre namespaced `vega-gizmo.md`.
 *
 * Delegado en `bridge/src/gizmoAgent.js` (`syncGizmoAgent`), que es el MISMO
 * mecanismo que usa el bridge al arrancar. Así hay una sola implementación: el
 * paso manual es opcional y sirve para re-sincronizar sin levantar el bridge.
 *
 * ¿Por qué hace falta el directorio global? opencode descubre los agentes desde
 * el directorio global de configuración (~/.config/opencode/agent) y desde los
 * `.opencode/` de los proyectos recorriendo HACIA ARRIBA desde el cwd del
 * proceso. Los workers de Gizmo corren con el cwd del MÓDULO
 * (C:\projects\<módulo>), así que un `.opencode/agent/` dentro de
 * vega-dashboard NUNCA se descubre: el agente tiene que estar en el global.
 *
 * Uso: `npm run setup:gizmo`. Idempotente: si el contenido ya coincide, no
 * reescribe. Nunca imprime tokens: solo la ruta destino.
 */
import { syncGizmoAgent } from '../bridge/src/gizmoAgent.js';

const result = syncGizmoAgent();

if (result.ok) {
  const state = result.installed ? 'instalado' : 'ya al día';
  console.log(`[vega] Agente Gizmo ${state} en: ${result.target}`);
} else {
  console.error(`[vega] No se pudo instalar el agente Gizmo: ${result.error}`);
  process.exitCode = 1;
}

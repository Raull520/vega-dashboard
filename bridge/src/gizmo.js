/**
 * gizmo.js
 * ---------------------------------------------------------------------------
 * Responsabilidad: resolver, en tiempo de ejecución, el entorno de Acme
 * (APP) definido en el agente Gizmo, consultar sus tareas pendientes y devolver
 * un resumen agregado por módulo.
 *
 * IMPORTANTE (seguridad): las URLs (incluyen correos personales) y los tokens
 * NUNCA se escriben en este archivo ni se imprimen en logs. Las URLs se leen en
 * runtime del archivo del agente Gizmo del repo (`agents/gizmo.md`); el token
 * VIVO viene de una variable de entorno o del store local (gitignored). Ya NO
 * hay token por defecto commiteado en el archivo del agente.
 *
 * La instancia de DEMO (desarrollo) se RETIRÓ: Acme dejó de recibir tareas
 * ahí. Queda un solo entorno, `APP`.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { getStoredToken } from './gizmoTokens.js';

// Ruta del agente del repo, resuelta desde la ubicación de este módulo
// (`bridge/src` → `../../agents/gizmo.md`). Es la única fuente de las URLs.
const here = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_AGENT_FILE = path.join(here, '..', '..', 'agents', 'gizmo.md');

// Estados de tarea que Gizmo considera "pendientes" y que pedimos a la API.
const REQUESTED_STATUSES = ['PENDING', 'FAILED_TESTING'];

/**
 * Resuelve la ruta del archivo del agente Gizmo. Se puede forzar con la
 * variable de entorno GIZMO_AGENT_FILE; si no, se usa el agente del repo
 * (`agents/gizmo.md`), que la app auto-sincroniza como `vega-gizmo.md`.
 */
function resolveAgentFile() {
  if (process.env.GIZMO_AGENT_FILE) {
    return process.env.GIZMO_AGENT_FILE;
  }
  return DEFAULT_AGENT_FILE;
}

/**
 * Resuelve el token efectivo del entorno con la cadena de prioridad
 * `env -> store` (ya NO hay token por defecto en el archivo del agente):
 *   1. la variable de entorno (override externo o valor inyectado por el store);
 *   2. el token del store local (gitignored);
 *   3. `null` si no hay ninguno (el entorno se reportará como configuración
 *      incompleta).
 *
 * @param {string} name
 * @returns {string|null}
 */
export function resolveToken(name) {
  if (name !== 'APP') {
    return null;
  }
  return process.env.GIZMO_APP_TOKEN || getStoredToken(name) || null;
}

/**
 * Extrae las URLs de TAREAS del archivo del agente (van entre backticks y
 * contienen `my_tasks`).
 *
 * El `https?://` del comienzo NO es decorativo: sin él, el regex atraviesa los
 * cercos de código ``` del propio archivo del agente y captura el bloque entero
 * (que también contiene `my_tasks`), convirtiendo UNA URL real en dos. Está
 * cubierto por el GUARD de `scripts/gizmo-tasks.test.js`.
 *
 * @param {string} raw contenido del archivo del agente
 * @returns {string[]}
 */
export function extractTaskUrls(raw) {
  return [...String(raw || '').matchAll(/`(https?:\/\/[^`]*my_tasks[^`]*)`/g)].map(
    (match) => match[1]
  );
}

/**
 * Resuelve la configuración del entorno leyendo el archivo del agente.
 *
 * Devuelve un array de descriptores `{ name, url, token }` con UN solo elemento
 * (`APP`). Si el archivo no se puede leer o le falta la URL, el entorno queda con
 * `url` en `null` y se resolverá como error más adelante; la llamada completa NO
 * se descarta.
 */
async function resolveEnvironments() {
  const agentFile = resolveAgentFile();

  let raw = '';
  try {
    raw = await fs.readFile(agentFile, 'utf8');
  } catch {
    // Best-effort: si no se puede leer, seguimos con URL/token nulos y el
    // entorno se reportará como error sin tirar toda la consulta.
    raw = '';
  }

  // Los tokens NO se parsean del archivo: vienen del entorno o del store.
  const urls = extractTaskUrls(raw);

  // FAIL CLOSED: solo aceptamos EXACTAMENTE una URL.
  //
  // Antes había dos y se elegían por POSICIÓN (`urls[0]` = DEMO, `urls[1]` = APP).
  // Con una sola instancia en el sistema, quedarse con `urls[0]` cuando el archivo
  // todavía declara dos significaría mandar el token de APP a la URL de
  // DESARROLLO: una credencial enrutada al host equivocado, en silencio. Preferimos
  // reportar "Configuración incompleta" antes que adivinar.
  const url = urls.length === 1 ? urls[0] : null;

  return [
    {
      name: 'APP',
      url,
      token: resolveToken('APP')
    }
  ];
}

/**
 * Elige el correo de la persona que creó/asignó la tarea. En la API real el
 * campo `created_by` es un correo (el creador); si faltara, se cae al correo
 * del tester (`tester_email`) y, por último, al de la persona asignada.
 *
 * Solo devuelve el valor; nunca lo imprime en logs.
 */
function resolveTaskEmail(task) {
  const candidates = [task?.created_by, task?.tester_email, task?.assigned_to_email];
  for (const value of candidates) {
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
  }
  return '';
}

/**
 * Normaliza una tarea cruda a la forma que consume el frontend. NO incluye
 * tokens ni URLs: solo los campos que el panel Módulos necesita mostrar.
 */
function toTaskSummary(task) {
  return {
    id: task?.id ?? null,
    status: task?.status ?? '',
    description: task?.description ?? '',
    email: resolveTaskEmail(task),
    // Fecha estimada de resolución (día) y fecha de creación (con hora).
    date: task?.task_estimated_resolution_date ?? null,
    createdAt: task?.created_at ?? null,
    // Tipo de incidencia (BUG, FEATURE, ...).
    issueType: task?.issue_type ?? ''
  };
}

/**
 * Agrupa las tareas de un entorno por módulo (clave case-insensitive) y
 * devuelve el resumen del entorno.
 *
 * Por módulo: cantidad, cantidad con FAILED_TESTING, la fecha de entrega más
 * próxima y la lista de tareas (`tasks`). Los módulos se ordenan por fecha más
 * próxima (sin fecha al final) y, a igualdad de fecha, por cantidad descendente.
 */
export function summarizeEnvironment(name, results) {
  const modulesByKey = new Map();
  let failedTesting = 0;

  for (const task of results) {
    const moduleName = task?.module?.name || 'Sin módulo';
    const key = String(moduleName).toLowerCase();

    let entry = modulesByKey.get(key);
    if (!entry) {
      entry = { name: moduleName, count: 0, failedTesting: 0, nextDate: null, tasks: [] };
      modulesByKey.set(key, entry);
    }

    entry.count += 1;
    entry.tasks.push(toTaskSummary(task));

    if (task?.status === 'FAILED_TESTING') {
      entry.failedTesting += 1;
      failedTesting += 1;
    }

    const date = task?.task_estimated_resolution_date;
    if (typeof date === 'string' && date) {
      if (!entry.nextDate || date < entry.nextDate) {
        entry.nextDate = date;
      }
    }
  }

  const modules = [...modulesByKey.values()].sort((a, b) => {
    // Las fechas nulas van al final.
    if (a.nextDate && b.nextDate) {
      if (a.nextDate !== b.nextDate) {
        return a.nextDate < b.nextDate ? -1 : 1;
      }
    } else if (a.nextDate && !b.nextDate) {
      return -1;
    } else if (!a.nextDate && b.nextDate) {
      return 1;
    }
    // A igualdad de fecha (o ambas nulas): más tareas primero.
    return b.count - a.count;
  });

  return { name, ok: true, count: results.length, failedTesting, modules };
}

/**
 * Consulta un entorno y devuelve su resumen o su estado de error. Nunca lanza:
 * un entorno que falla no debe tumbar al otro.
 */
async function fetchEnvironmentResults(environment) {
  const { name, url, token } = environment;

  if (!url || !token) {
    return { name, ok: false, error: 'Configuración incompleta', tasks: [] };
  }

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ status: REQUESTED_STATUSES })
    });

    if (!response.ok) {
      return { name, ok: false, error: `HTTP ${response.status}`, tasks: [] };
    }

    const payload = await response.json();
    const results = Array.isArray(payload?.results) ? payload.results : [];
    return { name, ok: true, tasks: results };
  } catch (err) {
    return { name, ok: false, error: err?.message || 'Error de red', tasks: [] };
  }
}

async function fetchEnvironment(environment) {
  const result = await fetchEnvironmentResults(environment);
  if (!result.ok) {
    return { name: result.name, ok: false, error: result.error };
  }
  return summarizeEnvironment(result.name, result.tasks);
}

/**
 * Valida un token CANDIDATO contra la API de un entorno, sin tocar el store.
 * La URL se resuelve del archivo del agente; el token nuevo se usa solo para
 * esta llamada. Nunca lanza ni expone el token.
 *
 * @param {string} environmentName 'APP'
 * @param {string} token token candidato
 * @returns {Promise<{ok:true}|{ok:false, error:string}>}
 */
export async function validateToken(environmentName, token) {
  const name = typeof environmentName === 'string' ? environmentName.trim().toUpperCase() : '';
  if (name !== 'APP') {
    return { ok: false, error: `Entorno no válido: ${environmentName ?? ''}` };
  }
  const candidate = typeof token === 'string' ? token.trim() : '';
  if (!candidate) {
    return { ok: false, error: 'El token está vacío' };
  }

  let environmentsConfig;
  try {
    environmentsConfig = await resolveEnvironments();
  } catch (err) {
    return { ok: false, error: err?.message || 'No se pudo resolver la configuración' };
  }

  const environment = environmentsConfig.find((env) => env.name === name);
  if (!environment?.url) {
    return { ok: false, error: 'Configuración incompleta' };
  }

  try {
    const response = await fetch(environment.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${candidate}`
      },
      body: JSON.stringify({ status: REQUESTED_STATUSES })
    });

    if (!response.ok) {
      return { ok: false, error: `HTTP ${response.status}` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err?.message || 'Error de red' };
  }
}

/**
 * Consulta las tareas CRUDAS (sin agrupar) de ambos entornos. Es para uso
 * interno del bridge: permite pasarle a cada worker las tareas de SU módulo sin
 * que el agente las vuelva a buscar (ahorra un proceso por módulo).
 */
export async function fetchGizmoTasksDetailed() {
  let environmentsConfig;
  try {
    environmentsConfig = await resolveEnvironments();
  } catch (err) {
    return {
      ok: false,
      error: err?.message || 'No se pudo resolver la configuración de Gizmo',
      environments: []
    };
  }

  const environments = await Promise.all(environmentsConfig.map(fetchEnvironmentResults));
  return { ok: true, environments };
}

/**
 * Consulta las tareas pendientes de ambos entornos en paralelo y devuelve el
 * resumen agregado.
 *
 * Forma de la respuesta:
 *   { ok, generatedAt, total, failedTesting, environments: [...] }
 *
 * `total` y `failedTesting` suman solo los entornos que respondieron bien.
 * Si la resolución de configuración falla por completo, devuelve
 * `{ ok: false, error, environments: [] }`.
 */
export async function fetchGizmoTasks() {
  let environmentsConfig;
  try {
    environmentsConfig = await resolveEnvironments();
  } catch (err) {
    return { ok: false, error: err?.message || 'No se pudo resolver la configuración de Gizmo', environments: [] };
  }

  // Promise.all garantiza concurrencia y que un fallo no rechace al otro.
  const environments = await Promise.all(environmentsConfig.map(fetchEnvironment));

  let total = 0;
  let failedTesting = 0;
  for (const environment of environments) {
    if (environment.ok) {
      total += environment.count;
      failedTesting += environment.failedTesting;
    }
  }

  return {
    ok: true,
    generatedAt: Date.now(),
    total,
    failedTesting,
    environments
  };
}

export default fetchGizmoTasks;

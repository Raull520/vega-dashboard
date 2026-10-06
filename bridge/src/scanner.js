/**
 * scanner.js
 * ---------------------------------------------------------------------------
 * Responsabilidad: escanear una carpeta base y detectar qué subcarpetas son
 * proyectos.
 *
 * Un subdirectorio se considera "proyecto" cuando contiene al menos uno de los
 * archivos marcadores de la lista PROJECT_MARKERS (o una carpeta `.git`).
 * Cada proyecto detectado informa su `kind` (node, rust, python, etc.).
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';

/**
 * Archivos marcadores de proyecto. El orden de la lista también define qué
 * `kind` se reporta cuando hay más de un marcador.
 */
const PROJECT_MARKERS = [
  { file: 'package.json', kind: 'node' },
  { file: 'Cargo.toml', kind: 'rust' },
  { file: 'pyproject.toml', kind: 'python' },
  { file: 'go.mod', kind: 'go' },
  { file: 'requirements.txt', kind: 'python' },
  { file: 'composer.json', kind: 'php' },
  { file: 'Gemfile', kind: 'ruby' },
  { file: '.sln', kind: 'dotnet' }
];

const MARKER_NAMES = PROJECT_MARKERS.map((marker) => marker.file);
// `.git` cuenta como marcador aunque no tenga un `kind` propio.
const MARKER_SET = new Set([...MARKER_NAMES, '.git']);

/**
 * ¿La carpeta contiene algún marcador de proyecto?
 * Los nombres se comparan exacto, salvo `.sln`, que se busca por extensión.
 */
function hasAnyMarker(entryNames) {
  for (const name of entryNames) {
    if (MARKER_SET.has(name) || name.toLowerCase().endsWith('.sln')) {
      return true;
    }
  }
  return false;
}

/**
 * Construye un identificador (slug) determinístico a partir de una ruta
 * absoluta. Es estable para una misma ruta y seguro para usar como clave de un
 * Map: conserva toda la ruta saneada, así dos proyectos distintos nunca
 * colisionan en el mismo id.
 */
export function slugifyPath(absolutePath) {
  return absolutePath
    .replace(/[\\/]+/g, '-')
    .replace(/[^a-zA-Z0-9._-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase();
}

/**
 * Inspecciona un único directorio y devuelve la descripción del proyecto
 * cuando contiene al menos un marcador. Devuelve `null` si no es un proyecto.
 */
async function detectProject(fullPath, name) {
  let entries;
  try {
    entries = await fs.readdir(fullPath, { withFileTypes: true });
  } catch {
    // Si no se puede leer, simplemente no es un proyecto para nosotros.
    return null;
  }

  const entryNames = new Set(entries.map((entry) => entry.name));
  const hasPackageJson = entryNames.has('package.json');
  const hasGit = entryNames.has('.git');

  let kind = null;
  for (const marker of PROJECT_MARKERS) {
    const found = marker.file === '.sln'
      ? [...entryNames].some((entry) => entry.toLowerCase().endsWith('.sln'))
      : entryNames.has(marker.file);
    if (found) {
      kind = marker.kind;
      break;
    }
  }

  if (!hasAnyMarker(entryNames)) {
    return null;
  }

  if (!kind) {
    // Solo se encontró `.git`: es un repositorio git sin otro marcador.
    kind = hasGit ? 'git' : 'unknown';
  }

  return {
    id: slugifyPath(fullPath),
    name,
    path: fullPath,
    kind,
    hasPackageJson,
    hasGit
  };
}

/**
 * Escanea un directorio base y devuelve las subcarpetas detectadas como
 * proyectos. Lanza un error con `statusCode = 400` si la ruta falta o es
 * inválida.
 */
export async function scanProjects(basePath) {
  if (typeof basePath !== 'string' || basePath.trim() === '') {
    const error = new Error('basePath is required and must be a non-empty string');
    error.statusCode = 400;
    throw error;
  }

  const resolved = path.resolve(basePath);

  let stat;
  try {
    stat = await fs.stat(resolved);
  } catch {
    const error = new Error(`Path does not exist: ${resolved}`);
    error.statusCode = 400;
    throw error;
  }

  if (!stat.isDirectory()) {
    const error = new Error(`Path is not a directory: ${resolved}`);
    error.statusCode = 400;
    throw error;
  }

  let entries;
  try {
    entries = await fs.readdir(resolved, { withFileTypes: true });
  } catch (err) {
    const error = new Error(`Cannot read directory: ${resolved} (${err.code || err.message})`);
    error.statusCode = 400;
    throw error;
  }

  // Solo miramos subcarpetas directas (no recursivo).
  const directories = entries.filter((entry) => entry.isDirectory());
  const detected = await Promise.all(
    directories.map((entry) => detectProject(path.join(resolved, entry.name), entry.name))
  );

  const projects = detected
    .filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name));

  return { basePath: resolved, projects };
}

/**
 * commands.js
 * ---------------------------------------------------------------------------
 * Responsabilidad: descubrir los slash-commands de OpenCode y reconocerlos al
 * inicio de un mensaje.
 *
 * Un slash-command es un archivo Markdown dentro de la carpeta de comandos de
 * OpenCode (por defecto `~/.config/opencode/commands/`). El NOMBRE del comando
 * es el archivo sin la extensión `.md` y la DESCRIPCIÓN vive en el frontmatter
 * YAML del archivo (campo `description:`).
 *
 * Solo leemos nombre y descripción: nunca exponemos rutas, tokens ni URLs.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Carpeta donde OpenCode guarda los comandos. Se puede sobreescribir con la
 * variable de entorno `VEGA_COMMANDS_DIR` (útil para tests aislados).
 */
function resolveCommandsDir() {
  const override = process.env.VEGA_COMMANDS_DIR;
  if (typeof override === 'string' && override.trim() !== '') {
    return override;
  }
  return path.join(os.homedir(), '.config', 'opencode', 'commands');
}

/**
 * Extrae la descripción del frontmatter YAML (bloque entre los dos primeros
 * `---`). Devuelve una cadena vacía si no hay frontmatter o no hay descripción.
 */
function parseDescription(raw) {
  const frontmatter = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!frontmatter) {
    return '';
  }
  const line = frontmatter[1].match(/^\s*description:\s*(.+?)\s*$/m);
  if (!line) {
    return '';
  }
  // Quitamos comillas simples o dobles que a veces envuelven el valor.
  return line[1].replace(/^["']|["']$/g, '').trim();
}

/**
 * Lista los slash-commands disponibles como `[{ name, description }]`,
 * ordenados por nombre. Best-effort: si la carpeta no existe o falla la
 * lectura, devuelve `[]`.
 *
 * @returns {Array<{ name: string, description: string }>}
 */
export function listCommands() {
  const dir = resolveCommandsDir();

  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    // Carpeta inexistente o sin permisos: no hay comandos que ofrecer.
    return [];
  }

  const commands = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.md')) {
      continue;
    }
    const name = entry.name.slice(0, -'.md'.length);
    if (!name) {
      continue;
    }

    let description = '';
    try {
      description = parseDescription(fs.readFileSync(path.join(dir, entry.name), 'utf8'));
    } catch {
      // Si no se puede leer el archivo, el comando igual existe: queda sin
      // descripción en lugar de desaparecer.
    }
    commands.push({ name, description });
  }

  commands.sort((a, b) => a.name.localeCompare(b.name));
  return commands;
}

/**
 * Reconoce un slash-command al inicio de un mensaje.
 *
 * Devuelve `{ command, args }` solo si el mensaje (recortado) empieza con `/`
 * seguido de un comando EXISTENTE. En cualquier otro caso devuelve `null`, así
 * un simple `/hola` no se trata como comando.
 *
 * @param {unknown} message
 * @returns {{ command: string, args: string } | null}
 */
export function parseSlashCommand(message) {
  if (typeof message !== 'string') {
    return null;
  }
  const trimmed = message.trim();
  if (!trimmed.startsWith('/')) {
    return null;
  }

  const match = trimmed.match(/^\/(\S+)(?:\s+([\s\S]*))?$/);
  if (!match) {
    return null;
  }

  const name = match[1];
  const args = (match[2] || '').trim();
  const known = listCommands().some((command) => command.name === name);
  if (!known) {
    return null;
  }

  return { command: name, args };
}

export default { listCommands, parseSlashCommand };

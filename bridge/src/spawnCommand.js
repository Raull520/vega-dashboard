/**
 * spawnCommand.js
 * ---------------------------------------------------------------------------
 * Responsabilidad: lanzar procesos hijos de forma segura en Windows y en
 * Linux/macOS.
 *
 * ¿Por qué existe este archivo?
 * En Windows, `spawn(comando, args, { shell: true })` une los argumentos con
 * espacios SIN entrecomillarlos. Por eso, cualquier argumento que contenga
 * espacios o comillas (por ejemplo un mensaje escrito por el usuario) se
 * rompe. Acá construimos UNA sola línea de comando, entrecomillando cada
 * argumento, y la ejecutamos con `cmd.exe /d /s /c`. En Linux/macOS el spawn
 * normal ya recibe los argumentos como un array y no hace falta nada especial.
 */
import { spawn } from 'node:child_process';

// Se calcula una sola vez: true si estamos corriendo en Windows.
const IS_WINDOWS = process.platform === 'win32';

/**
 * Entrecomilla un argumento siguiendo las reglas que Windows usa para separar
 * la línea de comando (parser de `CommandLineToArgvW`).
 *
 * Reglas resumidas:
 * - Un argumento sin espacios ni comillas se devuelve tal cual.
 * - Un argumento con espacios o comillas se envuelve entre comillas dobles.
 * - Las comillas dobles internas se escapan con una barra invertida `\`.
 * - Las barras invertidas que preceden a una comilla se duplican.
 *
 * @param {unknown} arg
 * @returns {string} el argumento listo para pegar en la línea de comando.
 */
export function quoteWindowsArg(arg) {
  const value = String(arg);

  // Un argumento vacío se representa como dos comillas.
  if (value.length === 0) {
    return '""';
  }

  // Si no hay espacios ni comillas, no hace falta entrecomillar.
  if (!/[\s"]/.test(value)) {
    return value;
  }

  let quoted = '"';
  let backslashes = 0;

  for (const char of value) {
    if (char === '\\') {
      // Contamos las barras para decidir cuántas duplicar más adelante.
      backslashes += 1;
    } else if (char === '"') {
      // Una comilla literal necesita una barra extra de escape.
      quoted += '\\'.repeat(backslashes * 2 + 1) + '"';
      backslashes = 0;
    } else {
      quoted += '\\'.repeat(backslashes) + char;
      backslashes = 0;
    }
  }

  // Las barras finales deben duplicarse antes de la comilla de cierre.
  quoted += '\\'.repeat(backslashes * 2) + '"';
  return quoted;
}

/**
 * En Windows el proceso se ejecuta con `cmd.exe /c`, que CORTA el comando en el
 * primer salto de línea. Reemplazamos los saltos por espacios para que el
 * argumento llegue completo (mejor eso que quedar truncado).
 *
 * @param {unknown} arg
 * @returns {string}
 */
function normalizeWindowsArg(arg) {
  return String(arg).replace(/[\r\n]+/g, ' ');
}

/**
 * Une el comando y sus argumentos en una única línea de comando, con cada
 * parte correctamente entrecomillada para Windows.
 *
 * @param {string} command
 * @param {string[]} [args]
 * @returns {string}
 */
export function buildWindowsCommandLine(command, args = []) {
  return [command, ...args]
    .map((arg) => quoteWindowsArg(normalizeWindowsArg(arg)))
    .join(' ');
}

/**
 * Lanza un proceso hijo de forma multiplataforma.
 *
 * En Windows arma una línea de comando entrecomillada y la ejecuta con
 * `cmd.exe /d /s /c`, usando `windowsVerbatimArguments` para que Node NO
 * vuelva a tocar las comillas (ya las manejamos nosotros).
 *
 * En Linux/macOS hace un `spawn` normal con el comando y el array de args.
 *
 * @param {object} options
 * @param {string} options.command
 * @param {string[]} [options.args]
 * @param {string} [options.cwd]
 * @param {Record<string,string>} [options.env] variables extra para el hijo
 * @returns {import('node:child_process').ChildProcess}
 */
export function spawnCommand({ command, args = [], cwd, env } = {}) {
  const childEnv = env ? { ...process.env, ...env } : process.env;

  const options = {
    cwd,
    env: childEnv,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe']
  };

  let child;
  if (IS_WINDOWS) {
    const comspec = process.env.ComSpec || process.env.comspec || 'cmd.exe';
    const commandLine = buildWindowsCommandLine(command, args);
    child = spawn(comspec, ['/d', '/s', '/c', `"${commandLine}"`], {
      ...options,
      // Node no debe re-entrecomillar: la línea ya viene armada.
      windowsVerbatimArguments: true
    });
  } else {
    child = spawn(command, args, options);
  }

  // `opencode run` es no interactivo y NO lee stdin. Si lo dejamos abierto (es
  // un pipe), el proceso se queda esperando entrada para siempre y nunca
  // termina: el turno jamás sale de `working`. Cerramos stdin para que avance.
  child.stdin?.end();
  return child;
}

/**
 * Mata un proceso hijo y TODA su descendencia.
 *
 * En Windows el hijo es `cmd.exe` (ver `spawnCommand`) y `opencode` corre como
 * NIETO suyo: `child.kill()` mataría solo el `cmd.exe` y dejaría el `opencode`
 * huérfano corriendo (y el cupo del limitador liberado mientras el proceso real
 * sigue trabajando). Por eso en Windows usamos `taskkill /T /F`, que mata el
 * árbol completo. En Linux/macOS hacemos un kill best-effort.
 *
 * @param {import('node:child_process').ChildProcess | null | undefined} child
 */
export function killProcessTree(child) {
  if (!child || typeof child.pid !== 'number') {
    return;
  }

  if (IS_WINDOWS) {
    try {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore'
      });
    } catch {
      // best-effort: si `taskkill` no está, no hay mucho más que hacer.
    }
    return;
  }

  try {
    child.kill('SIGKILL');
  } catch {
    // El proceso ya había terminado.
  }
}

export default spawnCommand;

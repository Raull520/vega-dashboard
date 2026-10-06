/**
 * check-quoting.js
 * ---------------------------------------------------------------------------
 * Verificación del entrecomillado de Windows. NO invoca al modelo ni a
 * OpenCode: solo lanza Node imprimiendo sus argumentos.
 *
 * Qué hace:
 *  1. Lanza `node -e "console.log(JSON.stringify(process.argv.slice(1)))"`
 *     pasando un argumento que contiene espacios Y una comilla doble.
 *  2. Compara el array recibido con el esperado, carácter por carácter.
 *  3. Sale con código 0 si coincide (PASS) o 1 si no (FAIL).
 *
 * Usa exactamente la misma función `spawnCommand` que usa el bridge, así que
 * valida el camino real de spawn.
 */
import { spawnCommand } from '../src/spawnCommand.js';

// Script que el proceso hijo va a ejecutar: imprime sus argumentos en JSON.
const SCRIPT = 'console.log(JSON.stringify(process.argv.slice(1)))';
// Argumento difícil: espacios + comilla doble.
const ARG = 'hello world "quoted" end';
const EXPECTED = [ARG];

/** Lanza el hijo y junta su stdout/stderr. */
function runChild() {
  return new Promise((resolve) => {
    const child = spawnCommand({
      command: process.execPath,
      args: ['-e', SCRIPT, ARG],
      cwd: process.cwd()
    });

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (data) => { stdout += data; });
    child.stderr.on('data', (data) => { stderr += data; });
    child.on('error', (err) => resolve({ error: err.message, stdout, stderr }));
    child.on('exit', (code) => resolve({ code, stdout, stderr }));
  });
}

const result = await runChild();

console.log('=== Windows quoting check ===');
console.log(`platform: ${process.platform}`);
console.log(`command : ${process.execPath}`);
console.log(`arg     : ${JSON.stringify(ARG)}`);
console.log(`stdout  : ${result.stdout.trim()}`);
if (result.stderr.trim()) {
  console.log(`stderr  : ${result.stderr.trim()}`);
}

let actual = null;
try {
  actual = JSON.parse(result.stdout.trim());
} catch {
  actual = null;
}

const matches = JSON.stringify(actual) === JSON.stringify(EXPECTED);
console.log(`expected: ${JSON.stringify(EXPECTED)}`);
console.log(`actual  : ${JSON.stringify(actual)}`);
console.log(`result  : ${matches ? 'PASS' : 'FAIL'}`);

process.exit(matches ? 0 : 1);

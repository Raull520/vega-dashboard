/**
 * fake-opencode.test.js
 * ---------------------------------------------------------------------------
 * Verifica el nuevo payload de `agent:prompt` (adjuntos + agente) SIN invocar a
 * OpenCode real y SIN hacer llamadas al modelo.
 *
 * Cubre dos caminos:
 *  1. (raw argv) `ProcessManager` arma exactamente los argumentos esperados:
 *     `run --agent <agente> [--file <tmp>...] --thinking --print-logs [--continue] "<msg>"`.
 *     Inyectamos un `spawnFn` falso que solo registra los argumentos.
 *  2. (quoting) `spawnCommand` entrega intactos los argumentos al proceso hijo
 *     (incluidas rutas con espacios y mensajes con comillas). Usamos un
 *     `fake-opencode.js` que imprime sus argumentos en JSON.
 *
 * Uso: `node scripts/fake-opencode.test.js`
 */
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EventEmitter } from 'node:events';

import { ProcessManager, MAIN_TARGET } from '../src/processManager.js';
import { spawnCommand } from '../src/spawnCommand.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FAKE_SCRIPT = path.join(__dirname, 'fake-opencode.js');
const PROJECT_CWD = 'C:\\Proyectos\\demo';
const WORKSPACE = 'C:\\Proyectos\\vega-dashboard';

// Contadores simples para el resumen final.
let passed = 0;
let failed = 0;

/** Ejecuta un paso del test y reporta PASS/FAIL sin frenar los siguientes. */
async function step(label, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`PASS  ${label}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL  ${label}`);
    console.log(`      ${err.message}`);
  }
}

/**
 * Crea un `spawnFn` falso que registra cada llamada y devuelve un child falso
 * (un EventEmitter con stdout/stderr). Así inspeccionamos los argumentos sin
 * lanzar ningún proceso real.
 */
function createRecordingSpawn() {
  const calls = [];
  const spawnFn = ({ command, args, cwd, stdinText }) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdout.setEncoding = () => {};
    child.stderr.setEncoding = () => {};
    child.kill = () => {};
    calls.push({ command, args, cwd, stdinText, child });
    return child;
  };
  return { calls, spawnFn };
}

/** Espera (con timeout) a que un archivo deje de existir. */
async function waitForFileRemoval(filePath, timeoutMs = 1500) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      await fs.access(filePath);
    } catch {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return false;
}

/** Lanza `node fake-opencode.js <args...>` y devuelve los argumentos parseados. */
function runFakeOpenCode(args) {
  return new Promise((resolve, reject) => {
    const child = spawnCommand({
      command: process.execPath,
      args: [FAKE_SCRIPT, ...args],
      cwd: process.cwd()
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (data) => { stdout += data; });
    child.stderr.on('data', (data) => { stderr += data; });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code !== 0) {
        reject(new Error(`fake opencode exited with ${code}: ${stderr.trim()}`));
        return;
      }
      try {
        resolve(JSON.parse(stdout.trim()));
      } catch {
        reject(new Error(`fake opencode returned invalid JSON: ${stdout.trim()}`));
      }
    });
  });
}

// Estado compartido entre pasos.
const A = createRecordingSpawn();
const pmA = new ProcessManager({ maxConcurrency: 10, spawnFn: A.spawnFn });
let tmpFile = null;

console.log('=== fake-opencode test: agent:prompt (attachments + agent) ===\n');

await step('proyecto: args base con --agent gentle-ai-worker y --file <tmp>', async () => {
  const imageBytes = 'fake-image-bytes';
  const result = await pmA.runPrompt({
    projectId: 'proj-1',
    cwd: PROJECT_CWD,
    message: 'hola mundo "con comillas"',
    attachments: [{ name: 'shot.png', mime: 'image/png', dataBase64: Buffer.from(imageBytes).toString('base64') }]
  });

  assert.equal(result.ok, true, `runPrompt falló: ${result.error}`);
  assert.equal(A.calls.length, 1);

  const call = A.calls[0];
  assert.equal(call.command, 'opencode');
  assert.equal(call.cwd, PROJECT_CWD);
  assert.deepEqual(call.args.slice(0, 3), ['run', '--agent', 'gentle-ai-worker']);

  const fileIdx = call.args.indexOf('--file');
  assert.ok(fileIdx > 0, 'debe aparecer --file');
  tmpFile = call.args[fileIdx + 1];
  assert.ok(path.isAbsolute(tmpFile), 'la ruta del adjunto debe ser absoluta');
  assert.ok(
    path.resolve(tmpFile).startsWith(path.resolve(os.tmpdir(), 'vega-dashboard')),
    'el adjunto debe vivir en os.tmpdir()/vega-dashboard'
  );
  // El mensaje va al final, detrás de un flag: `--file` es un array "greedy" y
  // si el mensaje lo sigue directo, opencode lo toma como otra ruta.
  assert.ok(call.args.includes('--thinking'), 'debe incluir --thinking');
  assert.ok(call.args.includes('--print-logs'), 'debe incluir --print-logs');
  assert.ok(
    call.args.indexOf('--thinking') > fileIdx,
    '--thinking debe ir DESPUÉS de --file para terminar el array greedy'
  );
  assert.equal(call.args.at(-1), 'hola mundo "con comillas"');

  const written = await fs.readFile(tmpFile);
  assert.equal(written.toString(), imageBytes, 'el contenido del temporal debe coincidir');
});

await step('proyecto: --continue en el segundo prompt', async () => {
  A.calls[0].child.emit('exit', 0, null);
  assert.equal(await waitForFileRemoval(tmpFile), true, 'el temporal debe borrarse al terminar');

  const result = await pmA.runPrompt({ projectId: 'proj-1', cwd: PROJECT_CWD, message: 'segundo' });
  assert.equal(result.ok, true, `runPrompt falló: ${result.error}`);
  assert.equal(result.continued, true);

  const call = A.calls[1];
  assert.deepEqual(
    call.args.slice(0, 6),
    ['run', '--agent', 'gentle-ai-worker', '--thinking', '--print-logs', '--continue']
  );
  assert.equal(call.args.at(-1), 'segundo');
});

await step('__main__: usa --agent gentle-orchestrator y el cwd del workspace', async () => {
  A.calls[1].child.emit('exit', 0, null);
  const result = await pmA.runPrompt({ projectId: MAIN_TARGET, cwd: WORKSPACE, message: 'hola orquestador' });
  assert.equal(result.ok, true, `runPrompt falló: ${result.error}`);

  const call = A.calls[2];
  assert.deepEqual(call.args.slice(0, 3), ['run', '--agent', 'gentle-orchestrator']);
  assert.equal(call.cwd, WORKSPACE);
  assert.equal(call.args.at(-1), 'hola orquestador');
});

await step('agent explícito: sobreescribe el valor por defecto', async () => {
  A.calls[2].child.emit('exit', 0, null);
  const result = await pmA.runPrompt({
    projectId: MAIN_TARGET,
    cwd: WORKSPACE,
    message: 'otra',
    agent: 'mi-agente'
  });
  assert.equal(result.ok, true, `runPrompt falló: ${result.error}`);
  assert.equal(A.calls[3].args[2], 'mi-agente');
});

await step('busy-check: rechaza una segunda ejecución del mismo objetivo', async () => {
  A.calls[3].child.emit('exit', 0, null);
  const one = await pmA.runPrompt({ projectId: 'proj-9', cwd: PROJECT_CWD, message: 'uno' });
  assert.equal(one.ok, true, `runPrompt falló: ${one.error}`);
  const two = await pmA.runPrompt({ projectId: 'proj-9', cwd: PROJECT_CWD, message: 'dos' });
  assert.equal(two.ok, false);
  assert.match(two.error, /already active/);
  A.calls[4].child.emit('exit', 0, null);
});

await step('cola: el límite ya no rechaza; la 2ª ejecución espera cupo y arranca FIFO', async () => {
  const B = createRecordingSpawn();
  const pmB = new ProcessManager({ maxConcurrency: 1, spawnFn: B.spawnFn });

  const real1 = await pmB.runPrompt({ projectId: 'real-1', cwd: PROJECT_CWD, message: 'uno' });
  assert.equal(real1.ok, true, `runPrompt falló: ${real1.error}`);
  assert.equal(B.calls.length, 1);
  assert.equal(pmB.activeCount(), 1);

  const main = await pmB.runPrompt({ projectId: MAIN_TARGET, cwd: WORKSPACE, message: 'main' });
  assert.equal(main.ok, true, `runPrompt falló: ${main.error}`);
  assert.equal(pmB.activeCount(), 1, '__main__ no debe sumar al cupo');

  // Sin cupo: NO se rechaza; la ejecución queda en cola.
  const real2 = await pmB.runPrompt({ projectId: 'real-2', cwd: PROJECT_CWD, message: 'dos' });
  assert.equal(real2.ok, true, 'no se rechaza por cupo: queda en cola');
  assert.equal(real2.queued, true);
  assert.equal(B.calls.length, 2, 'real-2 todavía no lanzó su proceso');
  assert.equal(pmB.activeCount(), 2, 'ambos proyectos quedan visibles en la grilla');

  // Al terminar real-1, real-2 arranca SOLO (liberación de cupo + FIFO).
  B.calls[0].child.emit('exit', 0, null);
  assert.equal(B.calls.length, 3, 'real-2 arranca al liberarse el cupo');
  assert.equal(B.calls[2].args.at(-1), 'dos');

  // Limpieza: cerramos el turno del orquestador y el de real-2.
  B.calls[1].child.emit('exit', 0, null);
  B.calls[2].child.emit('exit', 0, null);
});

await step('adjuntos: rechaza más de 3 y archivos de más de ~8 MB', async () => {
  const C = createRecordingSpawn();
  const pmC = new ProcessManager({ maxConcurrency: 0, spawnFn: C.spawnFn });

  const tooMany = await pmC.runPrompt({
    projectId: 'p-count',
    cwd: PROJECT_CWD,
    message: 'm',
    attachments: [
      { name: 'a.png', dataBase64: 'AA==' },
      { name: 'b.png', dataBase64: 'AA==' },
      { name: 'c.png', dataBase64: 'AA==' },
      { name: 'd.png', dataBase64: 'AA==' }
    ]
  });
  assert.equal(tooMany.ok, false);
  assert.match(tooMany.error, /Too many/);

  const tooLarge = await pmC.runPrompt({
    projectId: 'p-size',
    cwd: PROJECT_CWD,
    message: 'm',
    attachments: [{ name: 'big.png', dataBase64: Buffer.alloc(9 * 1024 * 1024).toString('base64') }]
  });
  assert.equal(tooLarge.ok, false);
  assert.match(tooLarge.error, /too large/);
});

await step('mensaje largo: viaja por stdin y no por la línea de comandos', async () => {
  const D = createRecordingSpawn();
  const pmD = new ProcessManager({ maxConcurrency: 0, spawnFn: D.spawnFn });

  // Corto: sigue como argumento posicional (comportamiento actual). El
  // `stdinText` es `null` (no `undefined`): el bridge usa `null` como centinela
  // de "sin stdin" (`let stdinText = null` en processManager).
  await pmD.runPrompt({ projectId: 'p-short', cwd: PROJECT_CWD, message: 'corto' });
  assert.equal(D.calls[0].args.at(-1), 'corto');
  assert.equal(D.calls[0].stdinText, null);
  D.calls[0].child.emit('exit', 0, null);

  // Largo: viaja por stdin y NO aparece en los argumentos.
  const longMessage = 'x'.repeat(6500) + ' FIN';
  const result = await pmD.runPrompt({ projectId: 'p-long', cwd: PROJECT_CWD, message: longMessage });
  assert.equal(result.ok, true, `runPrompt falló: ${result.error}`);
  const call = D.calls[1];
  assert.equal(call.stdinText, longMessage, 'el mensaje completo debe viajar por stdin');
  assert.ok(!call.args.includes(longMessage), 'el mensaje no debe ir en la línea de comandos');
  assert.ok(call.args.includes('--thinking'), 'los flags siguen presentes');
  call.child.emit('exit', 0, null);

  // Solo en Windows: un mensaje corto de puras comillas infla el entrecomillado
  // y tampoco entra en la línea de comandos (lo cubre commandLineFits).
  if (process.platform === 'win32') {
    const quoted = '"'.repeat(5900);
    const r = await pmD.runPrompt({ projectId: 'p-quote', cwd: PROJECT_CWD, message: quoted });
    assert.equal(r.ok, true, `runPrompt falló: ${r.error}`);
    const c = D.calls[2];
    assert.equal(c.stdinText, quoted, 'las comillas infladas también van por stdin');
    c.child.emit('exit', 0, null);
  }
});

await step('spawnCommand: stdinText llega intacto al hijo (a través de cmd.exe)', async () => {
  const fixture = path.join(__dirname, 'echo-stdin.js');
  const payload = 'línea con acentos ñ\n'.repeat(1500);
  const output = await new Promise((resolve, reject) => {
    const child = spawnCommand({
      command: process.execPath,
      args: [fixture],
      cwd: process.cwd(),
      stdinText: payload
    });
    let stdout = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (data) => { stdout += data; });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) resolve(stdout);
      else reject(new Error(`echo-stdin exited with ${code}`));
    });
  });
  assert.equal(output, payload, 'stdin debe llegar byte a byte');
});

await step('quoting (spawnCommand): rutas con espacios y mensajes con comillas llegan intactos', async () => {
  const quoteDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vega-quote-'));
  try {
    const spacedPath = path.join(quoteDir, 'mi imagen.png');
    await fs.writeFile(spacedPath, 'x');
    const expected = [
      'run',
      '--agent',
      'gentle-ai-worker',
      '--thinking',
      '--print-logs',
      '--file',
      spacedPath,
      'hola "mundo" con espacios'
    ];
    const actual = await runFakeOpenCode(expected);
    assert.deepEqual(actual, expected);
  } finally {
    await fs.rm(quoteDir, { recursive: true, force: true });
  }
});

console.log(`\nresult: ${failed === 0 ? 'PASS' : 'FAIL'} (${passed} passed, ${failed} failed)`);
process.exit(failed === 0 ? 0 : 1);

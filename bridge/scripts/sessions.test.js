/**
 * sessions.test.js
 * ---------------------------------------------------------------------------
 * Verifica el módulo de sesiones del bridge contra las dos formas de salida que
 * publica opencode, SIN leer sesiones reales ni llamar al modelo.
 *
 * Reglas cubiertas:
 *  1. `exportSessionMessages` invoca `opencode session export <id>` (en opencode
 *     v2 el `export` de primer nivel ya no existe: fallaba con "opencode exited
 *     1" y la sesión no se podía cargar en Vega).
 *  2. La salida de opencode v2 (`{ type, text, files }` / `{ content }`) se
 *     normaliza a `{ role, text, ts, images? }`, con el texto de usuario y de
 *     asistente y las imágenes como data URL.
 *  3. La salida vieja (`{ info: { role }, parts }`) se sigue leyendo igual.
 *  4. Un fallo del CLI conserva el motivo que escribió en stderr.
 *
 * Uso: `node scripts/sessions.test.js`
 */
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FAKE_SCRIPT = path.join(__dirname, 'fake-sessions-opencode.mjs');
const IS_WINDOWS = process.platform === 'win32';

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
 * Crea un ejecutable temporal que corre el doble de prueba con `node`. En
 * Windows hace falta un `.cmd` porque `spawnCommand` ejecuta vía `cmd.exe`; en
 * POSIX, un script con shebang.
 */
async function createFakeBin(dir) {
  const file = path.join(dir, IS_WINDOWS ? 'fake-opencode.cmd' : 'fake-opencode.sh');
  const content = IS_WINDOWS
    ? `@echo off\r\n"${process.execPath}" "${FAKE_SCRIPT}" %*\r\n`
    : `#!/bin/sh\nexec "${process.execPath}" "${FAKE_SCRIPT}" "$@"\n`;
  await fs.writeFile(file, content);
  if (!IS_WINDOWS) {
    await fs.chmod(file, 0o755);
  }
  return file;
}

async function main() {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vega-sessions-'));
  const argsFile = path.join(tempDir, 'args.json');
  const bin = await createFakeBin(tempDir);

  // El binario se lee al importar el módulo, así que se define ANTES del import.
  process.env.OPENCODE_BIN = bin;
  process.env.FAKE_SESSION_ARGS_FILE = argsFile;
  process.env.FAKE_SESSION_MODE = 'v2';
  const { exportSessionMessages } = await import('../src/sessions.js');

  /** Argumentos que recibió el doble en la última llamada. */
  async function lastArgs() {
    return JSON.parse(await fs.readFile(argsFile, 'utf8'));
  }

  await step('exportSessionMessages usa `session export <id>` y lee la forma v2', async () => {
    const res = await exportSessionMessages(tempDir, 'ses_test');
    assert.equal(res.ok, true, res.error);
    assert.deepEqual(await lastArgs(), ['session', 'export', 'ses_test']);
    assert.deepEqual(res.messages, [
      {
        role: 'user',
        text: 'hola',
        ts: 1000,
        images: [{ src: 'data:image/png;base64,AAA', mime: 'image/png' }]
      },
      { role: 'assistant', text: 'respuesta uno\nrespuesta dos', ts: 2000 }
    ]);
  });

  await step('la forma vieja (v1) sigue leyéndose igual', async () => {
    process.env.FAKE_SESSION_MODE = 'v1';
    const res = await exportSessionMessages(tempDir, 'ses_test');
    process.env.FAKE_SESSION_MODE = 'v2';
    assert.equal(res.ok, true, res.error);
    assert.deepEqual(res.messages, [
      {
        role: 'user',
        text: 'hola v1',
        ts: 10,
        images: [{ src: 'data:image/png;base64,BBB', mime: 'image/png' }]
      },
      { role: 'assistant', text: 'respuesta v1', ts: 20 }
    ]);
  });

  await step('un fallo del CLI conserva el motivo de stderr', async () => {
    process.env.FAKE_SESSION_MODE = 'fail';
    const res = await exportSessionMessages(tempDir, 'ses_test');
    process.env.FAKE_SESSION_MODE = 'v2';
    assert.equal(res.ok, false);
    assert.match(res.error, /opencode exited 1/);
    assert.match(res.error, /session not found/);
  });

  await fs.rm(tempDir, { recursive: true, force: true });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

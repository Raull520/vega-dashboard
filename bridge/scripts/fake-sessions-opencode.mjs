/**
 * fake-sessions-opencode.mjs
 * ---------------------------------------------------------------------------
 * Doble de prueba del CLI de opencode para el módulo de sesiones (sessions.js).
 *
 * No habla con el modelo ni lee sesiones reales: imprime un JSON fijo con la
 * forma de `opencode session export` y registra los argumentos recibidos en el
 * archivo indicado por `FAKE_SESSION_ARGS_FILE`, así el test comprueba QUÉ
 * comando construyó el bridge.
 *
 * Modos (`FAKE_SESSION_MODE`):
 *  - `v2` (default): forma de opencode v2 (`{ type, text, files }` / `{ content }`).
 *  - `v1`: forma vieja (`{ info: { role }, parts: [...] }`).
 *  - `fail`: sale con código 1 y escribe un error en stderr.
 *
 * Uso: lo invoca `scripts/sessions.test.js` a través de un wrapper temporal.
 */
import { writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const argsFile = process.env.FAKE_SESSION_ARGS_FILE;
if (argsFile) {
  writeFileSync(argsFile, JSON.stringify(args));
}

const mode = process.env.FAKE_SESSION_MODE || 'v2';
if (mode === 'fail') {
  process.stderr.write('Fake failure: session not found\n');
  process.exit(1);
}

const V2_EXPORT = {
  info: { id: 'ses_test', directory: 'C:/proyectos/demo' },
  messages: [
    {
      id: 'msg_user',
      type: 'user',
      time: { created: 1000 },
      text: 'hola',
      files: [{ data: 'AAA', mime: 'image/png', source: 'clipboard', name: 'x.png', mention: null }],
      agents: []
    },
    {
      id: 'msg_assistant',
      type: 'assistant',
      time: { created: 2000, completed: 2500 },
      agent: 'vega-gizmo',
      content: [
        { type: 'reasoning', text: 'pensando' },
        { type: 'tool', text: 'salida de herramienta' },
        { type: 'text', text: 'respuesta uno' },
        { type: 'text', text: 'respuesta dos' }
      ]
    },
    {
      id: 'msg_only_thought',
      type: 'assistant',
      time: { created: 3000 },
      content: [{ type: 'reasoning', text: 'solo pensamiento' }]
    }
  ]
};

const V1_EXPORT = {
  info: { id: 'ses_test', directory: 'C:/proyectos/demo' },
  messages: [
    {
      info: { role: 'user', time: { created: 10 } },
      parts: [
        { type: 'text', text: 'hola v1' },
        { type: 'file', url: 'data:image/png;base64,BBB', mime: 'image/png' }
      ]
    },
    {
      info: { role: 'assistant', time: { created: 20 } },
      parts: [{ type: 'text', text: 'respuesta v1' }]
    }
  ]
};

process.stdout.write(JSON.stringify(mode === 'v1' ? V1_EXPORT : V2_EXPORT));

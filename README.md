# Vega Dashboard

Centro de operaciones local para **escanear carpetas de proyectos**, previsualizar
sus servidores de desarrollo y enviar instrucciones a **OpenCode** desde una
interfaz clara con consolas estilo terminal. Las respuestas de OpenCode aparecen
en vivo en la consola de cada tarjeta.

El proyecto tiene dos aplicaciones hermanas:

- `bridge/` — Node.js + Express + `ws` (WebSockets). Escanea directorios, lanza
  y administra procesos hijos, y transmite su salida.
- `frontend/` — Vue 3 + Vite + Tailwind CSS v4. La interfaz del dashboard.

## Requisitos

- Node.js 22+ (desarrollado en v22.14.0)
- npm 10+
- Windows, macOS o Linux

## Instalación

Desde la raíz del repositorio:

```bash
npm run install:all
```

Esto ejecuta `npm install` dentro de `bridge/` y `frontend/`.

## Ejecución

Abrí dos terminales.

**Terminal 1 — bridge (HTTP + WebSocket):**

```bash
npm run dev:bridge
```

El bridge escucha en `http://localhost:8787` y expone el WebSocket en
`ws://localhost:8787/ws`. Se puede cambiar el puerto con la variable `PORT`.

**Terminal 2 — frontend (servidor de desarrollo de Vite):**

```bash
npm run dev:frontend
```

Luego abrí la URL que imprime (por defecto `http://localhost:5173`).

**Build de producción del frontend:**

```bash
npm run build:frontend
```

La salida queda en `frontend/dist/`.

## Puertos

| Servicio | Puerto por defecto | Variable para cambiarlo |
| -------- | ------------------ | ----------------------- |
| Bridge   | `8787`             | `PORT`                  |
| Frontend | `5173`             | `VITE_PORT`             |

## Uso

1. Escribí una ruta base absoluta (por ejemplo `C:\Proyectos`) en el campo
   **Ruta base**.
2. Hacé clic en **Escanear / Cargar**. Cada subcarpeta que contenga un marcador
   de proyecto aparece como una tarjeta.
3. Hacé clic en **Activar** en una tarjeta. Esto reserva un lugar de
   concurrencia (no lanza ningún proceso todavía).
4. Escribí una instrucción en el campo inferior de la tarjeta y presioná
   **Enviar**. El bridge ejecuta `opencode run` y la salida se muestra en la
   consola de la tarjeta.
5. Usá la **Consola principal** (anclada al pie de la ventana, plegable) para
   chatear con el **Orquestador (gentle-ai)** o para enviar una instrucción a un
   proyecto. Escribí o pegá el texto, adjuntá imágenes si querés (botón
   **Adjuntar** o pegado desde el portapapeles) y elegí el objetivo con el
   selector o con **Tab**. **Enter** envía; **Shift+Enter** agrega un salto de
   línea.
6. Ajustá **Concurrencia** para limitar cuántas cámaras pueden estar activas a
   la vez (`Sin límite` = sin tope). Las activaciones por encima del tope se
   rechazan con un error.

### Detección de proyectos

Una subcarpeta se trata como proyecto cuando contiene alguno de estos archivos:

`package.json`, `.git`, `Cargo.toml`, `pyproject.toml`, `go.mod`,
`requirements.txt`, `composer.json`, `Gemfile`, o un archivo `.sln`.

Cada proyecto informa su `kind` (por ejemplo `node`, `rust`, `python`, `go`,
`php`, `ruby`, `dotnet` o `git`), `hasPackageJson` y `hasGit`.

## Diseño visual

La interfaz usa un **tema claro** con una paleta propia definida como tokens de
Tailwind v4 en `frontend/src/style.css`: `night` (`#021024`), `navy` (`#052659`),
`mid` (`#2B4B85`), `steel` (`#5483B3`), `sky` (`#7DA0CA`), `ice` (`#C1E8FF`) y
`mist` (`#EAF6FF`). El fondo de la app es `ice` con un degradado suave hacia
blanco; las tarjetas, paneles y el header son **blancos** con texto `night`.
Los iconos son de **Font Awesome Free** (`fa-solid`). El rojo se reserva como
excepción semántica para el estado **Error**. La única zona que permanece oscura
son las **consolas** (`night` con texto `ice`), para leer mejor los logs
monoespaciados. El layout es de altura completa: header compacto arriba, grilla
con scroll interno y consola principal plegable anclada al pie.

## Arquitectura

```
┌────────────────────────────┐
│  Frontend (Vue 3 + Vite)   │
│  http://localhost:5173     │
│                            │
│  CameraCard.vue            │
│        │ send('agent:prompt', { projectId, cwd, message })
│        ▼                   │
│  useBridge.js ── WebSocket ─┼─────────────┐
└────────────────────────────┘             │
                                           ▼
                              ┌────────────────────────────┐
                              │  Bridge (Node + Express)   │
                              │  http://localhost:8787     │
                              │                            │
                              │  wsHub.js  → processManager│
                              │                 │          │
                              │                 ▼          │
                              │  spawnCommand → opencode run│
                              └────────────────────────────┘
                                           │  stdout / stderr
                                           ▼
                              logs → 'log' events → tarjeta
```

En resumen: el navegador envía un prompt por WebSocket; el bridge lo enruta al
`processManager`, que lanza `opencode run` (modo **no interactivo**, nunca la
TUI) en la carpeta del proyecto; la salida vuelve línea por línea y se muestra
en la consola de la tarjeta.

## Contrato

### REST

| Método | Ruta          | Cuerpo                     | Respuesta                                                                       |
| ------ | ------------- | -------------------------- | ------------------------------------------------------------------------------- |
| GET    | `/api/health` | —                          | `{ "ok": true }`                                                                |
| POST   | `/api/scan`   | `{ "basePath": "<dir>" }`  | `{ "basePath", "projects": [{ id, name, path, kind, hasPackageJson, hasGit }] }` |

Una ruta inválida o inexistente devuelve HTTP `400` con `{ "error": "<mensaje>" }`.

### WebSocket (`/ws`)

Todos los frames son JSON `{ type, payload }`.

**Bridge → Frontend**

| type                | payload                              | Cuándo                                        |
| ------------------- | ------------------------------------ | --------------------------------------------- |
| `scan:result`       | `{ basePath, projects: [...] }`      | Al terminar un escaneo                        |
| `project:state`     | `{ projectId, status }`              | Al cambiar el estado de una cámara            |
| `log`               | `{ projectId, stream, line, ts }`    | Por cada línea de salida del proceso          |
| `process:exit`      | `{ projectId, code, signal }`        | Al terminar una ejecución                     |
| `concurrency:state` | `{ max }`                            | Al conectar y al cambiar la concurrencia      |
| `error`             | `{ message }`                        | Ante un mensaje o una acción inválida         |

Estados posibles: `idle`, `active`, `gentle-running`, `error`, `stopped`.
Streams posibles: `stdout`, `stderr`, `gentle`.

**Frontend → Bridge**

| type              | payload                            | Qué hace                                  |
| ----------------- | ---------------------------------- | ----------------------------------------- |
| `process:start`   | `{ projectId, cwd, previewUrl? }`  | Activa una cámara (reserva un lugar)      |
| `process:stop`    | `{ projectId }`                    | Desactiva y mata cualquier ejecución      |
| `agent:prompt`    | `{ projectId, cwd, message, agent?, attachments? }` | Lanza `opencode run` (objetivo + adjuntos) |
| `set:concurrency` | `{ max }`                          | Cambia el límite de concurrencia (0 = ∞)  |
| `scan:request`    | `{ basePath }`                     | Pide un escaneo por WebSocket             |

`attachments` es una lista de `{ name, mime, dataBase64 }` (máximo 3, ~8 MB
cada uno). `projectId` puede ser un proyecto real o el objetivo virtual
`__main__` (la Consola principal).

### Notas de comportamiento

- OpenCode se ejecuta siempre en modo no interactivo: `opencode run --agent
  <agente> --thinking --print-logs` (y `--continue` a partir del segundo prompt
  del mismo objetivo). Los adjuntos se pasan con `--file <ruta temporal>`.
- Agentes por defecto: `gentle-orchestrator` para el objetivo `__main__`
  (Orquestador gentle-ai) y `gentle-ai-worker` para los proyectos. Se pueden
  sobreescribir con `VEGA_MAIN_AGENT` y `VEGA_PROJECT_AGENT`.
- La salida se emite línea por línea. Toda línea que mencione `gentle-ai` se
  emite con `stream: "gentle"` y pone el proyecto en `gentle-running`.
- El límite de concurrencia por defecto es `2` (`0` = sin límite).
- CORS está habilitado en el bridge; el frontend deduce el host del bridge a
  partir de `window.location.hostname`.

## Estructura del proyecto

```
vega-dashboard/
├─ bridge/
│  ├─ server.js              # Punto de entrada: Express + HTTP + WebSocket
│  ├─ src/
│  │  ├─ scanner.js          # Detección de directorios y proyectos
│  │  ├─ processManager.js   # Ciclo de vida de procesos + concurrencia
│  │  ├─ wsHub.js            # Hub WebSocket + enrutamiento de mensajes
│  │  └─ spawnCommand.js     # Spawn seguro multiplataforma (comillas en Windows)
│  └─ scripts/
│     └─ check-quoting.js    # Verificación del entrecomillado de Windows
├─ frontend/
│  ├─ vite.config.js
│  ├─ index.html
│  └─ src/
│     ├─ App.vue
│     ├─ main.js
│     ├─ style.css
│     ├─ composables/useBridge.js
│     └─ components/         # ControlBar, MainConsole, ProjectGrid, CameraCard, ConsoleDrawer, CommandInput, StatusBadge
├─ package.json
├─ AGENTS.md
└─ README.md
```

## Licencia

Privado / interno.

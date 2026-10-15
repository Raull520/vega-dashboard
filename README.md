# Vega Dashboard

Centro de operaciones local para **escanear carpetas de proyectos**, cargar los
que elijas como módulos y **ver la conversación en vivo** de cada uno mientras
les enviás instrucciones a **OpenCode** desde una interfaz clara. Las respuestas
de OpenCode aparecen en vivo, en formato chat, en la consola de cada módulo.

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

`npm run install:all` ejecuta `npm install` dentro de `bridge/` y `frontend/`.

El **bridge auto-sincroniza el agente Gizmo** en cada arranque: copia
`agents/gizmo.md` (la única fuente) al directorio global de agentes de opencode
con un nombre namespaced, `~/.config/opencode/agent/vega-gizmo.md`. Así no hay
paso manual de instalación y tu `gizmo.md` global nunca se toca. Hace falta el
directorio global porque los workers de Gizmo corren con el `cwd` del módulo, y
opencode solo descubre agentes del directorio global (un `.opencode/` dentro de
vega-dashboard no se vería). `npm run setup:gizmo` queda disponible para
**forzar** una sincronización sin levantar el bridge.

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

1. Abrí el panel **Módulos** desde el menú radial de Gizmo. La ruta base es
   siempre `C:\projects` (no hay campo para cambiarla desde la UI).
2. Se abre el **selector de módulos** con los proyectos detectados. Buscá por
   nombre, marcá los que quieras cargar y hacé clic en **Cargar N módulos**.
3. Cada módulo cargado aparece como un **proyecto** en la **grilla central**, con
   su nombre, su **consumo de tokens/costo** (solo números), su
   **conversación en vivo** (formato chat, igual que el chat de Gizmo) y su barra
   de comando **con adjuntos**. Cada tarjeta tiene un botón
   para **abrir el proyecto en una pestaña** (`http://localhost/<carpeta>/`), su
   botón **Trabajar solo este módulo** (a pantalla completa mientras el resto
   sigue en segundo plano; **Volver a la grilla** para restaurar), un botón para
   **abortar** el turno en curso y el de **limpiar**.
4. Para hablarle a un módulo, escribí en la **barra de comando** de su tarjeta
   (podés adjuntar imágenes) y presioná **Enviar**: le habla a la **sesión de
   Gizmo de ESE módulo** y ves la respuesta como chat. No hace falta activar
   nada: la activación es automática.
5. Usá la **Consola** (dentro del panel flotante que abre el botón de Gizmo;
   ya no está anclada al pie) para chatear con **Principal (orquestador +
   Gizmo)** —el **default**—, con el **Orquestador (gentle-ai)** o para enviar una
   instrucción a un **módulo cargado**. El panel muestra la
   **conversación/estado del objetivo seleccionado**. **Principal** es un chat
   con el agente `gentle-orchestrator` y el **contexto de Gizmo inyectado**
   (consultar tareas pendientes, listar módulos, preguntar sobre cuál trabajar,
   etc.): cada mensaje continúa la misma conversación. Escribí o pegá el texto,
   adjuntá imágenes si querés (botón **Adjuntar** o pegado desde el
   portapapeles) y elegí el objetivo con el selector o con **Tab**. **Enter**
   envía; **Shift+Enter** agrega un salto de línea.
6. Usá el **botón flotante de Gizmo** para abrir/cerrar su panel de chat
   (cerrarlo **no reinicia la sesión**). Sobre el botón se ve la **insignia** con
   el total de tareas pendientes y se puede **arrastrar** con mouse o dedo
   (recuerda su posición). Al abrir el panel, arriba aparecen **las opciones por
   defecto en base a las tareas**: los módulos con tareas pendientes como **chips
   seleccionables**. Elegí uno o varios y presioná **Trabajar (N)**; el bridge
   matchea esos nombres con las carpetas reales de tu ruta base y lanza **un
   worker por módulo, en paralelo y en segundo plano**, con **un proyecto por
   módulo** en la grilla. Gizmo además **resume las tareas** en la conversación.
   Cuando un worker necesita una decisión, la pregunta aparece en el panel
   **Gestor de tareas** (su propio botón en el menú radial) y se responde ahí.
7. El satélite **Servicios** (menú radial) abre un panel para **consultar y
   probar** las APIs OpenAPI/Swagger internas. Lista las rutas de
   Swagger cargadas, muestra los endpoints agrupados por tag con un buscador,
   arma un **formulario adaptativo desde el spec** (parámetros, cabeceras y
   cuerpo) y los **prueba de verdad**: los métodos que modifican piden
   confirmación y el **bridge hace de proxy** para evitar el CORS del navegador
   contra los hosts de la LAN.
8. El satélite **Portapapeles** (menú radial) es un **bloc de notas** con varias
   notas: escribís o pegás (si pegás en cualquier parte del panel, se crea una
   nota al instante), y cada nota se puede **copiar** de vuelta o **borrar**. Las
   notas se guardan solas en el navegador, así que siguen ahí al cerrar el panel,
   recargar la página o cerrar la app.

### Detección de proyectos

Una subcarpeta se trata como proyecto cuando contiene alguno de estos archivos:

`package.json`, `.git`, `Cargo.toml`, `pyproject.toml`, `go.mod`,
`requirements.txt`, `composer.json`, `Gemfile`, o un archivo `.sln`.

Cada proyecto informa su `kind` (por ejemplo `node`, `rust`, `python`, `go`,
`php`, `ruby`, `dotnet` o `git`), `hasPackageJson` y `hasGit`.

## Diseño visual

La interfaz usa **Tailwind CSS v4** con tokens de tema en
`frontend/src/style.css`. El tema combina una **paleta** (`blue` o `teal`) y un
**modo** (`light` u `oscuro`), se aplica como `data-theme` en `<html>` y se
cambia en vivo desde el panel **Configuración visual**. Los tokens base de
`blue` son `night` (`#021024`), `navy` (`#052659`), `mid` (`#2B4B85`), `steel`
(`#5483B3`), `sky` (`#7DA0CA`), `ice` (`#C1E8FF`) y `mist` (`#EAF6FF`); la paleta
`teal` redefine el mismo juego. Los iconos son de **Font Awesome Free**
(`fa-solid`). El rojo se reserva como excepción semántica para el estado
**Error**. La única zona que permanece siempre oscura son las **consolas**
(`ConsoleDrawer.vue`), para leer mejor los logs monoespaciados.

El layout es de altura completa: la **grilla de proyectos** ocupa todo el centro
(una tarjeta por módulo cargado, cada una con su conversación/consola y su barra
de comando) y un **menú radial flotante** con el avatar de Gizmo abre, de a un
panel por vez, los módulos, el chat principal, el consumo, los servicios, el
Portapapeles (bloc de notas que se guarda solo), el gestor de tareas, los
subagentes y la configuración visual. La grilla
muestra siempre **2 módulos por fila** (2 columnas) sin
importar el tamaño de la pantalla, y los extra bajan con scroll. Cada tarjeta se
puede poner en **modo foco** para
trabajar solo en ese módulo a pantalla completa, mientras los demás siguen en
segundo plano.

## Arquitectura

```
┌────────────────────────────┐
│  Frontend (Vue 3 + Vite)   │
│  http://localhost:5173     │
│                            │
│  ProjectCard.vue           │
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
                                              logs → 'log' events → módulo
```

En resumen: el navegador envía un prompt por WebSocket; el bridge lo enruta al
`processManager`, que lanza `opencode run` (modo **no interactivo**, nunca la
TUI) en la carpeta del proyecto; la salida vuelve línea por línea y se muestra
en la **consola del proyecto** de ese módulo.

## Contrato

### REST

| Método | Ruta          | Cuerpo                     | Respuesta                                                                       |
| ------ | ------------- | -------------------------- | ------------------------------------------------------------------------------- |
| GET    | `/api/health` | —                          | `{ "ok": true }`                                                                |
| POST   | `/api/scan`   | `{ "basePath": "<dir>" }`  | `{ "basePath", "projects": [{ id, name, path, kind, hasPackageJson, hasGit }] }` |
| GET    | `/api/gizmo/tasks` | —                     | `{ "ok", "generatedAt", "total", "failedTesting", "environments": [{ "name", "ok", "count", "failedTesting", "modules": [{ "name", "count", "failedTesting", "nextDate", "tasks": [{ "id", "status", "description", "email", "issueType", "date", "createdAt" }] }] }] }` |
| GET    | `/api/gizmo/tokens` | —                    | `{ "ok": true, "environments": [{ "name", "configured" }] }` (nunca el valor) |
| POST   | `/api/gizmo/tokens` | `{ "environment", "token" }` | `{ "ok": true, "environment" }` o `{ "ok": false, "error" }`    |

Una ruta inválida o inexistente devuelve HTTP `400` con `{ "error": "<mensaje>" }`.

Las tareas de Gizmo (`GET /api/gizmo/tasks`) consultan Acme en el entorno
`APP` (la instancia de desarrollo, DEMO, se retiró: ya no recibe tareas). Las URLs
y los tokens se resuelven en el **bridge**, nunca en el navegador. La resolución
del token, de mayor a menor prioridad, es:

1. variable de entorno `GIZMO_APP_TOKEN` (override de ops);
2. store local `bridge/data/gizmo-tokens.json` (**no versionado**: ahí vive el
   token vivo que se reemplaza desde la UI).

Si no hay token en ninguna de las dos capas, el entorno se reporta como
`Configuración incompleta`. **No hay token por defecto commiteado**: el repo no
lleva ningún token.

Los **valores** de los tokens y las **URLs de tareas** nunca llegan al
navegador: el bridge consulta las APIs y envía solo el resumen agregado. Los
correos de quien creó cada tarea sí se muestran, porque forman parte de ese
resumen. El token vivo queda en el store local gitignored.

Si el entorno devuelve **401/403** (token vencido), el panel **Módulos** ofrece
**Reemplazar token**: un modal donde se pega el token nuevo. El bridge lo
**valida** contra la API y, si responde OK, lo persiste en el store y lo inyecta
en los procesos hijos, sin reiniciar el bridge.

### WebSocket (`/ws`)

Todos los frames son JSON `{ type, payload }`.

**Bridge → Frontend**

| type                | payload                              | Cuándo                                        |
| ------------------- | ------------------------------------ | --------------------------------------------- |
| `scan:result`       | `{ basePath, projects: [...] }`      | Al terminar un escaneo                        |
| `project:state`     | `{ projectId, status }`              | Al cambiar el estado de un módulo             |
| `log`               | `{ projectId, stream, line, ts }`    | Por cada línea de salida del proceso          |
| `process:exit`      | `{ projectId, code, signal }`        | Al terminar una ejecución                     |
| `concurrency:state` | `{ max }`                            | Al conectar y al cambiar la concurrencia      |
| `gizmo:module`      | `{ projectId, state, sessionId?, question?, summary?, error? }` | Cada cambio de estado de un worker de Gizmo |
| `error`             | `{ message }`                        | Ante un mensaje o una acción inválida         |

Estados posibles: `idle`, `active`, `gentle-running`, `error`, `stopped`.
Streams posibles: `stdout`, `stderr`, `gentle`, `gizmo`. Estados de Gizmo:
`queued`, `working`, `awaiting`, `done`, `error`.

**Frontend → Bridge**

| type              | payload                            | Qué hace                                  |
| ----------------- | ---------------------------------- | ----------------------------------------- |
| `process:stop`    | `{ projectId }`                    | Desactiva y mata cualquier ejecución      |
| `agent:prompt`    | `{ projectId, cwd, message, agent?, attachments? }` | Lanza `opencode run` (objetivo + adjuntos) |
| `set:concurrency` | `{ max }`                          | Cambia el límite de concurrencia (0 = ∞)  |
| `gizmo:work`      | `{ targets: [{ projectId, cwd, name }] }` | Pone a trabajar a Gizmo en varios módulos (legado) |
| `gizmo:chat`      | `{ targetId, cwd, name, message, start? }` | Envía un mensaje de chat a Gizmo (continúa la sesión) |
| `gizmo:answer`    | `{ projectId, answer }`            | Responde una pregunta y continúa la sesión |
| `gizmo:stop`      | `{ projectId }`                    | Detiene el worker de Gizmo de un módulo   |

`attachments` es una lista de `{ name, mime, dataBase64 }` (máximo 3, ~8 MB
cada uno). `projectId` puede ser un proyecto real o un objetivo virtual:
`__main__` (la Consola principal / orquestador) o `__gizmo__` (el chat principal,
orquestador + contexto de Gizmo).

### Notas de comportamiento

- OpenCode se ejecuta siempre en modo no interactivo: `opencode run --agent
  <agente> --thinking --print-logs` (y `--continue` a partir del segundo prompt
  del mismo objetivo). Los adjuntos se pasan con `--file <ruta temporal>`.
- Agentes por defecto: `gentle-orchestrator` para el objetivo `__main__`
  (Orquestador gentle-ai) y `gentle-ai-worker` para los proyectos. Se pueden
  sobreescribir con `VEGA_MAIN_AGENT` y `VEGA_PROJECT_AGENT`.
- El chat **Principal** (`__gizmo__`) no pasa por `processManager`: lo atiende
  `gizmoManager.chat`, que corre el agente `gentle-orchestrator` (con el contexto
  de Gizmo inyectado en el primer turno de cada sesión) y continúa la misma
  sesión con `--session <id>`. Los proyectos de módulo siguen usando el agente
  `vega-gizmo`. Sus respuestas llegan con `projectId: '__gizmo__'` y stream `gizmo`.
- La salida se emite línea por línea. Toda línea que mencione `gentle-ai` se
  emite con `stream: "gentle"` y pone el proyecto en `gentle-running`.
- El flujo **Trabajar tareas** (elegido desde el chat de Gizmo) lanza el agente
  `vega-gizmo` con `opencode run --agent vega-gizmo --format json` y **un proceso por
  turno**. Como no hay interfaz interactiva, Gizmo cierra cada turno con los
  marcadores `[[VEGA_QUESTION]]` / `[[/VEGA_QUESTION]]` (pide una decisión),
  `[[VEGA_DONE]]` / `[[/VEGA_DONE]]` (terminó) o `[[VEGA_WORK]]` /
  `[[/VEGA_WORK]]` (arrancá workers para esos módulos, solo en el chat); el
  bridge retoma la **misma sesión** con `--session <id>` al responder.
- La consola de Gizmo usa `stream: "system"` para el ciclo de vida de los workers
  y `stream: "debug"` para los logs internos de opencode (ocultos por defecto).
  El eco local del mensaje del usuario usa `stream: "user"` (solo frontend).
- Los workers de Gizmo se resuelven contra las **carpetas reales** bajo la ruta
  base (match normalizado); si un nombre no coincide, se avisa sin inventar ruta.
- El límite de concurrencia por defecto es **1**; se cambia en el panel
  **Módulos** o al arrancar el bridge con la variable `MAX_CONCURRENCY`
  (`0` = sin límite).
- `spawnCommand.js` cierra el **stdin** del proceso hijo (`child.stdin.end()`).
  `opencode run` no lee stdin; dejarlo abierto (pipe) lo colgaba esperando
  entrada para siempre (`working` eterno → "Gizmo is busy").
- CORS está habilitado en el bridge; el frontend deduce el host del bridge a
  partir de `window.location.hostname`. El bridge escucha SOLO en loopback
  (`127.0.0.1` por defecto, ajustable con `HOST`) y acepta CORS/WebSocket
  únicamente desde orígenes locales (`localhost`, `127.0.0.1`, `::1`); abrirlo
  desde una IP de la LAN ya no funciona (por diseño).
- La telemetría de gentle-ai envía solo metadatos y se puede desactivar con
  `DO_NOT_TRACK=1` (o `GENTLE_AI_TELEMETRY=0`).

## Estructura del proyecto

```
vega-dashboard/
├─ bridge/
│  ├─ server.js              # Punto de entrada: Express + HTTP + WebSocket
│  ├─ src/
│  │  ├─ scanner.js          # Detección de directorios y proyectos
│  │  ├─ processManager.js   # Ciclo de vida de procesos + concurrencia
│  │  ├─ wsHub.js            # Hub WebSocket + enrutamiento de mensajes
│  │  ├─ spawnCommand.js     # Spawn seguro multiplataforma (comillas en Windows)
│  │  ├─ gizmo.js            # Consulta tareas pendientes de Gizmo (entorno APP)
│  │  ├─ gizmoAgent.js       # Sincroniza agents/gizmo.md como vega-gizmo.md global
│  │  └─ gizmoManager.js     # Turnos de trabajo del agente Gizmo por módulo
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
│     └─ components/         # ProjectGrid, ProjectCard, ModulePicker, MainConsole, ConsoleDrawer, CommandInput, CommandPalette, ChatConversation, ThoughtBlock, ModelPicker, ModulesPanel, UntaskedModulesPicker, TaskManagerPanel, SubagentsPanel, ConsumptionPanel, ServicesPanel, VisualSettingsPanel, RadialMenu
├─ package.json
├─ AGENTS.md
└─ README.md
```

## Licencia

Privado / interno.

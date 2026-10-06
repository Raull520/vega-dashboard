# AGENTS.md — Guía del proyecto Vega Dashboard

Este archivo explica, de forma concreta y para principiantes, cómo está armado
el proyecto, cómo se ejecuta y cuáles son las convenciones para contribuir.

## 1. Propósito

**Vega Dashboard** es una aplicación web local de monitoreo y orquestación.
Escanea una carpeta con proyectos, los muestra como tarjetas y permite enviar
instrucciones a **OpenCode** desde el navegador, viendo la respuesta en vivo en
la consola de cada tarjeta.

- Corre **en tu máquina** (localhost). No es un servicio en la nube.
- Usa dos aplicaciones hermanas: un **bridge** (Node/Express/WebSocket) y un
  **frontend** (Vue 3 + Vite + Tailwind v4).

## 2. Mapa de carpetas y archivos

Los nombres de carpetas y archivos están en **inglés**. Cada línea resume qué
hace ese elemento.

```
vega-dashboard/
├─ bridge/                      # Aplicación del bridge (backend local)
│  ├─ server.js                 # Punto de entrada: Express + HTTP + WebSocket
│  ├─ src/
│  │  ├─ scanner.js             # Detecta proyectos dentro de una carpeta base
│  │  ├─ processManager.js      # Administra cámaras activadas y `opencode run`
│  │  ├─ wsHub.js               # Servidor WebSocket y enrutamiento de mensajes
│  │  └─ spawnCommand.js        # Lanza procesos hijos de forma segura (Windows/POSIX)
│  └─ scripts/
│     ├─ check-quoting.js       # Verifica el entrecomillado de Windows
│     ├─ fake-opencode.js       # Doble de prueba (imprime sus argumentos)
│     └─ fake-opencode.test.js  # Test de `agent:prompt` (adjuntos + agente)
├─ frontend/                    # Aplicación de interfaz (Vue)
│  ├─ index.html                # HTML raíz donde se monta Vue
│  ├─ vite.config.js            # Configuración de Vite (Vue + Tailwind)
│  └─ src/
│     ├─ main.js                # Crea y monta la app Vue
│     ├─ style.css              # Estilos globales (Tailwind + detalles propios)
│     ├─ App.vue                # Componente raíz; conecta bridge y componentes
│     ├─ composables/
│     │  └─ useBridge.js        # Conexión WebSocket + estado del dashboard
│     └─ components/            # Piezas visuales reutilizables
│        ├─ ControlBar.vue      # Header: marca, conexión, ruta base, concurrencia y filtro
│        ├─ MainConsole.vue     # Consola principal plegable, anclada al pie + objetivo
│        ├─ ProjectGrid.vue     # Grilla de tarjetas + filtro
│        ├─ CameraCard.vue      # Una tarjeta de proyecto (vista previa + consola)
│        ├─ ConsoleDrawer.vue   # Panel de logs plegable
│        ├─ CommandInput.vue    # Campo para escribir una instrucción
│        └─ StatusBadge.vue     # Etiqueta de estado del proyecto
├─ package.json                 # Scripts raíz (install, dev, build, check)
├─ README.md                    # Guía rápida de instalación y uso
└─ AGENTS.md                    # Este archivo
```

## 3. Convenciones de idioma (IMPORTANTE)

- **Identificadores en inglés**: nombres de carpetas, archivos, variables,
  funciones, componentes, claves de JSON y los `type` de WebSocket. Nunca se
  traducen.
- **Interfaz de usuario en español**: todo texto visible para el usuario
  (etiquetas, botones, placeholders, mensajes). Español neutro y profesional.
- **Comentarios de código en español**: cada archivo empieza con un comentario
  de cabecera que explica su responsabilidad. Los bloques se comentan
  explicando **qué** hacen y **por qué**, en lenguaje sencillo.
- **Documentación en español**: `README.md` y `AGENTS.md`.
- Los **valores de ejemplo** (por ejemplo URLs como `http://localhost:5173`)
  se mantienen tal cual, no se traducen.

### Paleta de color y estilo visual (T21–T25)

El frontend usa **Tailwind CSS v4** con una paleta propia definida como
*tokens* dentro de `@theme` en `frontend/src/style.css`. Cada token genera
utilidades de Tailwind (por ejemplo `bg-ice`, `text-night`, `border-sky`).

El tema es **CLARO**: el fondo de la app es `ice`, las superficies (tarjetas,
paneles, header) son **blancas**, y el texto principal es `night` (oscuro).

| Token   | Valor     | Uso principal                                        |
| ------- | --------- | ---------------------------------------------------- |
| `night` | `#021024` | Texto principal (oscuro) y consolas oscuras          |
| `navy`  | `#052659` | Botones primarios y acentos fuertes (texto blanco)   |
| `mid`   | `#2B4B85` | Texto secundario, acentos y hover                    |
| `steel` | `#5483B3` | Acento principal: iconos, foco y bordes              |
| `sky`   | `#7DA0CA` | Bordes, divisores y etiquetas atenuadas              |
| `ice`   | `#C1E8FF` | FONDO de la app y superficies secundarias/inset      |
| `mist`  | `#EAF6FF` | Tinte casi blanco de `ice` para superficies suaves   |

- **Fondo vs superficie**: el fondo general es `ice` (con un degradado suave
  hacia blanco y `mist`); las superficies como tarjetas, paneles y el header
  son **blancas**. Los inset (barras, chips, filas hover, toolbars) usan
  `ice/60` o `mist`.
- **Excepción de consola (única zona oscura)**: los paneles de terminal
  (`ConsoleDrawer.vue` y la conversación del orquestador en `MainConsole.vue`)
  se mantienen **oscuros** (`night` de fondo, texto `ice`) a propósito, para
  leer mejor los logs monoespaciados. Deben quedar claramente delimitados.
- **Excepción semántica de color**: la paleta no incluye rojo. El rojo
  (`red-100`/`red-300`/`red-700`) se usa **solo** para el estado/acción de
  peligro (`error`, desactivar, avisos de fallo). Todo lo demás usa la paleta.
- **Iconos**: se usan con **Font Awesome Free** (`@fortawesome/fontawesome-free`,
  importado una vez en `frontend/src/main.js`). La convención es
  `<i class="fa-solid fa-...">`. No se usan emojis como iconos.
- **Atajos visuales**: `vega-pulse` (animación de estado en ejecución),
  `.console-font` (tipografía monoespaciada), scrollbars finas y anillo de foco
  `steel` en `:focus-visible` se definen en `frontend/src/style.css`.

## 4. Cómo inicializar y ejecutar

Requisitos: **Node.js 22+** (desarrollado en v22.14.0) y **npm 10+**.

```bash
# 1) Instalar dependencias de bridge y frontend
npm run install:all

# 2) Terminal 1 — levantar el bridge (HTTP + WebSocket)
npm run dev:bridge        # http://localhost:8787  (WebSocket: ws://localhost:8787/ws)

# 3) Terminal 2 — levantar el frontend
npm run dev:frontend      # http://localhost:5173

# 4) Build de producción del frontend
npm run build:frontend    # salida en frontend/dist/
```

Puertos:

| Servicio  | Puerto por defecto | Cómo cambiarlo                  |
| --------- | ------------------ | ------------------------------- |
| Bridge    | `8787`             | variable de entorno `PORT`      |
| Frontend  | `5173`             | variable de entorno `VITE_PORT` |

El frontend deduce el host del bridge a partir de la URL de la página
(`window.location.hostname`), así funciona desde `localhost`, `127.0.0.1` o una
IP de la red local sin configuración extra.

## 5. Arquitectura y flujo de datos

Recorrido completo de un clic en una tarjeta hasta ver la respuesta:

```
MainConsole.vue / CameraCard.vue
   │  (usuario escribe o pega una instrucción y la envía)
   ▼
useBridge.sendPrompt(...)  →  'agent:prompt' { projectId, cwd, message, agent?, attachments? }
   │  WebSocket
   ▼
wsHub.js  ──enruta──►  processManager.runPrompt(...)   # escribe los adjuntos temporales
   │
   ▼
spawnCommand.js  ──lanza──►  proceso hijo:
   opencode run --agent <agente> --thinking --print-logs [--continue] [--file <tmp> ...] "<mensaje>"
   │
   ▼  stdout / stderr (línea por línea)
processManager  ──emite 'log'──►  wsHub  ──broadcast──►  useBridge  ──►  tarjeta o consola principal
```

Puntos clave:

- **Nunca se abre la TUI de OpenCode.** Siempre se ejecuta el subcomando
  `opencode run`, que es no interactivo y escribe su salida por stdout/stderr.
- El `cwd` del proceso es la carpeta del proyecto, así OpenCode opera en el
  proyecto correcto.
- Las líneas que mencionan `gentle-ai` se marcan con `stream: "gentle"` y
  ponen el estado del proyecto en `gentle-running`.

### Contrato de WebSocket

Todos los frames son JSON con la forma `{ type, payload }`.

**Bridge → Frontend**

| type               | payload                                   | Cuándo se emite                          |
| ------------------ | ----------------------------------------- | ---------------------------------------- |
| `scan:result`      | `{ basePath, projects: [...] }`           | Al terminar un escaneo                   |
| `project:state`    | `{ projectId, status }`                   | Cada cambio de estado de una cámara      |
| `log`              | `{ projectId, stream, line, ts }`         | Cada línea de salida del proceso         |
| `process:exit`     | `{ projectId, code, signal }`             | Al terminar una ejecución                |
| `concurrency:state`| `{ max }`                                 | Al conectar y al cambiar la concurrencia |
| `error`            | `{ message }`                             | Ante un mensaje o acción inválida        |

`status` es uno de: `idle`, `active`, `gentle-running`, `error`, `stopped`.
`stream` es uno de: `stdout`, `stderr`, `gentle`.

**Frontend → Bridge**

| type              | payload                                   | Qué hace                                   |
| ----------------- | ----------------------------------------- | ------------------------------------------ |
| `process:start`   | `{ projectId, cwd, previewUrl? }`         | Activa una cámara (reserva un lugar)       |
| `process:stop`    | `{ projectId }`                           | Desactiva y mata cualquier ejecución       |
| `agent:prompt`    | `{ projectId, cwd, message, agent?, attachments? }` | Lanza `opencode run` (objetivo + adjuntos) |
| `set:concurrency` | `{ max }`                                 | Cambia el límite de concurrencia (0 = ∞)   |
| `scan:request`    | `{ basePath }`                            | Pide un escaneo por WebSocket              |

`attachments` es un array de `{ name, mime, dataBase64 }` (máximo 3, ~8 MB cada
uno; los más grandes se rechazan con un mensaje `error`). `agent` es opcional.

`projectId` puede ser un proyecto real o el objetivo virtual `__main__` (la
consola principal). Los eventos `project:state`, `log` y `process:exit` de ese
objetivo también llegan con `projectId: '__main__'`.

### Continuidad de la conversación (T13)

OpenCode guarda las sesiones **por proyecto (según el directorio de trabajo)**.
Por eso:

- El **primer** prompt de un proyecto se lanza sin `--continue`.
- A partir del **segundo** prompt se agrega `--continue`, que retoma la última
  sesión de ese `cwd`.

`processManager` recuerda en memoria, por proyecto, si ya se ejecutó al menos un
prompt (`hasRun`). No hace falta parsear el id de sesión: `--continue` ya
selecciona la sesión correcta dentro del mismo directorio. Esta decisión se
tomó por ser simple y robusta. El objetivo `__main__` funciona igual.

### Consola principal y objetivos (T16–T18)

La **Consola principal** (`frontend/src/components/MainConsole.vue`) es una
consola a nivel de workspace, **anclada al pie de la ventana y plegable**.
Plegada muestra una barra de composición compacta; desplegada revela el panel
de conversación del orquestador por encima. Desde ahí se escribe (o pega) una
instrucción y se elige un **objetivo**:

- **Orquestador (gentle-ai)** — valor `__main__`. Es un objetivo *virtual*: corre
  `opencode run` en el `cwd` del workspace con el agente `gentle-orchestrator`,
  NO ocupa un lugar de concurrencia y NO necesita `process:start`. Su salida
  llega con `projectId: '__main__'` y se muestra en el panel del orquestador.
- **Un proyecto** — corre en la carpeta del proyecto con el agente
  `gentle-ai-worker` y su salida se ve en la consola de esa tarjeta.

Cambios de objetivo: con el `<select>` o con **Tab** (mientras el textarea tiene
el foco, se evita el cambio de foco del navegador). **Enter** envía;
**Shift+Enter** inserta un salto de línea.

**Adjuntos (imágenes):** se pueden pegar desde el portapapeles (`paste`) o elegir
con el botón *Adjuntar* (`accept="image/*"`). Se envían como
`{ name, mime, dataBase64 }` (base64 sin el prefijo `data:`), máximo 3 y ~8 MB
cada uno. El bridge los escribe en archivos temporales bajo
`os.tmpdir()/vega-dashboard/` con nombre único y los pasa al proceso con
`--file <ruta absoluta>`. Los temporales se borran (best-effort) al terminar la
ejecución.

**Selección de agente** (en `processManager.runPrompt`), por orden de prioridad:

1. El `agent` explícito que venga en el payload.
2. La variable de entorno del objetivo: `VEGA_MAIN_AGENT` para `__main__` y
   `VEGA_PROJECT_AGENT` para proyectos reales.
3. El valor por defecto: `gentle-orchestrator` para `__main__`,
   `gentle-ai-worker` para proyectos.

El `cwd` de la consola principal es la **raíz del workspace** (por defecto, la
última ruta base escaneada); para un proyecto, es la ruta de ese proyecto.

## 6. Tareas comunes

- **Agregar un componente de UI**: crear `frontend/src/components/MiComponente.vue`,
  importarlo donde se use y pasarle props/eventos. Mantener el nombre en inglés
  y los textos visibles en español.
- **Agregar un mensaje WebSocket**: agregar el `case` en `bridge/src/wsHub.js`
  (lado bridge) y el `case` correspondiente en `frontend/src/composables/useBridge.js`
  (lado frontend).
- **¿Dónde vive la detección de proyectos?** En `bridge/src/scanner.js`
  (lista `PROJECT_MARKERS`).
- **¿Cómo funciona la concurrencia?** `processManager.maxConcurrency` limita
  cuántas cámaras pueden estar activadas a la vez. `0` significa sin límite.
  Activar una cámara reserva un lugar; desactivarla lo libera.
- **¿Dónde se lanza OpenCode?** En `processManager.runPrompt`, que usa
  `spawnCommand` para arrancar `opencode run`.

## 7. Solución de problemas

- **El bridge no conecta**: verificá que `npm run dev:bridge` esté corriendo y
  que el puerto `8787` esté libre. El indicador "Bridge conectado" debe estar
  en verde.
- **`opencode` no aparece en el PATH**: instalalo con `npm install -g opencode-ai`
  o definí la variable `OPENCODE_BIN` con la ruta al ejecutable.
- **Comillas en Windows**: los mensajes con espacios o comillas se rompían al
  usar `shell: true`. La solución está en `bridge/src/spawnCommand.js`, que arma
  una única línea de comando bien entrecomillada y la ejecuta con
  `cmd.exe /d /s /c`. Verificalo con `npm run check:quoting`.
- **URL de vista previa**: cada tarjeta tiene un iframe con su propia URL
  (por defecto `http://localhost:5173`). Si el servidor de ese proyecto no está
  levantado, el iframe se verá vacío.
- **No se ve la respuesta de OpenCode**: revisá la consola de la tarjeta. Si
  aparece `[spawn error]`, probablemente `opencode` no está en el PATH.

## 8. Convenciones para contribuir

- **Comentarios**: cada archivo abre con un bloque que dice su
  responsabilidad. Comentá bloques e intención, no líneas triviales.
- **Estructura simple y plana**: evitá abstracciones "ingeniosas". Un archivo,
  una responsabilidad clara.
- **Nombres en inglés, textos en español** (ver sección 3).
- **No rompas el contrato**: si cambiás un `type` de WebSocket, actualizá el
  bridge, `useBridge.js` y esta documentación.

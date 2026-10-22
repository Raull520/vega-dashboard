# AGENTS.md — Guía del proyecto Vega Dashboard

Este archivo explica, de forma concreta y para principiantes, cómo está armado
el proyecto, cómo se ejecuta y cuáles son las convenciones para contribuir.

## 1. Propósito

**Vega Dashboard** es una aplicación web local de monitoreo y orquestación.
Escanea una carpeta con proyectos y permite elegir cuáles cargar como
**módulos** en un shell de altura completa: la **grilla de proyectos** ocupa todo
el centro y muestra todos los módulos cargados a la vez (cada uno con su
conversación en vivo y su barra de comando), y un **menú radial flotante con el
avatar de Gizmo** abre, de a un panel por vez, los módulos, el chat principal,
los subagentes, el gestor de tareas, el monitoreo de consumo y la configuración
visual. Todo se orquesta sobre **OpenCode** (`opencode run` headless) y se ve en
vivo.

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
│  │  ├─ processManager.js      # Administra módulos activados y `opencode run`
│  │  ├─ runLimiter.js          # Limitador COMPARTIDO de ejecuciones (módulos + Gizmo)
│  │  ├─ wsHub.js               # Servidor WebSocket, batching de logs y enrutamiento
│  │  ├─ spawnCommand.js        # Lanza procesos hijos de forma segura (Windows/POSIX)
│  │  ├─ attachments.js         # Escribe/limpia adjuntos temporales (procesos y chat)
│  │  ├─ commands.js            # Lista los slash-commands de opencode
│  │  ├─ sessions.js            # Lista/exporta/borra sesiones de opencode
│  │  ├─ models.js              # Catálogo de modelos/variantes (cache de gentle-ai)
│  │  ├─ moduleModels.js        # Persiste la IA elegida por objetivo (gitignored)
│  │  ├─ gizmo.js               # Consulta tareas pendientes de Gizmo (entorno APP)
│  │  ├─ gizmoManager.js        # Orquesta los turnos de trabajo/chat del agente Gizmo
│  │  ├─ gizmoParts.js          # Traduce partes JSONL (reasoning/tool/subagente) a logs
│  │  ├─ gizmoTokens.js         # Store local del token vivo de Gizmo (gitignored)
│  │  ├─ gizmoAgent.js          # Sincroniza agents/gizmo.md como vega-gizmo.md global
│  │  ├─ logClassify.js         # Clasifica líneas de log (pensamiento vs gentle)
│  │  ├─ services.js            # Resuelve/parsea specs OpenAPI/Swagger (descubrimiento, $ref, formulario, fetch en memoria)
│  │  └─ serviceApis.js         # Persiste la lista de APIs (gitignored) y utilidades del proxy de prueba
│  └─ scripts/
│     ├─ check-quoting.js       # Verifica el entrecomillado de Windows
│     ├─ fake-opencode.js       # Doble de prueba (imprime sus argumentos)
│     ├─ fake-opencode.test.js  # Test de `agent:prompt` (adjuntos + agente + cola)
│     ├─ runLimiter.test.js     # Test del limitador compartido FIFO
│     ├─ log-classify.test.js   # Test de la clasificación de líneas
│     ├─ gizmo-tasks.test.js    # Test del resumen de tareas por entorno
│     ├─ gizmo-tokens.test.js   # Test del store y la cadena de tokens de Gizmo
│     ├─ gizmo-agent.test.js    # Test del sync idempotente del agente Gizmo
│     ├─ gizmo-parts.test.js    # Test de la traducción de partes JSONL
│     ├─ gizmo-orchestrator.test.js  # Test del chat principal (orquestador) vs proyectos
│     ├─ gizmo-model.test.js    # Test del `--model#variante` (nunca `--variant`)
│     ├─ sessions.test.js       # Test del export/listado de sesiones (forma v2 y v1)
│     └─ fake-sessions-opencode.mjs # Doble de prueba del CLI para sessions.test.js
├─ agents/
│  └─ gizmo.md                  # Agente Gizmo del repo (fuente única; el bridge lo sincroniza como vega-gizmo.md)
├─ scripts/
│  └─ setup-gizmo.mjs           # Instala/sincroniza agents/gizmo.md en el global (delega en gizmoAgent.js)
├─ odd/
│  └─ tasks/                    # Documentos de feature de ODD (planificación y progreso)
├─ frontend/                    # Aplicación de interfaz (Vue)
│  ├─ index.html                # HTML raíz donde se monta Vue
│  ├─ vite.config.js            # Configuración de Vite (Vue + Tailwind)
│  ├─ scripts/
│  │  ├─ generate-palettes.mjs   # Genera los temas de color (palettes.js + style.css)
│  │  ├─ clipboard-notes.test.js # Test (node) de la lógica del bloc de notas
│  │  └─ scroll-memory.test.js  # Test (node) de la memoria de scroll de las consolas
│  ├─ public/
│  │  ├─ gizmo.png              # Avatar de Gizmo (modo claro)
│  │  └─ gizmo-invertido.png    # Avatar de Gizmo en modo OSCURO
│  └─ src/
│     ├─ main.js                # Crea y monta la app Vue (importa Font Awesome Solid)
│     ├─ style.css              # Tailwind + tokens de tema (paletas/modos) y utilidades propias
│     ├─ App.vue                # Componente raíz; conecta el bridge con los componentes
│     ├─ composables/
│     │  ├─ useBridge.js        # Conexión WebSocket + estado del dashboard
│     │  ├─ useTheme.js         # Paleta + modo (claro/oscuro), persistidos en localStorage
│     │  └─ useDrafts.js        # Borradores (texto + adjuntos) por objetivo
│     ├─ utils/
│     │  ├─ messageFormat.js    # Parseo/formateo de mensajes de la conversación
│     │  ├─ moduleKey.js        # Clave normalizada de módulo (dedup)
│     │  ├─ taskLabels.js       # Traduce estados/etiquetas de tareas al español
│     │  ├─ palettes.js         # Metadata de las 50 paletas (id, nombre, muestra)
│     │  ├─ clipboardNotes.js   # Lógica pura del bloc de notas del Portapapeles
│     │  └─ scrollMemory.js     # Lógica pura del scroll de las consolas (por objetivo)
│     └─ components/            # Piezas visuales reutilizables
│        ├─ ProjectGrid.vue     # Grilla central: todos los módulos cargados a la vez
│        ├─ ProjectCard.vue     # Un proyecto: cabecera + estado + conversación + comando
│        ├─ MainConsole.vue     # Chat/terminal del objetivo (panel flotante del menú radial)
│        ├─ ConsoleDrawer.vue   # Panel de logs plegable (consola oscura)
│        ├─ CommandInput.vue    # Campo para escribir una instrucción (adjuntos + paleta)
│        ├─ LongTextModal.vue   # Modal para agregar textos largos (JSON) al mensaje
│        ├─ CommandPalette.vue  # Paleta de slash-commands compartida por los compositores
│        ├─ RadialMenu.vue      # Botón flotante de Gizmo + satélites + panel activo
│        ├─ ModulesPanel.vue    # Panel Módulos: con tareas / sin tareas + concurrencia + token
│        ├─ UntaskedModulesPicker.vue # Apartado "Módulos sin tareas" (escaneo de la ruta base)
│        ├─ GizmoTaskPicker.vue # Tareas por entorno (tabla): selección de módulos + "Trabajar"
│        ├─ GizmoTokenModal.vue # Modal para reemplazar el token de un entorno vencido
│        ├─ TaskManagerPanel.vue # Gestor de tareas: tablero Kanban por tarea de Acme
│        ├─ SubagentsPanel.vue  # Subagentes (delegaciones `task`) en vivo
│        ├─ ConsumptionPanel.vue # Monitoreo de consumo (modelo, tokens, costo)
│        ├─ ServicesPanel.vue   # Panel Servicios: explorador y probador de APIs OpenAPI (caja flotante)
│        ├─ VisualSettingsPanel.vue # Configuración visual (paleta + buscador por nombre; el modo va en la cabecera)
│        ├─ ClipboardPanel.vue  # Panel Portapapeles: bloc de notas con varias notas (persisten en localStorage)
│        ├─ ThemeModeToggle.vue # Toggle claro/oscuro compacto (cabecera del panel)
│        ├─ ModulePicker.vue    # Modal para elegir qué proyectos cargar como módulos
│        ├─ ModelPicker.vue     # Selector de IA (modelo + variante) por objetivo
│        ├─ ChatConversation.vue # Conversación estilo WhatsApp de la consola de Gizmo
│        └─ ThoughtBlock.vue    # Bloque colapsable de "Pensamiento" (razonamiento/tools)
├─ package.json                 # Scripts raíz (install, setup:gizmo, dev, build, check, start)
├─ start-vega.cmd               # Lanzador de un click: compila si falta, arranca y abre el navegador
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

### Paletas, modos y estilo visual

El frontend usa **Tailwind CSS v4**. Los colores se definen como *tokens* dentro
de `@theme` en `frontend/src/style.css`; cada token genera utilidades de Tailwind
(por ejemplo `bg-ice`, `text-night`, `border-sky`). El tema se compone de una
**paleta** (familia de color) y un **modo** (claro u oscuro):

- **Paletas**: **100 en total** (`p01`..`p98` más las 2 base). **Cada una tiene
  un NOMBRE de tema** (Nord, Tokyo Night, Dracula, Gruvbox, Kanagawa, Nightfox,
  Darcula, Ubuntu, … y `Arctic Ice`/`Sea Glass` para las base): el panel las
  muestra por ese nombre, **no** por un número. La metadata (id, nombre de tema,
  muestra de los **9 colores principales**: la rampa de 6 más 3 acentos
  secundarios) vive en `frontend/src/utils/palettes.js`. El panel
  **Configuración visual** tiene un **buscador por nombre** que filtra la grilla
  en vivo.
- **Modos**: `light` (claro) y `dark` (oscuro).

La combinación se aplica como `data-theme="<paleta>-<modo>"` en `<html>`
(`useTheme.js`), que activa los overrides de tokens de `style.css`, y se persiste
en `localStorage['vega:theme']` (los valores viejos `light`/`dark` migran a
`blue-light`/`blue-dark`). El panel **Configuración visual** las cambia en vivo.
El avatar de Gizmo cambia por **modo**: claro `gizmo.png`, oscuro
`gizmo-invertido.png`.

> **OJO con los tintes.** Las clases **sólidas** de token (`bg-ice`, `text-night`,
> `border-sky`) emiten `var(--color-*)` y **sí** siguen la paleta activa. Pero las de
> **opacidad** (`bg-ice/40`, `border-sky/50`) Tailwind las resuelve en BUILD TIME
> contra el valor estático del tema y las hornea como un hex con alfa: `bg-ice/40`
> compila a `#c1e8ff66`, el `ice` de la paleta **base**. O sea que **no cambian al
> cambiar de paleta** (en los temas oscuros se disimula porque hay un override
> explícito que las fuerza, ver `style.css`). Si un color tiene que seguir la paleta
> y necesita transparencia, hay que usar el mecanismo de `.vg-tone-*` (capa
> `::before` + `opacity`), **no** un `bg-x/NN` ni `color-mix()` — este último lo
> colapsa el minificador y se come la opacidad.

Cada tema es una **paleta COMPLETA** (como un tema de VSCode), no un juego de 6
tonos: declara su lista `colors` (todos sus colores reales) y un `hero` (su color
protagonista o *héroe*). Los tokens de color de cada paleta × modo se generan con
un script (luminancia WCAG + HSL): los **neutros** de la paleta (los colores de
baja croma) arman el **armazón** (fondo, textos, bordes, botones) —se detecta su
familia de matiz dominante para que el tema se vea coherente—; el **héroe
declarado** es el acento (`steel`), fiel a su matiz real y **anti-neón**: su
saturación se dosifica con topes suaves (**≤ 0.68** en claro, **≤ 0.58** en
oscuro) y su luminosidad solo se ajusta para el contraste WCAG; los colores vivos
que sobran se usan como **acentos secundarios** (texto acentuado y glow). El
**modo oscuro reutiliza el MISMO matiz** del acento (atenuado), no un color
sobrante. Deriva `mist` y el glow. **El modo oscuro NO es una inversión**: es una **escala de elevación**
armada con el matiz de los neutros (el canvas es el más oscuro de las superficies;
las tarjetas/paneles suben un escalón), **verificando contraste** de texto y
acentos.
Su salida vive entre los marcadores `@generated:palettes:start/end` en
`style.css` (**no se edita a mano**; ver
`odd/tasks/palette-recuration.md`). Se regenera con
`npm run generate:palettes` (`frontend/scripts/generate-palettes.mjs`); tiene un
modo `--audit` que reporta ramp, croma, elevación y choque de matiz. La curaduría
vigente vive **entera** en `NEW_PALETTES` (el único listado de curación): cada
entrada declara `{ name, colors, hero }`, así que para sumar una paleta alcanza
con agregar su nombre, su lista de colores y su héroe y correr el script.

Tokens base de la paleta `blue`:

| Token   | Valor     | Uso principal                                        |
| ------- | --------- | ---------------------------------------------------- |
| `night` | `#021024` | Texto principal (oscuro) y consolas oscuras          |
| `navy`  | `#052659` | Botones primarios y acentos fuertes (texto blanco)   |
| `mid`   | `#2B4B85` | Texto secundario, acentos y hover                    |
| `steel` | `#5483B3` | Acento principal: iconos, foco y bordes              |
| `sky`   | `#7DA0CA` | Bordes, divisores y etiquetas atenuadas              |
| `ice`   | `#C1E8FF` | FONDO de la app y superficies secundarias/inset      |
| `mist`  | `#EAF6FF` | Tinte casi blanco de `ice` para superficies suaves   |

La paleta `teal` redefine el mismo juego de tokens con su propia familia
(`#031716 #032f30 #0a7075 #0c969c #6ba3be #274d60`). El modo `dark` invierte
fondos y superficies; los "pozos" translúcidos (`ice/40..70`) se fuerzan al tono
de canvas para que una burbuja no se funda con el fondo.

- **Fondo vs superficie**: en claro el fondo general es `ice` (con un degradado
  suave hacia blanco y `mist`) y las superficies son blancas; en oscuro el fondo
  es el tono `night` de la paleta y las superficies, un tono más claro. Los inset
  (barras, chips, filas hover, toolbars) usan `ice/60` o `mist` (que se remapean
  por tema).
- **Excepción de consola (única zona oscura fija)**: el panel de terminal
  (`ConsoleDrawer.vue`, que `MainConsole.vue` usa para el orquestador y los
  módulos) se mantiene **oscuro** a propósito, para leer mejor los logs
  monoespaciados. Las conversaciones de Gizmo (panel principal y proyectos) usan
  `ChatConversation.vue` en la superficie del tema.
- **Excepción semántica de color**: la paleta no incluye rojo. El rojo
  (`red-100`/`red-300`/`red-600`/`red-700`) se usa **solo** para el estado/acción
  de peligro (`error`, desactivar, avisos de fallo). Todo lo demás usa la paleta.
- **Iconos**: se usan con **Font Awesome Free** (`@fortawesome/fontawesome-free`,
  importado una vez en `frontend/src/main.js`). La convención es
  `<i class="fa-solid fa-...">`. No se usan emojis como iconos.
  **Solo familia Solid** (para aligerar): se importan `fontawesome.min.css`
  (reglas base) + `solid.min.css` (fuente Solid). Si alguna vez necesitás un
  ícono `fa-regular` o `fa-brands`, hay que **ampliar la importación** y volver a
  compilar; mientras tanto, esos íconos no renderizan.
- **Atajos visuales**: `vega-pulse` (animación de estado en ejecución),
  `.console-font` (tipografía monoespaciada), scrollbars finas y anillo de foco
  `steel` en `:focus-visible` se definen en `frontend/src/style.css`.

## 4. Cómo inicializar y ejecutar

Requisitos: **Node.js 22+** (desarrollado en v22.14.0) y **npm 10+**.

```bash
# 1) Instalar dependencias de bridge y frontend
npm run install:all

# 1b) (Opcional) Sincronizar el agente Gizmo del repo en el global de opencode.
#     El bridge YA lo hace solo al arrancar; este paso es para forzarlo sin
#     levantar el bridge.
npm run setup:gizmo       # sincroniza agents/gizmo.md como ~/.config/opencode/agent/vega-gizmo.md

# 2a) Modo liviano (recomendado): el bridge sirve la app compilada
npm run build:frontend    # salida en frontend/dist/
npm start                 # bridge en http://localhost:8787 sirviendo la UI
# (al arrancar, el bridge auto-sincroniza el agente vega-gizmo.md;
#  o doble clic en start-vega.cmd: compila si falta, arranca y abre el navegador)

# 2b) Modo desarrollo con Vite + HMR (opt-in), en dos terminales:
# Terminal 1 — levantar el bridge (HTTP + WebSocket)
npm run dev:bridge        # http://localhost:8787  (WebSocket: ws://localhost:8787/ws)

# Terminal 2 — levantar el frontend
npm run dev:frontend      # http://localhost:5173
```

**Agente Gizmo (auto-sincronizado por el bridge).** El agente vive en el repo
(`agents/gizmo.md`) y es la **única fuente**. El bridge lo **sincroniza solo en
cada arranque** al directorio global de opencode, con un nombre **namespaced**:
`~/.config/opencode/agent/vega-gizmo.md`. Así el `gizmo.md` global del usuario
(que puede ser suyo) **nunca se toca**, y no hay paso manual de instalación: un
`git pull` + start alcanza para actualizar el agente.

**¿Por qué el directorio global es inevitable?** Verificado contra el schema
oficial de opencode: **no existe** ninguna opción (ni config ni variable de
entorno) para agregar un directorio de agentes. Los workers de Gizmo corren con
el `cwd` del MÓDULO (`C:\projects\<módulo>`): opencode descubre agentes del
directorio global y de los `.opencode/` recorriendo HACIA ARRIBA desde ese cwd,
así que un `.opencode/` dentro de vega-dashboard nunca se vería. Por eso el
namespacing + auto-sync es la vía más simple y probada (reusa el mecanismo de
copiar el markdown, sin generar JSON inline que sería frágil por escaping).

`npm run setup:gizmo` sigue disponible para **forzar** una sincronización sin
levantar el bridge (delega en `bridge/src/gizmoAgent.js`).

**Modo liviano (un solo proceso).** Al hacer `npm start` (o doble clic en
`start-vega.cmd`) el bridge monta `express.static(frontend/dist)` y un *fallback*
SPA hacia `dist/index.html` para cualquier GET que no sea `/api` ni `/ws`. Así la
app y el WebSocket viven en el MISMO origen y NO hace falta un Vite residente.
Las rutas `/api/*` y el upgrade `/ws` nunca quedan tapadas por los archivos
estáticos. Si `frontend/dist` no existe (modo desarrollo sin build), el bridge no
monta nada y Vite sigue sirviendo la interfaz.

Puertos:

| Servicio  | Puerto por defecto | Cómo cambiarlo                  |
| --------- | ------------------ | ------------------------------- |
| Bridge    | `8787`             | variable de entorno `PORT`      |
| Frontend  | `5173`             | variable de entorno `VITE_PORT` |

El frontend deriva el origen del bridge según el modo: en desarrollo
(`import.meta.env.DEV`) apunta a `:8787`, y en el build de producción usa el
MISMO origen que sirvió la página (`window.location.host`), por lo que funciona
con cualquier `PORT` desde `localhost` o `127.0.0.1`.

**Seguridad local (por diseño).** El bridge escucha SOLO en loopback (`127.0.0.1`
por defecto; se puede cambiar con la variable `HOST`, a sabiendas del riesgo).
CORS y el handshake del WebSocket aceptan únicamente orígenes locales
(`localhost`, `127.0.0.1`, `::1`), así que una página web ajena o un origen
remoto no pueden hablarle. Por eso, abrir la app desde una **IP de la LAN ya no
funciona**: no es un escenario soportado.

## 5. Arquitectura y flujo de datos

Recorrido completo de una instrucción hasta ver la respuesta:

```
MainConsole.vue / ProjectCard.vue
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
processManager  ──emite 'log'──►  wsHub  ──broadcast──►  useBridge  ──►  módulo o consola principal
```

Puntos clave:

- **Nunca se abre la TUI de OpenCode.** Siempre se ejecuta el subcomando
  `opencode run`, que es no interactivo y escribe su salida por stdout/stderr.
- El `cwd` del proceso es la carpeta del proyecto, así OpenCode opera en el
  proyecto correcto.
- Las líneas que mencionan `gentle-ai` se marcan con `stream: "gentle"` y
  ponen el estado del proyecto en `gentle-running`.
- **Mensajes largos por stdin.** Los mensajes que superan `STDIN_MESSAGE_CHARS`
  (~6000; o que no entran en la línea de comandos de Windows) viajan por stdin
  en vez de como argumento posicional (ver *Textos largos*).

### Shell del dashboard (layout)

La interfaz es un shell de altura completa (`App.vue`) con **dos zonas**, sin
barra de control superior ni barra lateral de módulos: los componentes
`ControlBar.vue`, `ModuleSidebar.vue` y `StatusBadge.vue` de las primeras
versiones se eliminaron (igual que el antiguo `GizmoAssistant.vue`).

1. **Grilla de proyectos** (`ProjectGrid.vue`, ocupa todo el centro y el alto):
   muestra **todos los módulos cargados a la vez**, cada uno en una tarjeta
   (`ProjectCard.vue`) con su nombre, su **consumo de tokens/costo** (solo
   números), su **conversación en vivo** (`ChatConversation.vue`; las burbujas
   de Gizmo a la izquierda) y su barra de comando (`CommandInput.vue`, con
   **adjuntos**). Cada tarjeta tiene un botón para **abrir el proyecto en una
   pestaña** (`http://localhost/<carpeta>/?_=<timestamp>`, con *cache-buster*
   para forzar la recarga del HTML), un botón de **abortar el turno en curso**
   (icono *stop*, siempre visible pero deshabilitado si no hay proceso; aborta el
   worker de ese módulo por `gizmo:stop`), un botón de **limpiar** y su botón de
   **foco**.

   La **conversación de cada consola** se muestra por defecto desde los
   **últimos mensajes** (pegada al fondo). Si scrolleás, tu posición se respeta
   (los mensajes nuevos no te mueven la vista) y **se recuerda por objetivo**,
   así vuelve donde la dejaste al minimizar/expandir consolas o cambiar de panel
   (ver *10.4 Reglas de logs y render*). El historial **no se recorta**: podés
   releer la conversación completa.

   Un módulo **sin tarea** (abierto desde *Módulos sin tareas*) arranca su sesión
   en modo **trabajo independiente**: en el primer turno el bridge antepone
   `MODULE_CHAT_PREAMBLE` (ver `gizmoManager.js`), que le indica a Gizmo **NO**
   consultar ni revisar tareas de Acme ni ofrecer módulos salvo pedido
   explícito, y tratar lo pedido como una tarea puntual **no asignada**.

2. **Menú radial de Gizmo** (`RadialMenu.vue`, flotante): el botón con el avatar
   (arrastrable) más una fila horizontal de **satélites** y **un panel activo a
   la vez**. Su detalle está en la sección *Botón flotante de Gizmo (menú
   radial)*. El indicador de conexión con el bridge vive dentro de los paneles
   **Módulos** y **Chat Principal** (prop `connected`).

#### Paneles del menú radial

El orden de los satélites lo fija el array `PANELS` de `RadialMenu.vue`:

| Satélite (icono) | id | Componente | Qué muestra |
| ---------------- | -- | ---------- | ----------- |
| Módulos (`fa-cubes`) | `modules` | `ModulesPanel.vue` | Tareas pendientes por entorno (tabla) + *Trabajar (N)*; apartado *Módulos sin tareas* (escaneo); selector de **concurrencia**; reemplazo de token |
| Chat Principal (`fa-comments`) | `chat` | `MainConsole.vue` | Consola/chat del objetivo elegido (`__gizmo__` por defecto, `__main__` o un módulo) |
| Monitoreo de Consumo (`fa-gauge-high`) | `consumption` | `ConsumptionPanel.vue` | Modelo, variante, tokens y costo por proyecto activo |
| Servicios (`fa-satellite-dish`) | `services` | `ServicesPanel.vue` | Explorador y probador de APIs Swagger/OpenAPI: lista de rutas, buscador + acordeón por tag, formulario adaptativo desde el spec, **Probar** y visor de respuesta + historial |
| Portapapeles (`fa-clipboard`) | `clipboard` | `ClipboardPanel.vue` | Bloc de notas con varias notas: escribir o pegar (y copiar/borrar cada una); se guardan en `localStorage` |
| Gestor de tareas (`fa-list-check`) | `tasks` | `TaskManagerPanel.vue` | Tablero Kanban por **tarea** de Acme (no por módulo): las tarjetas muestran descripción, módulo y estado, y se mueven de a una según el marcador `[[VEGA_TASK]]` |
| Subagentes (`fa-robot`) | `subagents` | `SubagentsPanel.vue` | Delegaciones `task` en vivo (estado, duración y respuesta) |
| Configuración visual (`fa-palette`) | `visual` | `VisualSettingsPanel.vue` | Elección de paleta (con buscador por nombre) y modo |

El panel arranca **abierto en Módulos** (`activePanel = 'modules'`); cerrar el
menú colapsa el panel activo. Cerrar/abrir **no reinicia la sesión** (el estado
vive en `useBridge.js` y la sesión en el bridge, no en el DOM).

El menú dibuja su **caja flotante** para todos los paneles, Servicios incluido (ya
no hay paneles que se dibujen como overlay propio); el botón de Gizmo y los
satélites siguen visibles y funcionando.

**Grilla y modo foco**: la grilla muestra **2 módulos por fila** (2 columnas)
sin importar la pantalla; los extra bajan con scroll vertical manteniendo el
espacio (gap) entre tarjetas. Con un único módulo cargado usa 1 columna. Cada
tarjeta tiene el botón *Trabajar solo este módulo* (`fa-expand`), que lo muestra
a pantalla completa mientras los demás siguen corriendo en segundo plano, y
*Volver a la grilla* (`fa-compress`). Al resaltar un módulo, la grilla lo trae a
la vista con scroll suave.

**Carga selectiva**: escanear no renderiza todos los proyectos. Al terminar un
escaneo se abre `ModulePicker.vue`, un modal con búsqueda y casillas para elegir
qué proyectos cargar como módulos (*"Cargar N módulos"*). Solo los elegidos pasan
a la grilla.

**Sin vista previa ni activación manual**: las apps no se embeben (no hay
`<iframe>`) ni hay botón *Activar/Desactivar*: cargar un módulo alcanza y el
bridge lo activa automáticamente cuando recibe un prompt (ya **no** existe el
mensaje `process:start`; la activación es interna a `runPrompt`). El **selector
de concurrencia** vive en el panel **Módulos** (1 / 2 / 3 / ∞ = sin límite): fija
cuántos procesos `opencode` corren a la vez y el resto ESPERA en una cola
**FIFO** (con una línea `system` *"En espera de cupo…"*) hasta que un cupo se
libera. El proyecto en espera muestra **"En cola #N"** con su lugar en la cola
(compartida entre proyectos y workers de Gizmo). Nunca se rechaza un módulo por
capacidad. `MAX_CONCURRENCY` fija el límite inicial (por defecto **1**;
`0` = sin límite).

**Bloqueo de módulos duplicados**: el panel **Módulos** identifica cada módulo por
su nombre normalizado (`utils/moduleKey.js`: minúsculas, sin espacios), así
reconoce a *con tareas* y *sin tareas* como el MISMO módulo. Una app no se puede
elegir dos veces: si ya tiene un **proyecto abierto** en la grilla, o ya está
**elegido en el otro apartado**, o ya está **elegido en el otro entorno**
(por entorno), la fila aparece deshabilitada con un candado.

**Borradores y limpiar**: el compositor de cada módulo y del chat principal
guarda su borrador (texto + adjuntos) en `useDrafts.js` (store singleton a nivel
de módulo), así sobrevive a cambios de panel y remontajes. El botón **limpiar**
borra la conversación (y las imágenes mostradas) sin tocar lo no enviado.

**Persistencia (localStorage propio de Vega)**: `vega:modules` (módulos
cargados), `vega:selectedModule` (id resaltado), `vega:basePath` (ruta base),
`vega:theme` (paleta/modo), `vega:gizmoPos` (posición del botón de Gizmo),
`vega:taskPollMs` (cadencia del sondeo de tareas), `vega:maxLogLines` (tope
opcional del historial de logs), `vega:openModules` (módulos del panel Módulos que
el usuario desplegó) y `vega:clipboardNotes` (notas del panel Portapapeles).
`vega:collapsedModules` fue la clave de una versión intermedia de esa misma
función, con la semántica al revés (guardaba los comprimidos): ya no se usa y
`readOpen()` la **borra** del storage al leer, para no dejar residuo. `App.vue`
restaura módulos y resaltado al recargar.

### Panel Portapapeles (bloc de notas)

El satélite **Portapapeles** (`fa-clipboard`) es un **bloc de notas con varias
notas** para guardar lo que vas copiando (respuestas JSON de *Servicios*,
comandos sueltos, textos largos) sin perder lo anterior.

- **Crear una nota, por dos caminos.** Escribir/pegar en el compositor de arriba y
  presionar **Agregar** (o `Ctrl`+`Enter`); o **pegar en cualquier parte del
  panel**, que convierte el texto pegado en una nota al instante. El texto se
  guarda **tal cual** (se conserva la indentación de un JSON pegado).
- **Cada nota lleva su NÚMERO**: `#1`, `#2`, `#3`, … asignado al crearla y
  **guardado con la nota**. Es un identificador **estable**, no una posición: si
  tenés `#1`, `#2` y `#3` y borrás la `#2`, las otras conservan su número y la
  próxima nota es la `#4` (la cuenta sigue desde el mayor que quedó), así nunca
  pisa un número vivo. Si borrás **todas** las notas, la numeración arranca de
  nuevo en `#1`. Las notas guardadas antes de que existiera el número se numeran
  solas al leerlas (`sanitizeNotes`), respetando el orden de creación.
  El `#N` **no es editable**: lo asigna el sistema.
- **Cada nota puede tener un NOMBRE propio**, opcional, al lado del `#N`: se hace
  click sobre el nombre (o sobre *Ponerle nombre*) y se escribe **en el lugar**
  (`Enter` guarda, `Escape` cancela, salir del campo también guarda). Borrar el
  texto y confirmar deja la nota **sin nombre**. El nombre **acompaña** al número,
  no lo reemplaza: no afecta la numeración automática ni el identificador estable.
  Se sanea a **una sola línea** y se acota a **60 caracteres** (`sanitizeNoteName`),
  y las notas guardadas antes de que existiera se leen con nombre vacío.
- **Cada nota** se puede **copiar** de vuelta al portapapeles del sistema (con
  confirmación *Copiado*) y **borrar** (icono papelera: el rojo se reserva para
  esa acción destructiva). Las notas van de **más reciente a más vieja**, con un
  `hace X` relativo, y se dibujan en columnas si el panel tiene ancho.
- **Notas largas**: se muestra un recorte de 2000 caracteres con **Ver todo / Ver
  menos**. Es una guarda de rendimiento: en este panel se puede pegar un JSON de
  varios MB y un `<pre>` completo congelaría el render.
- **Persistencia**: todo vive en `localStorage` bajo `vega:clipboardNotes` a
  través de `frontend/src/utils/clipboardNotes.js` (módulo **puro**, sin Vue ni
  DOM), con la forma `{ id, number, name, text, createdAt }`, así el contenido
  **sobrevive a cerrar el panel, recargar la página y cerrar la app**. Se guarda
  sola en cada cambio; no hay botón de guardar. Tope de **200 notas** (al llegar
  se descarta la más vieja) para no inflar el localStorage.
- **Nunca rompe por el storage**: si el `localStorage` está lleno (cuota) o
  bloqueado, el panel muestra un aviso rojo en vez de perder el cambio en
  silencio (`persistNotes` devuelve `{ ok: false, error }` en vez de lanzar).
- **Tests**: `npm run test:clipboard-notes` (o `node
  frontend/scripts/clipboard-notes.test.js`) cubre saneo de lo leído, tope de
  notas, alta/baja, renombrado, storage roto y cuota llena.

### Contrato REST

Además del WebSocket, el bridge expone rutas HTTP por `fetch`.

| Método | Ruta               | Cuerpo                    | Respuesta                                                                        |
| ------ | ------------------ | ------------------------- | -------------------------------------------------------------------------------- |
| GET    | `/api/health`      | —                         | `{ ok: true }`                                                                   |
| POST   | `/api/scan`        | `{ basePath: "<dir>" }`   | `{ basePath, projects: [...] }`                                                  |
| GET    | `/api/gizmo/tasks` | —                         | `{ ok, generatedAt, total, failedTesting, environments: [...] }` (ver detalle)   |
| GET    | `/api/gizmo/tokens` | —                        | `{ ok: true, environments: [ { name, configured } ] }` (nunca el valor)          |
| POST   | `/api/gizmo/tokens` | `{ environment, token }` | `{ ok: true, environment }` o `{ ok: false, error }`                             |
| GET    | `/api/commands`    | —                         | `{ ok: true, commands: [ { name, description } ] }`                              |
| GET    | `/api/models`      | —                         | `{ ok: true, models: [ { provider, model, id, variants } ], defaultModel: { model, variant }, choices: { [targetId]: { model, variant } } }` |
| GET    | `/api/sessions`    | query `directory`         | `{ ok: true, sessions: [ { id, title, updated, created } ] }`                    |
| GET    | `/api/session/messages` | query `directory`, `id` | `{ ok: true, messages: [ { role, text, ts, images? } ] }`                     |
| DELETE | `/api/sessions`    | query `directory`, `id`   | `{ ok: true }`                                                                    |
| GET    | `/api/services`    | —                         | `{ ok, apis: [ { url, title, version, paths } ] }`                               |
| POST   | `/api/services`    | `{ url, title? }`         | `{ ok, api }`                                                                    |
| DELETE | `/api/services`    | query `url`               | `{ ok }`                                                                         |
| GET    | `/api/services/spec` | query `url`, `refresh` | `{ ok, spec, fetchedAt }` (spec = `{ title, version, openapi, apiBase, tags, endpoints: [ { method, path, summary, tags, params, requestBody, form } ] }`) |
| POST   | `/api/services/request` | `{ method, url, headers?, body?, timeoutMs? }` | `{ ok, status, timeMs, headers, body }`                             |

`GET /api/commands` lista los **slash-commands** disponibles (ver la sección
*Slash-commands*). El `name` es el archivo de comando sin `.md` y la
`description` sale del frontmatter del archivo. Nunca expone rutas, tokens ni
URLs de tareas.

`GET /api/sessions?directory=<ruta>` lista las **sesiones de opencode** de ese
directorio (para "volver" a una conversación anterior). Envuelve
`opencode session list --format json`, filtra por `directory` y devuelve solo
`id`, `title` y fechas; nunca tokens ni contenido.

`GET /api/session/messages?directory=<ruta>&id=<sesión>` devuelve los mensajes
de esa sesión (`[{ role, text, ts, images? }]`) para **replayear** la
conversación al volver a ella, **incluidas las imágenes adjuntas**. Envuelve
`opencode session export <id>` (en opencode **v2** el `export` de primer nivel
ya **no existe**: `opencode export <id>` sale con código 1) y entiende las dos
formas de export:

- **v2**: el usuario es `{ type: 'user', time, text, files }` (las imágenes van
  en `files` con `data` en base64) y el asistente es
  `{ type: 'assistant', time, content: [{ type: 'text' | 'reasoning' | 'tool' }] }`.
  Solo se replayea el texto (`reasoning` y `tool` se descartan).
- **v1 (vieja)**: `{ info: { role, time }, parts }`, con las imágenes como
  `file` parts cuya `url` ya es una data URL.

Las imágenes se devuelven en `images` como data URL. Además limpia el preámbulo
que inyecta Vega (chat y arranque de consola). Si el CLI falla, el error
conserva el final de su `stderr` (p. ej. `session not found`) en vez de un
`opencode exited 1` mudo. Cubierto por `npm --prefix bridge run test:sessions`.

`DELETE /api/sessions?directory=<ruta>&id=<sesión>` borra una sesión de opencode
(envuelve `opencode session delete <id>`).

`GET /api/gizmo/tasks` devuelve el resumen de tareas pendientes de Acme. Cada
entorno tiene la forma `{ name, ok, count, failedTesting, modules: [...] }`; cada
módulo es `{ name, count, failedTesting, nextDate, tasks: [ { id, status, description, email, issueType, date, createdAt } ] }`,
donde `tasks` es la lista de tareas de ese módulo: `id` (número/identificador),
`status`, `description`, `email` (correo de quien la creó), `issueType` (tipo de
incidencia, p. ej. `BUG`), `date` (fecha estimada de resolución, si la hay) y
`createdAt` (fecha de creación ISO con hora). Un entorno que falla devuelve
`{ name, ok: false, error }` y no impide que el otro responda. `generatedAt` es la
marca de tiempo (milisegundos) del cálculo.

`GET /api/gizmo/tokens` devuelve el estado de configuración de cada entorno:
`{ ok: true, environments: [ { name, configured } ] }`. `configured` es un
booleano (hay token en la variable externa o en el store local); **nunca** se
devuelve el valor del token.

`POST /api/gizmo/tokens` con `{ environment, token }` reemplaza el token de un
entorno (hoy solo `APP`). Valida el nombre y que el token no esté vacío, lo **valida
contra la API de Acme** con `validateToken` y, solo si responde OK, lo
persiste en `bridge/data/gizmo-tokens.json` (gitignored) y lo inyecta en
`process.env` con `applyToEnv()`. Devuelve `{ ok: true, environment }` o
`{ ok: false, error }` (por ejemplo `HTTP 401`). **Nunca** devuelve ni registra
el token.

### Panel de Servicios (explorador Swagger/OpenAPI)

El satélite **Servicios** (`fa-satellite-dish`) del menú radial abre
`ServicesPanel.vue` como una **caja flotante igual que el resto de los paneles**
(el marco lo aporta `RadialMenu`; el panel sólo tiene una toolbar propia con la
API activa y *Actualizar*) para **consultar y probar** las APIs OpenAPI/Swagger
internas. El bridge las expone
por las rutas `/api/services*` (ver el *Contrato REST*), que son REST puro: **no**
pasan por `runLimiter` ni lanzan ningún proceso de `opencode`.

- **Lista administrada (metadatos livianos).** `GET/POST/DELETE /api/services`
  mantienen la lista de rutas de Swagger. Cada entrada guarda solo
  `{ url, title, version, paths }`, **no** el spec. Se persiste en
  `bridge/data/service-apis.json` (**gitignored**) y se **siembra con las 7 APIs
  conocidas** la primera vez (o si el archivo no existe o no es un JSON válido).
  Un archivo con `[]` **no** se re-siembra: respeta que el usuario haya borrado
  todo. Al agregar una API, el bridge intenta resolver su título/versión/cantidad
  real de endpoints con el spec; si la red falla, conserva lo provisto.
- **Sin cache persistente.** `GET /api/services/spec?url=&refresh=` **re-fetch
  siempre** por defecto, así un servicio nuevo aparece sin borrar cache a mano.
  La única cache es **en memoria** (TTL de 5 min, por sesión del bridge) para no
  re-bajar specs de varios MB en cada tecla; el botón **Actualizar** del panel
  manda `refresh=1` y la ignora. El sello *"actualizado hace X"* sale de
  `fetchedAt`. Nada se guarda en disco más allá de los metadatos.
- **Formulario adaptativo desde el spec.** El bridge **aplana** los `$ref` (con
  guarda de ciclos, porque los specs tienen cientos de schemas y referencias
  anidadas) y entrega a cada endpoint su `form` **ya resuelto**: en el navegador
  no se resuelve ningún `$ref`. El mapeo schema → control es `string` → input de
  texto, `string` + `enum` → `<select>`, formatos `uuid`/`date-time`/`date`/
  `password`/`email` → su control, `integer`/`number` → numérico, `boolean` →
  checkbox, `array` → filas repetibles (+ / −) y `object`/`$ref` → fieldset
  anidado recursivo. Los campos **obligatorios** llevan `*` y se validan antes de
  enviar. Las secciones se separan por `query`/`path`/`header`/`cookie`/`body`.
- **Proxy (por qué pasa por el bridge).** El navegador **no puede** llamar a los
  hosts de la LAN directamente (CORS); el bridge sí (Node, lado servidor) → mismo
  patrón que `opencode` y la API de Acme. `POST /api/services/request`
  ejecuta el request real y devuelve `{ status, timeMs, headers, body }` (timeout
  de 20 s por defecto; el cuerpo se parsea como JSON si se puede, si no como
  texto).
- **Probar (opción A).** Ejecuta **de verdad**: `GET`/`HEAD` corren directo y los
  métodos que modifican (`POST`/`PUT`/`PATCH`/`DELETE`) piden **confirmación**
  mostrando método, URL y cuerpo antes de disparar. La respuesta se ve con
  status/tiempo, cabeceras plegables y JSON formateado (con botón **Copiar**), y
  cada prueba queda en el **historial** (método, ruta, cuándo y qué devolvió).
- **Estado que sobrevive al cierre del panel.** `App.vue` monta el panel con
  `v-if` (dentro del slot del menú radial), así que cerrarlo **desmonta** el
  componente. Por eso el estado del
  panel (la API elegida, el spec cargado, el endpoint, los **valores del
  formulario**, la respuesta y el historial) vive a **nivel de MÓDULO** en un
  singleton dentro de `ServicesPanel.vue` (mismo patrón que `useDrafts.js`), y no
  en `ref`s locales. Al reabrir el panel te encontrás el último servicio elegido
  **listo para probar** otra vez. La única excepción es la **confirmación
  pendiente** de un método que modifica: es un modal de una sola interacción y se
  descarta al remontar (el formulario queda intacto, alcanza con volver a
  *Probar*).
- **Listo para probar de una.** Al elegir un endpoint, `selectEndpoint` siembra el
  formulario con valores de ejemplo (`seedModel(..., withSamples = true)` →
  `sampleValue`: enum → primer valor, número → `0`, boolean → `false`, `uuid` →
  UUID en cero, fecha → hoy, `string` → `"string"`, y una fila en cada array). Por
  eso se puede disparar *Probar* sin completar nada a mano. No hay auto-selección:
  el endpoint lo elegís vos (un spec de 2400 endpoints no tiene "el primero"
  obvio).

El panel arma la URL final con el `apiBase` del spec + el path (sustituyendo los
`{param}` de ruta) + la query, y colorea el badge por método (rojo solo en
`DELETE`). Los endpoints se agrupan por **tag** con un cupo por grupo (con
*Mostrar más*) para no renderizar miles de filas de una sola vez.

### Slash-commands (`/comando`)

Los comandos son los archivos Markdown de `~/.config/opencode/commands/` (la
carpeta se puede cambiar con la variable `VEGA_COMMANDS_DIR`): el **nombre** es el
archivo sin `.md` y la **descripción** sale del frontmatter (`description:`). El
bridge los lista en `GET /api/commands` (solo nombre y descripción; nunca rutas,
tokens ni URLs).

El compositor del **Chat Principal** (cuando el objetivo NO es Gizmo) y el de las
**proyectos** muestran una **paleta** al escribir `/`: lista los comandos filtrados
por el prefijo, con flechas para navegar, Enter/Tab para elegir y Esc para cerrar.
Elegir uno inserta `/nombre ` y deja el cursor listo para los argumentos. La
lógica es compartida (`CommandPalette.vue` + `useCommandPalette`), así no se
duplica entre ambos compositores.

Cuando un mensaje que llega por `agent:prompt` empieza con un comando conocido,
`processManager.runPrompt` lo ejecuta como comando de OpenCode en vez de mandarlo
como texto:

```
opencode run --agent <agente> --thinking --print-logs --command <nombre> <args>
```

El resto del texto viaja como argumentos del comando (`$ARGUMENTS`). Si el mensaje
empieza con `/` pero el comando no existe, el bridge emite una línea `system`
clara y **no lanza** ningún proceso.

La paleta está disponible en **todos** los objetivos, incluido el chat de Gizmo.
Los comandos son orquestación: un `/comando` enviado desde el chat de Gizmo se
ejecuta en el **Orquestador** (`__main__`) y el panel cambia a ese objetivo para
mostrar la salida. En un proyecto, un `/comando` va por el camino `agent:prompt`
con el agente de ese módulo. El chat de Gizmo (`gizmo:chat`) sigue siendo
conversación simple para el resto de los mensajes.

### Contrato de WebSocket

Todos los frames son JSON con la forma `{ type, payload }`.

**Bridge → Frontend**

| type               | payload                                   | Cuándo se emite                          |
| ------------------ | ----------------------------------------- | ---------------------------------------- |
| `scan:result`      | `{ basePath, projects: [...] }`           | Al terminar un escaneo                   |
| `project:state`    | `{ projectId, status }`                   | Cada cambio de estado de un módulo       |
| `log`              | `{ projectId, stream, line, ts }`         | Cada línea de salida del proceso         |
| `process:exit`     | `{ projectId, code, signal }`             | Al terminar una ejecución                |
| `concurrency:state`| `{ max }`                                 | Al conectar y al cambiar la concurrencia |
| `gizmo:module`     | `{ projectId, state, sessionId?, question?, summary?, error?, taskId?, taskState?, doneTaskIds?, aborted?, model?, variant?, usage?, queuePosition? }` | Cada cambio de estado de un worker de Gizmo, y cada cambio de **tarea** avisado con `[[VEGA_TASK]]` |
| `gizmo:targets`    | `{ targets: [{ projectId, cwd, name, kind, hasPackageJson, hasGit }] }` | Al resolver los módulos elegidos; el frontend carga un proyecto por target |
| `subagent`         | `{ targetId, key, sessionId, description, subagentType, model, status, start, end, output }` | Al ver o actualizar una delegación (tool `task`) de un subagente |
| `error`            | `{ message }`                             | Ante un mensaje o acción inválida        |

`status` es uno de: `idle`, `active`, `gentle-running`, `error`, `stopped`.
`stream` es uno de: `stdout`, `stderr`, `gentle`, `gizmo`, `system`, `thought`,
`debug`.
`system` son mensajes de ciclo de vida del chat de Gizmo (p. ej. *"Arrancando 2
worker(s): ..."*); `debug` son los logs internos de opencode (arranque,
`level=INFO`, `[skill-registry]`) y la consola los oculta por defecto. `thought`
son las líneas de "pensamiento" del agente en el camino NO-JSON de `opencode run`
(razonamiento `+ Thought:` y tool calls `⊙`): el chat (`ChatConversation.vue`) y
la consola (`ConsoleDrawer.vue`) las agrupan en un bloque **colapsable**
("Pensamiento · N líneas", cerrado por defecto) que se muestra SIEMPRE, sin
depender de `showDebug`. El valor `user` es una convención **solo del frontend**
(eco local del mensaje que escribió el usuario): el bridge nunca lo emite.
`state` de Gizmo es uno de: `queued`, `working`, `awaiting`, `done`, `error`.

`subagent` son las delegaciones a subagentes (tool `task`): el bridge emite una
por cada actualización de estado (`running` → `completed`/`error`) y el frontend
hace **upsert por `key`** (el `callID` del tool call, o la sesión del subagente).
`description` es el nombre de la delegación, `subagentType` su tipo (`explore`,
`general`, …), `model` el `{ providerID, modelID }`, `start`/`end` los tiempos en
ms (para calcular la duración) y `output` la respuesta completa del subagente.
`targetId` es el objetivo que corrió el turno (`__gizmo__` o un módulo). Aplica
solo al camino JSON (chat principal y workers de módulo), no al orquestador. El
panel **Subagentes** del menú radial (satélite `fa-robot`) muestra estos datos.

**Frontend → Bridge**

| type              | payload                                   | Qué hace                                   |
| ----------------- | ----------------------------------------- | ------------------------------------------ |
| `process:stop`    | `{ projectId }`                           | Desactiva y mata cualquier ejecución       |
| `agent:prompt`    | `{ projectId, cwd, message, agent?, attachments? }` | Lanza `opencode run` (objetivo + adjuntos) |
| `set:concurrency` | `{ max }`                                 | Cambia el límite de concurrencia (0 = ∞)   |
| `gizmo:work`      | `{ names: [...], cwd }` o `{ targets: [...] }` | Pone a trabajar a Gizmo en varios módulos (por nombre o ya resueltos) |
| `gizmo:chat`      | `{ targetId, cwd, name, message, start?, attachments? }` | Envía un mensaje de chat a Gizmo (continúa la sesión). Con el id de un módulo, le habla a la sesión de ESE módulo |
| `gizmo:answer`    | `{ projectId, answer }`                   | Responde una pregunta y continúa la sesión |
| `gizmo:stop`      | `{ projectId }`                           | Detiene el worker de Gizmo de un módulo    |
| `gizmo:reset`     | `{ targetId }`                            | Empieza una conversación nueva (olvida la sesión de opencode) |
| `gizmo:session`   | `{ targetId, cwd, name?, sessionId }`     | Retoma una sesión de opencode anterior (volver a una conversación) |
| `gizmo:setModel`  | `{ targetId, model, variant }`            | Cambia la IA/variante de un objetivo (validado contra el catálogo; confirma con `gizmo:module` aunque todavía no haya worker) |

`attachments` es un array de `{ name, mime, dataBase64 }` (máximo 3, ~8 MB cada
uno; los más grandes se rechazan con un mensaje `error`). `agent` es opcional.
En `gizmo:chat`, `start: true` sigue disponible para reencuadrar un chat de
módulo con su ruta base. El objetivo `__gizmo__` (chat principal) ya **no**
depende de `start`: corre como orquestador y, en el PRIMER turno de cada sesión
(incluido después de un reset), antepone un arranque de una línea con la ruta
base, el contexto de Gizmo y el protocolo headless; con una sesión abierta manda
solo el texto. Los proyectos de módulo siguen usando el agente `vega-gizmo`.

`projectId` puede ser un proyecto real o un objetivo virtual: `__main__` (la
consola principal / orquestador) o `__gizmo__` (el chat principal, orquestador +
contexto de Gizmo). Los eventos `project:state`, `log` y `process:exit` de esos
objetivos también llegan con su mismo `projectId` (`'__main__'` o `'__gizmo__'`).
Las respuestas del chat principal llegan como `log` con `projectId: '__gizmo__'`
y `stream: "gizmo"`.

### Botón flotante de Gizmo (menú radial)

El botón flotante y arrastrable con el avatar de Gizmo vive en `RadialMenu.vue`
(montado por `App.vue`), junto con los satélites y el panel activo. El arrastre
usa eventos de puntero (mouse y touch); la posición se guarda en `localStorage`
con la clave `vega:gizmoPos` y se restaura al recargar (acotada a la ventana).

- El avatar cambia según el **MODO** del tema: en **claro** usa `gizmo.png` y en
  **oscuro** (cualquier paleta) usa `gizmo-invertido.png`. Lo resuelve
  `RadialMenu.vue` leyendo el `mode` de `useTheme()`, así reacciona al cambiar el
  tema sin recargar. Es solo por modo, no por paleta.

- Sobre el botón se muestra una **insignia** con el **total de tareas
  pendientes** (suma de los entornos, `PENDING` + `FAILED_TESTING`). Se pinta roja
  **solo si hay alguna en `FAILED_TESTING`**; si no, `navy` (regla de la paleta:
  el rojo es para el fallo). Con 0 tareas, la insignia no se muestra.
- El total se refresca con un **sondeo cada 5 minutos** (ajustable con
  `localStorage['vega:taskPollMs']`, en ms) contra `GET /api/gizmo/tasks`, así el
  número sube o baja según cambien las tareas. El componente recibe la función
  `fetchTasks` desde `App.vue` (es `fetchGizmoTasks` de `useBridge.js`).
- Cuando aparece una **tarea nueva** o **vuelve una devuelta**, sale un **aviso
  efímero estilo globo de cómic** pegado al botón, por ejemplo *"Tarea nueva en
  APP: CRM"* o *"Tarea devuelta en APP: Movilnet-Seller"*. Es **solo estético y
  no interactivo** (`pointer-events-none`), dura unos **5 segundos** y se va
  solo. El primer sondeo de cada sesión solo fija la **línea base**: no avisa de
  lo que ya existía.
- Un **click sin arrastre** abre/cierra el menú radial y su panel. Cerrar/abrir no
  reinicia la sesión. El desglose de tareas vive en el panel Módulos; Gizmo lo
  muestra, además, en la propia conversación.

**Resolución de tokens (env o store, sin default commiteado).** Por entorno, el
bridge resuelve el token en dos capas, de mayor a menor prioridad:

1. variable de entorno `GIZMO_APP_TOKEN` (override de ops);
2. store local `bridge/data/gizmo-tokens.json` (**gitignored**): el token vivo,
   que se reemplaza desde la UI.

Si no hay token en ninguna de las dos, ese entorno se reporta como
`Configuración incompleta`. **Ya no hay token por defecto commiteado** en
`agents/gizmo.md`.

El archivo del agente se lee en runtime (ruta en `GIZMO_AGENT_FILE`, por defecto
el `agents/gizmo.md` del repo) para extraer las dos URLs de tareas. Los
**valores** de los tokens y las **URLs de tareas** nunca llegan al navegador: el
bridge consulta las APIs y envía al frontend solo el resumen agregado. El token
vivo queda en el store local gitignored. El **correo de quien creó cada tarea**
sí se muestra en el panel Módulos del navegador, porque forma parte de ese
resumen. Si a un entorno le falta configuración, ese entorno se reporta con
`ok: false` y un `error`, y el otro entorno sigue funcionando.

Cuando un entorno devuelve **401/403**, el panel **Módulos** ofrece
**Reemplazar token** (`GizmoTokenModal.vue`, abierto desde `GizmoTaskPicker.vue`):
se pega el token nuevo, el bridge lo **valida** contra la API y, si responde OK,
lo persiste en el store y lo inyecta en los procesos hijos —sin reiniciar el
bridge—. El modal se abre solo, una vez por montaje, ante un error de
autenticación, y también desde el botón manual.

### Módulos sin tareas (abrir proyectos desde el html)

El panel **Módulos** tiene un apartado *Módulos sin tareas* que escanea la ruta
base (`C:\projects`) con `POST /api/scan` y lista los proyectos detectados.
El usuario selecciona uno o varios y con *Abrir (N) proyectos* se cargan como
módulos en la grilla (un proyecto por módulo). No arranca workers de Gizmo ni
busca tareas: el proyecto habla con la sesión de Gizmo de ESE módulo cuando
recibís un prompt. Los proyectos **ya cargados** o **elegidos en el apartado de
tareas** aparecen deshabilitados (bloqueo de duplicados, ver arriba).

### Monitoreo de consumo y elección de IA (modelo/variante)

Cada proyecto (y el chat de Gizmo) puede usar una **IA distinta al mismo tiempo**.
El selector de IA (modelo + variante) está en la cabecera de cada proyecto y del
chat principal (objetivo Gizmo): busca en el catálogo (`GET /api/models`, leído de
`~/.gentle-ai/cache/model-variants.json`) y manda `gizmo:setModel`. El catálogo se
filtra por provider (`VEGA_MODELS_PROVIDERS`, por defecto **`opencode-go`**) y el
endpoint también devuelve `defaultModel` (la IA configurada en gentle-ai, que el
selector preselecciona). El bridge valida contra el catálogo, persiste la
elección por objetivo (`bridge/data/module-models.json`, **no versionado**) y la
aplica al próximo turno **embebida en el valor de `--model`**:
`--model provider/model#variante`. En opencode v2 la variante **NO** es un flag
propio (`--variant` no existe y el proceso muere con *Unrecognized flag*); por eso
el bridge arma el valor con `buildModelArg()` (`bridge/src/gizmoManager.js`) y no
pasa nunca un `--variant`. Sin variante elegida, `--model` va solo (usa el default
del modelo). Cubierto por `npm --prefix bridge run test:gizmo-model`.

La elección se **confirma al instante**, aunque ese objetivo todavía no tenga un
worker: los workers nacen en el primer turno, así que antes el bridge guardaba la
elección sin avisar y el selector seguía mostrando la IA por defecto (parecía
que *Aplicar* no hacía nada). Ahora el bridge emite `gizmo:module` con `model` y
`variant` —o `null` al volver al default, para que el cliente limpie el valor
viejo— y el próximo turno ya arranca con la elección guardada. Al cargar,
`GET /api/models` devuelve también `choices` (las elecciones guardadas por
objetivo) y `App.vue` las siembra en los objetivos visibles, así al recargar el
selector muestra lo elegido y no el default. Si la elección no
es válida contra el catálogo, en vez de fallar en silencio deja una línea
`system` visible en esa consola (`⚠ No se pudo cambiar la IA: …`). Cubierto por
`npm --prefix bridge run test:gizmo-set-model`.

El panel **Monitoreo de Consumo** (menú radial) muestra, por proyecto activo, el
modelo, la variante, los tokens usados y el costo. Sale del estado que ya difunde
`gizmo:module` (`model`, `variant`, `usage`). El objetivo `__main__` (orquestador)
no usa Gizmo, así que no aparece.

### Trabajar tareas (Gizmo en paralelo, elegido desde el chat)

La elección de módulos vive en el panel **Módulos**. Al abrirlo, el frontend
muestra las tareas pendientes **agrupadas por entorno** (hoy solo `APP`): el mismo
módulo aparece una vez por cada entorno donde tenga tareas. Por módulo
se lista una **tabla compacta** con `#id`, el estado (`PENDING` / `FAILED_TESTING`),
el correo de quien la creó y la fecha. El usuario **selecciona módulos** en las
secciones y presiona *Trabajar (N)*; el frontend manda `gizmo:work { names, cwd }`
con los nombres elegidos y el bridge hace el resto.

- Cada módulo del panel se puede **comprimir y expandir** con el caret de la
  izquierda de su fila, y hay un **Comprimir todo / Expandir todo** en la cabecera
  del entorno para hacerlo de una sola vez. La tabla de tareas de un módulo
  comprimido **no se renderiza** (con varios módulos de 20 tareas eso es la
  diferencia entre scrollear y no). Por defecto los módulos arrancan
  **comprimidos**: el panel abre compacto (nombre, cantidad y marca de prueba
  fallida) y se despliega lo que hace falta; la selección para *Trabajar (N)* vive
  en la fila del módulo, así que no hace falta desplegar para elegir. El estado se
  guarda en `localStorage['vega:openModules']` porque el panel se **desmonta** al
  cerrarlo: en memoria se perdería en cada cierre. El caret es un botón **aparte**
  de la fila: la fila ya es un botón de selección y un `<button>` dentro de otro no
  es HTML válido.
- El bridge **resuelve cada nombre contra las carpetas reales** que hay bajo la
  ruta base (match normalizado: `MOVILNET-SELLER` matchea `movilnet-seller`). Si
  un nombre no coincide con ninguna carpeta, lo avisa por el chat y **no inventa
  una ruta**.
- Resueltos los targets, el bridge emite `gizmo:targets`; el frontend **carga
  un proyecto por módulo**, así los procesos corren **en paralelo** y ves cada uno
  en su tarjeta. `gizmoManager.js` mantiene **un worker por módulo** con su
  máquina de estados.
- El bridge consulta las tareas **una sola vez** (`fetchGizmoTasksDetailed`) y le
  **siembra a cada worker las de SU módulo** en la instrucción inicial, con un
  "NO vuelvas a buscar tareas": cada worker arranca sabiendo qué hacer y **no
  repite** el proceso de búsqueda. Si la consulta falla, el worker las busca por
  su cuenta.
- Además, el primer turno (`start: true`) le pasa a Gizmo la ruta base para que
  consulte y **resuma** las tareas. Si el usuario responde por texto, Gizmo puede
  cerrar el turno con `[[VEGA_WORK]] <carpetas separadas por coma> [[/VEGA_WORK]]`
  y el bridge arranca los workers igual (mismo camino de resolución).
- El progreso de cada módulo aparece como **tarjetas del tablero Kanban** en el panel
  **Gestor de tareas** (una tarjeta por tarea de Acme, con las preguntas y su
  caja de respuesta) y como líneas en la consola del módulo (stream `gizmo`). Los
  estados se muestran en español.
- La tabla del panel **Módulos** traduce las etiquetas crudas: `PENDING` →
  *Pendiente*, `FAILED_TESTING` → *Prueba fallida*, `BUG` → *Error*, `NEW` →
  *Nuevo*, `IMPROVEMENT` → *Mejora* (`frontend/src/utils/taskLabels.js`, con tests
  en `frontend/scripts/task-labels.test.js`). Un valor que **no** esté en el mapa se
  muestra **crudo** (tal como lo manda la API): por eso, cuando aparece un estado o
  un tipo nuevo, hay que **agregarlo al mapa** en vez de esperar que se traduzca
  solo. La línea `Arrancando …` del chat
  lista cada módulo con los ids de sus tareas (`#4547`).

**Máquina de estados del worker**

| Estado     | Etiqueta en el panel    | Significado                                            |
| ---------- | ----------------------- | ------------------------------------------------------ |
| `queued`   | En cola                 | El worker se creó y el primer turno está por arrancar. |
| `working`  | Trabajando              | Hay un turno `opencode run` en ejecución.              |
| `awaiting` | Esperando tu decisión   | El turno pidió una decisión (marcador de pregunta).    |
| `done`     | Listo                   | El módulo terminó (marcador de fin o turno sin más).   |
| `error`    | Error                   | El proceso falló o no se pudo lanzar.                  |

**Un turno = un proceso.** `opencode run` es headless: el agente no puede
preguntar y esperar dentro del mismo proceso, y no existe la herramienta
`question`. Por eso cada turno se lanza como un proceso aparte:

```
opencode run --agent vega-gizmo --format json [--session <id>] "<mensaje>"
```

`gizmoManager.js` lee la salida **JSONL** (un objeto JSON por línea), captura el
`sessionID` la primera vez que aparece y toma el texto del turno desde
`part.text`. Las partes `reasoning` y `tool` se emiten con el stream `thought`
(razonamiento `+ Thought: …` y tool calls `⊙ <tool> · <status>`), que el chat
agrupa en el bloque colapsable **"Pensamiento"**; una tool que falla agrega
además una línea **visible** `system` (`⚠ Herramienta … falló: …`). Las líneas
que no parsean se reenvían como log.

**Errores visibles del turno.** Un turno nunca termina en silencio: si el
proceso sale con código no-cero, si no pudo lanzarse (spawn/`error` del child),
si termina **sin texto ni marcador** (`question`/`done`/`work`), o si el objetivo
está ocupado (`Gizmo is busy`), el bridge deja el estado `error` y emite una
línea `system` **visible** en el chat (p. ej. `⚠ El modelo terminó sin responder.
Revisá la sesión o reintentá.`).

**Protocolo de marcadores (relay por Vega).** Como no hay interfaz interactiva,
Gizmo cierra cada turno con uno de estos bloques de texto:

- `[[VEGA_QUESTION]] ... [[/VEGA_QUESTION]]` → necesita una decisión. El bridge
  deja el worker en `awaiting`. En la conversación, la pregunta se muestra con
  sus opciones numeradas como **opciones seleccionables**: se elige una (la del
  tipo "otra respuesta" abre un campo de texto) y se confirma con **Enviar**. Al
  enviar, el bloque de pregunta desaparece, la respuesta queda en el historial
  como mensaje del usuario y el bridge relanza el turno con **la misma sesión**
  (`--session <id>`).
- `[[VEGA_DONE]] ... [[/VEGA_DONE]]` → terminó el módulo. El bridge deja el
  worker en `done` y el panel **Gestor de tareas** muestra el resumen.
- `[[VEGA_TASK]] #<id> working [[/VEGA_TASK]]` y
  `[[VEGA_TASK]] #<id> done [[/VEGA_TASK]]` → la **tarea puntual** que el worker
  empezó o terminó. Son para el tablero Kanban y se emiten **apenas ocurre**, no
  al final del turno: `#scanTaskMarkers` (`gizmoManager.js`) los interpreta en
  vivo, mientras el texto del turno llega. El bridge actualiza la tarea activa
  del worker, deja una línea `system` visible (`▶ Tarea #4547 en curso.`) y emite
  `gizmo:module` con `taskId` / `taskState` / `doneTaskIds`.
- `[[VEGA_WORK]] ... [[/VEGA_WORK]]` (solo el chat de Gizmo) → arrancá workers
  para esos módulos. El bridge resuelve los nombres contra la ruta base y lanza
  un worker por módulo; también emite una línea `system` en el chat.

Las líneas que contienen un marcador `[[VEGA_...]]` **no se muestran** en la
conversación: son protocolo, no charla.

**El tablero y el marcador.** El panel **Gestor de tareas** es un tablero Kanban
cuyas tarjetas son las **tareas de Acme** (traídas con `fetchTasks`, el mismo
`GET /api/gizmo/tasks` que usa el panel Módulos), no los módulos. Cada tarjeta
muestra la descripción, el módulo (con su entorno, hoy solo `APP`) y su estado
(`Pendiente` / `Prueba fallida`), y su columna sale del estado del worker de su
módulo: la tarea que el worker avisó con `working` va a *En curso* (o a
*Esperando decisión* si el worker está `awaiting`), las que avisó con `done` van a
*Lista*, y el resto queda en *Pendiente* / *Prueba fallida* según su estado. Una
columna **Error** aparece solo si hay algún worker en `error`.

**Color de las columnas.** Cada columna va **pintada entera** (fondo + cabecera +
borde) con el color de la **paleta ACTIVA**. **Las tarjetas NO se pintan**: siguen
con su superficie (`bg-white`), que es lo que mantiene legible la descripción; el
color identifica la columna, no el contenido.

Los tokens son una rampa (`night → navy → mid → steel → sky → ice → mist`), así que
el tablero se lee como un degradado de "sin empezar" a "terminado" — *En curso* usa
`steel` (el acento real) y *Lista* el más cargado. **Solo la columna *Error* sale de
la paleta**: ahí el fallo es del sistema, no de una tarea, y el rojo es la regla del
proyecto para eso; es la única que **no cambia** de color al cambiar de tema.
*Prueba fallida* **no va en rojo**: es una tarea PENDIENTE que volvió de testing, no
un fallo del sistema, y pintarla de rojo la hacía gritar más que el resto del
tablero. Comparte el tono de *Pendiente*, así que la diferencia entre una tarea
`PENDING` y una `FAILED_TESTING` queda en el **badge de la tarjeta**, que es lo único
que las distingue de un vistazo.

El mecanismo vive en `style.css` (`.vg-tone-*`) y el mapa en `COLUMN_TONES`
(`TaskManagerPanel.vue`). **Dos trampas que costaron encontrar** y que hay que
respetar al tocar esto:

1. **No usar utilidades con opacidad** (`bg-steel/30`). Tailwind resuelve el
   modificador en BUILD TIME contra el valor estático del tema y lo hornea como
   `#5483b34d` — el color de la paleta **BASE**. La columna queda con el color de la
   paleta base y **no cambia al cambiar de paleta**. (Es un problema que ya tiene
   todo el proyecto: `bg-ice/40` compila a `#c1e8ff66`.)
2. **`color-mix()` tampoco sirve**: el pipeline de CSS lo colapsa a `var(--vg-tone)`
   y **se come la opacidad**, así que la columna saldría **sólida**. Por eso el
   tinte se pinta con una **capa** (`::before` + `opacity`), que solo usa
   propiedades básicas y sobrevive cualquier minificado. La capa vive en el
   elemento que **no scrollea** (la columna), así cubre todo el alto aunque la lista
   de tarjetas scrollee.

El color del texto va aparte y depende del tono: en modo oscuro `text-night` se
remapea a texto CLARO (`style.css:215`), así que sobre el rojo claro hace falta su
par `bg-red-*` + `text-red-700`, que tiene contraste propio en los dos modos.

Una tarea está **en curso solo si su worker está ACTIVO** (`queued`, `working` o
`awaiting`). No alcanza con que el worker tenga el `taskId` puesto: `stop()` deja el
worker en `done` sin limpiarlo, así que sin esa guarda la tarjeta quedaría pegada
en *En curso* para siempre. Si el worker no está activo, la tarea vuelve a su
columna por estado (no se terminó, sigue pendiente).

En *Lista* conviven dos cosas: las **tareas** que el agente reportó `done` (quedan,
no se borran) y una tarjeta de **módulo** con su resumen y *Pasar a otro*. Esa
tarjeta distingue **Terminó** de **Detenido por vos** con el campo `aborted` del
payload: un turno que detuviste y uno que terminó sin emitir `[[VEGA_DONE]]`
quedan los DOS en `done` **sin resumen**, así que el resumen no alcanza para
distinguirlos.

Como el bridge no persiste las tareas del módulo (`#collectTasksByModule` las
pasa a `#buildInstruction` y las descarta), **si el agente no emite el marcador el
tablero no puede saber qué tarea puntual hace**: en ese caso muestra una tarjeta
de módulo con `tarea sin identificar` en lugar de inventar una. La asignación de
tarjetas a columnas **nunca** se infiere de texto libre.

Así se conserva la regla de "preguntar antes de hacer": el relay (pregunta →
respuesta → misma sesión) mantiene viva la conversación aunque cada turno sea un
proceso distinto.

Gizmo mantiene **todas** sus reglas al trabajar así: respeta el `AGENTS.md` de
cada módulo, prioriza las tareas `FAILED_TESTING`, pide permiso antes de tocar
archivos sensibles, sube la versión del `package.json` cuando corresponde,
trabaja **una tarea a la vez** y **nunca** hace commit ni push. Vega tampoco
commitea.

**Permisos de archivos fuera del módulo (`external_directory`).** Un worker de
módulo corre con `cwd` = la carpeta de su módulo (`C:\projects\<módulo>`), así
que para opencode cualquier path fuera de ahí (por ejemplo leer un proyecto
hermano bajo `C:\projects`) es un `external_directory`. En modo headless
(`opencode run --format json`) ese pedido no se puede responder y se
**auto-rechaza**, por eso `agents/gizmo.md` declara en su `permission` un
allow-list `external_directory: 'C:/projects/**': allow`. opencode normaliza
`\` a `/` tanto en el patrón como en el path del target, así que van con barras
`/`. Con esto el worker puede leer/escribir bajo la ruta base sin prompt;
cualquier ruta **fuera** de `C:\projects` sigue bloqueada. Las reglas de
`edit`/`bash` no cambian (`git commit/push/rebase/reset` siguen denegados;
`Gruntfile`/`callservices`/`index` siguen en `ask`).

**Ojo con el alcance: el permiso NO acota a un módulo.** El allow-list es
deliberadamente amplio (lo necesitan la carpeta de candidatos `_gizmo` del modo
voluntad y el caso "Dev pide revisar otro módulo"), y además el permiso de
`grep` se controla por **patrón, no por path**: no hay forma de expresar "solo mi
módulo" en `permission`. Por eso el alcance real lo fija una **regla
conversacional** en `agents/gizmo.md` (*Alcance de trabajo: UN módulo a la
vez*): buscar siempre dentro de la carpeta del módulo elegido, acotando con
`path` + `include`, y leer un módulo ajeno **solo** si Dev lo nombra. El motivo
duro es el timeout: `grep`/`glob` de OpenCode cortan a los **30 segundos**
(`Search timed out after 30 seconds`), y `C:\projects` tiene ~20.000 archivos
(`project-client` solo, ~6.000), así que un barrido de la raíz falla siempre.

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

La **Consola** (`frontend/src/components/MainConsole.vue`) es el contenido del
**panel flotante** que abre el botón de Gizmo (ya no está anclada al pie). Muestra
la **conversación/estado del objetivo seleccionado** y su **default es Gizmo**
(`__gizmo__`), no el orquestador. Desde ahí se escribe (o pega) una instrucción y
se elige un **objetivo** (el selector sigue disponible):

- **Orquestador (gentle-ai)** — valor `__main__`. Es un objetivo *virtual*: corre
  `opencode run` en el `cwd` del workspace con el agente `gentle-orchestrator`,
  NO ocupa un lugar de concurrencia ni necesita activación manual. Su salida
  llega con `projectId: '__main__'` y se muestra en el panel del orquestador.
- **Principal (orquestador + Gizmo)** — valor `__gizmo__`. Es el *chat principal*
  de Vega, mostrado como una **conversación estilo WhatsApp** (Gizmo a la
  izquierda, vos a la derecha). Corre como el orquestador (`opencode run --agent
  gentle-orchestrator`, sobreescribible con `VEGA_MAIN_CHAT_AGENT`) con el
  **contexto de Gizmo inyectado** en el primer turno de la sesión. Funciona como
  una conversación real: cada mensaje es **un turno** headless y el siguiente
  **continúa la misma sesión** con `--session <id>`; con la sesión ya abierta
  **no** se reinyecta el arranque. En ese primer turno el bridge le pasa la
  **ruta base**, el contexto de Gizmo (los módulos son apps Angular 2 beta, cada
  uno con su `AGENTS.md`; pedir permiso antes de Gruntfile/callservices/index;
  subir la versión del `package.json` antes de cada cambio salvo que ya haya una
  pendiente; una tarea a la vez; NUNCA `git add/commit/push/rebase/reset --hard`
  sin pedido explícito), el protocolo headless de marcadores y un resumen
  best-effort de tareas (por entorno y módulo). Su salida llega con
  `projectId: '__gizmo__'` (los textos con stream `gizmo`, el ciclo de vida con
  `system`). Como `__main__`, es virtual: no ocupa concurrencia ni necesita
  activación manual. Acepta **adjuntos (imágenes)**: el bridge los escribe a
  temporales y los pasa al proceso con `--file`, y la conversación muestra la
  miniatura del mensaje enviado.
- **Un módulo** — corre en la carpeta del módulo con el agente
  `gentle-ai-worker` y su salida se ve en la consola de ese módulo.

Cambios de objetivo: con el `<select>` o con **Tab** (mientras el textarea tiene
el foco, se evita el cambio de foco del navegador). **Enter** envía;
**Shift+Enter** inserta un salto de línea.

**Compositor con auto-crecimiento.** El campo multilínea **crece con el texto**
hasta ~5 líneas (112px a `leading-5`) y recién ahí scrollea; al enviar vuelve a
su altura base. Aplica tanto a la consola principal como a la barra de comando
de cada proyecto (`CommandInput.vue`).

**Adjuntos (imágenes):** se pueden pegar desde el portapapeles (`paste`) o elegir
con el botón *Adjuntar* (`accept="image/*"`). Se envían como
`{ name, mime, dataBase64 }` (base64 sin el prefijo `data:`), máximo 3 y ~8 MB
cada uno. El bridge los escribe en archivos temporales bajo
`os.tmpdir()/vega-dashboard/` con nombre único y los pasa al proceso con
`--file <ruta absoluta>`. Los temporales se borran (best-effort) al terminar la
ejecución.

**Textos largos.** Si el texto supera ~6000 caracteres, el compositor lo
**avisa** y el envío es seguro: los mensajes que superan ese largo (o que no
entrarían en la línea de comandos de Windows) viajan por **stdin**, que
`opencode run` lee completo cuando no es una TTY; ya no existe el error "La
línea de comandos es demasiado larga". Además, el botón **Agregar texto**
(`fa-file-lines`, junto al clip) abre un modal para pegar una respuesta larga
(por ejemplo un JSON) con acciones **Formatear JSON** y **Minificar JSON**; el
texto se agrega al final del mensaje. La lógica vive en `LongTextModal.vue` y
el umbral espeja `STDIN_MESSAGE_CHARS` del bridge.

**Selección de agente** (en `processManager.runPrompt`), por orden de prioridad:

1. El `agent` explícito que venga en el payload.
2. La variable de entorno del objetivo: `VEGA_MAIN_AGENT` para `__main__` y
   `VEGA_PROJECT_AGENT` para proyectos reales.
3. El valor por defecto: `gentle-orchestrator` para `__main__`,
   `gentle-ai-worker` para proyectos.

El objetivo `__gizmo__` **no** pasa por `processManager.runPrompt`: el chat lo
atiende `gizmoManager.chat`, que elige el agente **por worker**:
`gentle-orchestrator` para `__gizmo__` (chat principal) y `vega-gizmo` para los
proyectos de módulo (sobreescribibles con `VEGA_MAIN_CHAT_AGENT` / `VEGA_GIZMO_AGENT`).

El `cwd` de la consola principal es la **raíz del workspace** (por defecto, la
última ruta base escaneada); para un proyecto, es la ruta de ese proyecto.

La **ruta base por defecto** a escanear es siempre `C:\projects`, porque ahí
viven las apps servidas por nginx.

## 6. Tareas comunes

- **Agregar un componente de UI**: crear `frontend/src/components/MiComponente.vue`,
  importarlo donde se use y pasarle props/eventos. Mantener el nombre en inglés
  y los textos visibles en español.
- **Agregar un mensaje WebSocket**: agregar el `case` en `bridge/src/wsHub.js`
  (lado bridge) y el `case` correspondiente en `frontend/src/composables/useBridge.js`
  (lado frontend).
- **¿Dónde vive la detección de proyectos?** En `bridge/src/scanner.js`
  (lista `PROJECT_MARKERS`).
- **¿Cómo funciona la concurrencia?** Se ajusta con el **selector de concurrencia**
  del panel **Módulos** (o con `MAX_CONCURRENCY` al arrancar el bridge). No hay
  botón de activación: al cargar un módulo queda disponible y el bridge lo activa
  automáticamente cuando recibe un prompt. Un limitador COMPARTIDO
  (`bridge/src/runLimiter.js`) acota el TOTAL de procesos `opencode` a la vez
  (módulos y turnos de Gizmo juntos). El tope por defecto es **1**; los prompts
  que lo superan ESPERAN en una cola **FIFO** y arrancan solos cuando se libera
  un cupo (aviso `system` *"En espera de cupo…"* en la consola del módulo). No se
  rechaza ningún módulo por capacidad. Se configura al arrancar el bridge con la
  variable de entorno `MAX_CONCURRENCY`: `0` = **sin límite**, y un valor
  ausente, vacío o inválido cae a `1` (no quita el tope en silencio).
- **Tope de workers de Gizmo**: los turnos de trabajo de Gizmo usan el MISMO
  limitador, así que nunca corren más de `N` procesos a la vez. Los workers que
  no consiguen cupo quedan en el estado existente `queued` (*"En cola"*) y pasan
  a `working` solos cuando un turno termina.
- **¿Dónde se lanza OpenCode?** En `processManager.runPrompt`, que usa
  `spawnCommand` para arrancar `opencode run`.
- **¿Cambiaste la UI?** Volvé a compilar (`npm run build:frontend`): el modo
  liviano sirve `frontend/dist`, que es estático. Si no recompilás, ves la
  versión vieja. Ver la **sección 10** (modo liviano y mantenimiento).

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
- **Saltos de línea en Windows**: `cmd.exe /c` corta el comando en el primer
  salto de línea, así que un argumento multilínea (por ejemplo un prompt pegado
  en la consola) llegaba truncado. `spawnCommand.js` **normaliza los saltos de
  línea del argumento a espacios** (`normalizeWindowsArg`) antes de armar la
  línea de comando. Esto también arregla los turnos de chat de Gizmo.
- **"La línea de comandos es demasiado larga."**: era el tope de `cmd.exe`
  (~8191 caracteres). Ya no debería aparecer: los mensajes largos viajan por
  stdin (ver *Textos largos*). Si igual lo ves, reiniciá el bridge para tomar el
  código nuevo.
- **No se ve la respuesta de OpenCode**: revisá la consola del módulo. Si
  aparece `[spawn error]`, probablemente `opencode` no está en el PATH.
- **OpenCode se queda "trabajando" y nunca responde**: `opencode run` NO lee
  `stdin`, pero si lo dejamos abierto (es un pipe) queda esperando entrada para
  siempre. `spawnCommand.js` **cierra el stdin del hijo** (`child.stdin.end()`)
  antes de devolverlo. Sin esto, todo turno se colgaba en `working` y el chat de
  Gizmo respondía *"Gizmo is busy on this target"*.
- **El botón *stop* no mataba nada**: `opencode` corre como NIETO de `cmd.exe`
  (ver arriba), así que `child.kill()` mataba solo el `cmd.exe` y dejaba el
  `opencode` **huérfano** trabajando (y el cupo liberado). `spawnCommand.js`
  expone **`killProcessTree()`**, que en Windows usa `taskkill /pid <pid> /T /F`
  para matar el **árbol** completo. Lo usan `gizmoManager.stop()` y
  `processManager.stop()`.
- **Veo la interfaz vieja en el modo liviano**: el bridge sirve `frontend/dist`
  (estático). Recompilá con `npm run build:frontend` y recargá. En desarrollo
  (`npm run dev:frontend`) no hace falta, pero en modo liviano sí.
- **Un módulo queda "En espera de cupo…"**: hay `MAX_CONCURRENCY` procesos
  corriendo a la vez (default 1). Esperá a que termine alguno o subí
  `MAX_CONCURRENCY` (0 = ilimitado). No es un error: es la cola FIFO.

## 8. Convenciones para contribuir

- **Comentarios**: cada archivo abre con un bloque que dice su
  responsabilidad. Comentá bloques e intención, no líneas triviales.
- **Estructura simple y plana**: evitá abstracciones "ingeniosas". Un archivo,
  una responsabilidad clara.
- **Nombres en inglés, textos en español** (ver sección 3).
- **No rompas el contrato**: si cambiás un `type` de WebSocket, actualizá el
  bridge, `useBridge.js` y esta documentación.
- **Modo liviano obligatorio**: todo cambio debe funcionar y ser óptimo en el
  modo liviano (`npm start`), no solo en el Vite dev. Ver la **sección 10**.

## 9. Reglas de Git (IMPORTANTE)

- **Nunca ejecutes `git add` ni `git commit` sin que el usuario lo pida
  explícitamente.** Podés inspeccionar el estado (`git status`, `git diff`,
  `git log`) libremente, pero preparar el índice o crear un commit es una
  decisión del usuario. Si creés que corresponde commitear, propónlo y esperá
  su confirmación.
- **Ruta base por defecto**: la carpeta a escanear por defecto es siempre
  `C:\projects`, porque ahí viven las apps servidas por nginx.

## 10. Modo liviano: arquitectura, alcance y mantenimiento

Sección de **lectura obligatoria** antes de cualquier cambio. Define por qué
existe el modo liviano, qué piezas lo componen y las reglas para que siga
funcionando óptimo en máquinas de bajos recursos (ej. Intel Celeron / 12 GB).

### 10.1 Qué es y cómo se entra

Vega tiene **dos modos de ejecución**:

| Modo | Comando | Procesos | Para qué |
| ---- | ------- | -------- | -------- |
| **Liviano / producción** | `npm start` (o doble clic en `start-vega.cmd`) | **1** (el bridge sirviendo `frontend/dist`) | Uso diario, sobre todo en máquinas lentas |
| **Desarrollo** | `npm run dev:bridge` + `npm run dev:frontend` | 2 (bridge + Vite) | Programar con HMR |

Flujo del modo liviano:

```bash
npm run install:all        # una sola vez
npm run setup:gizmo        # opcional: fuerza la sincronización del agente Gizmo
npm run build:frontend     # genera frontend/dist (obligatorio antes de servir)
npm start                  # bridge en http://localhost:8787 sirviendo la UI
```

`npm run setup:gizmo` es **opcional**: el bridge auto-sincroniza el agente
Gizmo (`vega-gizmo.md`) al arrancar. `start-vega.cmd` hace lo mismo pero **de un
click**: si falta `frontend/dist` lo compila, arranca el bridge y abre el
navegador. En modo liviano la UI y el WebSocket comparten **el mismo origen**
(`http://localhost:8787`), así que no hay CORS ni puerto de Vite. El puerto se
cambia con `PORT`.

### 10.2 Piezas del modo liviano (qué se cambió y por qué)

| Archivo | Rol en el modo liviano |
| ------- | ---------------------- |
| `bridge/src/runLimiter.js` | **Limitador compartido FIFO** de ejecuciones `opencode`. Acota el TOTAL de procesos simultáneos (módulos + workers de Gizmo). `max=0` = ilimitado. |
| `bridge/src/processManager.js` | **Cola de ejecución de módulos**: activar un módulo ya no rechaza por cupo; el prompt encola y arranca solo al liberarse un cupo (aviso `system` *"En espera de cupo…"*). |
| `bridge/src/gizmoManager.js` | Los turnos de Gizmo piden cupo al **mismo** limitador; los que no consiguen quedan en `queued` ("En cola") y arrancan solos. |
| `bridge/src/wsHub.js` | **Batching de logs** (~50 ms FIFO) y **verifyClient de origen local** en el handshake del WebSocket. |
| `bridge/server.js` | Sirve **`frontend/dist` + fallback SPA** (sin tapar `/api` ni `/ws`); **escucha en loopback (`HOST`)**; **CORS restringido** a orígenes locales; `MAX_CONCURRENCY` con parse NaN-safe; inyecta el limitador en ambos managers. |
| `frontend/src/composables/useBridge.js` | Origen del bridge según modo; historial de logs **completo** (tope opcional con `localStorage['vega:maxLogLines']`, `0`/ausente = sin tope); batching de logs entrantes. |
| `frontend/src/utils/scrollMemory.js` | Lógica **pura** del scroll de las consolas: recuerda por objetivo dónde lo dejó el usuario (distancia al fondo), para no moverle la vista y restaurarla al remontar. |
| `frontend/src/main.js` | **Font Awesome Solid-only** (menos CSS/fuentes). |
| `bridge/src/gizmoTokens.js` | Store local del token vivo de Gizmo (gitignored) y sincronización a `process.env`. |
| `bridge/src/gizmoAgent.js` | Sincroniza `agents/gizmo.md` como `~/.config/opencode/agent/vega-gizmo.md` (idempotente; nunca lanza). El bridge lo llama al arrancar. |
| `scripts/setup-gizmo.mjs` | Delega en `syncGizmoAgent()` para forzar la sincronización del agente sin levantar el bridge. |
| `package.json` | Scripts `start` y `setup:gizmo`. |
| `start-vega.cmd` | Lanzador de un click (compila si falta y arranca; el bridge auto-sincroniza el agente). |

### 10.3 Reglas de concurrencia (críticas)

- Hay **un único cupo compartido**; el default es **1** proceso `opencode`
  simultáneo. Se cambia **en vivo** con el selector de concurrencia del panel
  **Módulos** (1 / 2 / 3 / ∞) o con `MAX_CONCURRENCY` al arrancar (`0` = sin
  límite; ausente, vacío o inválido = 1).
- **Ningún módulo se rechaza por capacidad**: se encola. El único rechazo válido
  es "este proyecto ya tiene una ejecución en curso".
- **Todo proceso `opencode` nuevo DEBE pasar por `runLimiter`.** Si agregás un
  camino que spawnee `opencode` (como hizo `gizmoManager`), pedí cupo con
  `limiter.enqueue(...)` y liberá con `limiter.release()` en el exit.
- El objetivo virtual `__main__` (orquestador) **no** consume cupo: queda fuera
  del limitador para poder gestionar la cola.

### 10.4 Reglas de logs y render

- El historial por proyecto **no se recorta** por defecto: la conversación
  completa se conserva (así podés releerla de punta a punta). El tope es
  **opcional** con `localStorage['vega:maxLogLines']` (entero > 0); `0`, ausente
  o inválido = sin tope.
- **Scroll de las consolas** (`ChatConversation.vue` y `ConsoleDrawer.vue`): por
  defecto se muestran los ÚLTIMOS mensajes (pegadas al fondo). Si el usuario
  scrollea, su posición **se respeta** (los mensajes nuevos no le mueven la
  vista) y se **recuerda por objetivo** (`scrollMemory.js`), así vuelve donde la
  dejó al minimizar/expandir consolas o cambiar de panel. El umbral de "pegado al
  fondo" es `BOTTOM_THRESHOLD` (32 px).
- Los logs se **batchean a ~50 ms** en ambos lados. El shape exacto
  `{ type:'log', payload:{ projectId, stream, line, ts } }` y el orden
  log-vs-log se preservan.
- `debug` sigue llegando y se muestra; la consola lo oculta por defecto.
- El stream `thought` (razonamiento `+ Thought:` y tool calls `⊙`) se agrupa en
  corridas contiguas y se renderiza en el bloque **colapsable** "Pensamiento"
  (`ThoughtBlock.vue`) en el chat y en la consola oscura. Sigue pasando por el
  batching y el shape del `log`; no cambia el contrato.
- No agregues re-renders O(N) por línea: una ráfaga debe colapsar en **un** update.

### 10.5 Reglas de iconos (Font Awesome)

- Se importa **solo la familia Solid** (`fontawesome.min.css` + `solid.min.css`).
- Si necesitás un ícono `fa-regular` o `fa-brands`, **ampliá la importación** y
  recompilá; hasta entonces esos íconos no renderizan.

### 10.6 Contrato de mantenimiento (REGLA DE ORO)

> **De ahora en adelante, TODO cambio debe funcionar y ser óptimo en el modo
> liviano, no solo en el Vite dev.**

Checklist obligatorio para cualquier cambio futuro:

1. **Compilá y probá en modo liviano**: `npm run build:frontend` y validá en
   `npm start` (mismo origen), además de los gates de siempre.
2. **No dependas de Vite en runtime**: nada de proxies/plugins dev-only. Para
   diferencias por modo, usá el patrón existente (`import.meta.env.DEV` vs
   `window.location.host`).
3. **Ninguna UI nueva puede requerir el dev server**: todo debe funcionar
   servido estáticamente desde `dist`.
4. **Todo `opencode` nuevo pasa por `runLimiter`** (ver 10.3).
5. **Todo log nuevo respeta el batching y el shape** (ver 10.4).
6. **No agregues `type` de WS ni estados nuevos** sin actualizar bridge,
   `useBridge.js` y este documento (los 3 a la vez).
7. **No agregues dependencias pesadas** ni familias de iconos/fuentes enteras.
8. **Nada de `<iframe>`** ni nada que requiera sesiones compartidas.
9. **Antes de cerrar**: `npm run build:frontend`, `npm run check:agent-prompt`,
   `npm run check:quoting`, `npm --prefix bridge run test:gizmo-tasks`,
   `npm --prefix bridge run test:gizmo-model`, `npm --prefix bridge run
   test:gizmo-set-model`, `npm --prefix bridge run test:gizmo-task-marker`,
   `npm --prefix bridge run test:sessions`,
   `npm run test:clipboard-notes`, `npm run test:scroll-memory`,
   `npm run test:task-board`, `npm run test:task-labels` y una prueba manual en
   modo liviano.

### 10.7 Configuración y claves relevantes

| Variable / clave | Default | Efecto |
| ---------------- | ------- | ------ |
| `PORT` | `8787` | Puerto del bridge (y de la UI en modo liviano) |
| `HOST` | `127.0.0.1` | Interfaz de escucha del bridge (loopback por defecto; no exponer a la LAN sin querer) |
| `MAX_CONCURRENCY` | `1` | Máximo de procesos `opencode` a la vez (`0` = ilimitado) |
| `VITE_PORT` | `5173` | Puerto del Vite dev (solo desarrollo) |
| `OPENCODE_BIN` | `opencode` | Ejecutable de OpenCode |
| `VEGA_MAIN_CHAT_AGENT` | `gentle-orchestrator` | Agente del chat principal (`__gizmo__`) |
| `VEGA_GIZMO_AGENT` | `vega-gizmo` | Agente de los proyectos de módulo |
| `VEGA_MODELS_PROVIDERS` | `opencode-go` | Providers del catálogo de modelos |
| `vega:maxLogLines` (localStorage) | — (sin tope) | Tope OPCIONAL del historial de logs por proyecto (`0`/ausente = se conserva toda la conversación) |
| `vega:theme` (localStorage) | `blue-light` | Paleta + modo del tema |
| `vega:basePath` (localStorage) | `C:\projects` | Ruta base escaneada |
| `vega:gizmoPos` (localStorage) | — | Posición del botón de Gizmo |
| `vega:taskPollMs` (localStorage) | `300000` | Cadencia del sondeo de tareas (ms) |
| `vega:clipboardNotes` (localStorage) | `[]` | Notas del panel Portapapeles (tope 200) |
| `vega:collapsedModules` (localStorage) | — | Clave vieja, ya no se usa: `readOpen()` la borra al leer |
| `vega:openModules` (localStorage) | `[]` | Módulos del panel Módulos que el usuario desplegó (clave `ENTORNO\|modulo`); el resto arranca comprimido |

Telemetría de gentle-ai: envía **solo metadatos** y se puede desactivar con
`DO_NOT_TRACK=1` (o `GENTLE_AI_TELEMETRY=0`).

### 10.8 Troubleshooting del modo liviano

- **Veo la UI vieja**: `frontend/dist` es estático; recompilá
  (`npm run build:frontend`) y recargá.
- **No puedo entrar**: `npm start` necesita `frontend/dist`. Si no existe, el
  bridge no monta estáticos (comportamiento en dev); usá `start-vega.cmd` o
  compilá primero.
- **Un módulo queda "En espera de cupo…"**: hay `MAX_CONCURRENCY` procesos
  corriendo; esperá o subí el valor.

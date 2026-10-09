@echo off
REM ---------------------------------------------------------------------------
REM start-vega.cmd
REM Responsabilidad: arrancar Vega Dashboard en modo liviano con un solo clic.
REM   1) Verifica que Node.js y npm esten disponibles.
REM   2) Instala las dependencias (bridge y frontend) si todavia no existen.
REM   3) Compila el frontend (frontend/dist) si falta o quedo obsoleto.
REM   4) Levanta el bridge y abre el navegador por defecto.
REM Uso: doble clic. Para cerrar la app, cerra la ventana "Vega Bridge".
REM ---------------------------------------------------------------------------
setlocal

REM Puerto del bridge. Se puede ajustar exportando PORT antes de ejecutar.
if "%PORT%"=="" set "PORT=8787"
set "VEGA_URL=http://localhost:%PORT%/"

REM --- 0) Verificar Node.js y npm ---------------------------------------------
where node >nul 2>nul
if errorlevel 1 (
  echo [vega] No encontre Node.js en el PATH. Instala Node.js 22+ y volve a intentar.
  pause
  exit /b 1
)
where npm >nul 2>nul
if errorlevel 1 (
  echo [vega] No encontre npm en el PATH. Reinstala Node.js 22+ y volve a intentar.
  pause
  exit /b 1
)

REM --- 0b) Aviso de opencode (no fatal) ---------------------------------------
REM El bridge sirve la UI igual, pero sin opencode en el PATH no se pueden enviar
REM prompts ni trabajar tareas. Solo avisamos y seguimos.
where opencode >nul 2>nul
if errorlevel 1 (
  echo [vega] Aviso: no encontre "opencode" en el PATH. La UI va a abrir, pero no vas a poder enviar prompts ni trabajar tareas.
  echo        Instalalo con: npm install -g opencode-ai
  echo        Si usas otra ruta, defini la variable OPENCODE_BIN.
)

REM --- 1) Dependencias --------------------------------------------------------
REM node_modules esta en .gitignore: al copiar/clonar el proyecto en otra PC no
REM viaja. Si falta cualquiera de los dos, instalamos todo con install:all.
set "NEED_INSTALL=0"
if not exist "bridge\node_modules" set "NEED_INSTALL=1"
if not exist "frontend\node_modules" set "NEED_INSTALL=1"
if "%NEED_INSTALL%"=="1" (
  echo [vega] Faltan dependencias de bridge o frontend. Instalando con npm run install:all...
  call npm run install:all
  if errorlevel 1 (
    echo [vega] La instalacion fallo. Abortando.
    pause
    exit /b 1
  )
) else (
  echo [vega] Dependencias presentes. No hace falta instalar.
)

REM --- 2) Decidir si hace falta compilar el frontend --------------------------
REM   - Si NO existe el build, siempre.
REM   - Si existe, solo si quedo obsoleto: algun archivo fuente
REM     es mas nuevo que frontend\dist\index.html. Asi un `git pull` no te deja
REM     viendo la version vieja servida desde dist.
REM Nota batch: los mensajes de echo NO deben llevar parentesis sin escapar
REM dentro de un bloque if, porque el `)` cierra el bloque antes de tiempo.
set "NEED_BUILD=0"
if not exist "frontend\dist\index.html" (
  set "NEED_BUILD=1"
) else (
  powershell -NoProfile -Command "$r=(Get-Item 'frontend\dist\index.html').LastWriteTime; $n=(Get-ChildItem 'frontend\src','frontend\index.html','frontend\vite.config.js','frontend\package.json' -Recurse -File -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1).LastWriteTime; if ($n -gt $r) { exit 1 } else { exit 0 }"
  if errorlevel 1 set "NEED_BUILD=1"
)

if "%NEED_BUILD%"=="1" (
  echo [vega] Build del frontend desactualizado o inexistente. Compilando con npm run build:frontend...
  call npm run build:frontend
  if errorlevel 1 (
    echo [vega] La compilacion fallo. Abortando.
    pause
    exit /b 1
  )
) else (
  echo [vega] Build del frontend al dia. No hace falta recompilar.
)

REM --- 3) Levantar el bridge en su propia ventana -----------------------------
REM El bridge auto-sincroniza el agente Gizmo (vega-gizmo.md) al arrancar, asi
REM que no hace falta instalarlo aca.
echo [vega] Iniciando el bridge en %VEGA_URL% ...
start "Vega Bridge" cmd /k "npm start"

REM Esperar unos segundos a que el bridge levante y abrir el navegador.
timeout /t 3 /nobreak >nul
start "" "%VEGA_URL%"

echo [vega] App abierta en %VEGA_URL%
endlocal

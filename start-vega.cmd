@echo off
REM ---------------------------------------------------------------------------
REM start-vega.cmd
REM Responsabilidad: arrancar Vega Dashboard en modo liviano con un solo clic.
REM   1) Compila el frontend (frontend/dist) si todavia no existe.
REM   2) Levanta el bridge, que sirve la interfaz y el WebSocket en el mismo
REM      origen (mismo puerto).
REM   3) Espera unos segundos y abre el navegador por defecto en la app.
REM Uso: doble clic. Para cerrar la app, cerra la ventana "Vega Bridge".
REM ---------------------------------------------------------------------------
setlocal

REM Puerto del bridge. Se puede ajustar exportando PORT antes de ejecutar.
if "%PORT%"=="" set "PORT=8787"
set "VEGA_URL=http://localhost:%PORT%/"

REM Decidir si hace falta compilar el frontend:
REM   - Si NO existe el build, siempre.
REM   - Si existe, solo si quedo obsoleto: algun archivo fuente
REM     (frontend\src, o los config de la raiz del frontend) es mas nuevo
REM     que frontend\dist\index.html. Asi un `git pull` no te deja viendo
REM     la version vieja servida desde dist.
set "NEED_BUILD=0"
if not exist "frontend\dist\index.html" (
  set "NEED_BUILD=1"
) else (
  powershell -NoProfile -Command "$r=(Get-Item 'frontend\dist\index.html').LastWriteTime; $n=(Get-ChildItem 'frontend\src','frontend\index.html','frontend\vite.config.js','frontend\package.json' -Recurse -File -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1).LastWriteTime; if ($n -gt $r) { exit 1 } else { exit 0 }"
  if errorlevel 1 set "NEED_BUILD=1"
)

if "%NEED_BUILD%"=="1" (
  echo [vega] Build del frontend desactualizado (o inexistente). Compilando con npm run build:frontend...
  call npm run build:frontend
  if errorlevel 1 (
    echo [vega] La compilacion fallo. Abortando.
    exit /b 1
  )
) else (
  echo [vega] Build del frontend al dia. No hace falta recompilar.
)

REM Levantar el bridge en su propia ventana, asi este script no queda bloqueado.
REM El bridge auto-sincroniza el agente Gizmo (vega-gizmo.md) al arrancar, asi
REM que no hace falta instalarlo aca.
echo [vega] Iniciando el bridge en %VEGA_URL% ...
start "Vega Bridge" cmd /k "npm start"

REM Esperar unos segundos a que el bridge levante y abrir el navegador.
timeout /t 3 /nobreak >nul
start "" "%VEGA_URL%"

echo [vega] App abierta en %VEGA_URL%
endlocal

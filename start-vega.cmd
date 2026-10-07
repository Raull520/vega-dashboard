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

REM Compilar el frontend solo si falta el build (evita recompilar de mas).
if not exist "frontend\dist\index.html" (
  echo [vega] No hay build del frontend. Compilando con npm run build:frontend...
  call npm run build:frontend
  if errorlevel 1 (
    echo [vega] La compilacion fallo. Abortando.
    exit /b 1
  )
)

REM Instalar el agente Gizmo global solo si falta (primer clon en esta PC).
if not exist "%USERPROFILE%\.config\opencode\agent\gizmo.md" (
  echo [vega] Instalando el agente Gizmo con npm run setup:gizmo...
  call npm run setup:gizmo
)

REM Levantar el bridge en su propia ventana, asi este script no queda bloqueado.
echo [vega] Iniciando el bridge en %VEGA_URL% ...
start "Vega Bridge" cmd /k "npm start"

REM Esperar unos segundos a que el bridge levante y abrir el navegador.
timeout /t 3 /nobreak >nul
start "" "%VEGA_URL%"

echo [vega] App abierta en %VEGA_URL%
endlocal

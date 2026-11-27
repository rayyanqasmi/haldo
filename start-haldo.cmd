@echo off
rem Double-click to start Haldo locally. Close the two windows to stop it.
cd /d "%~dp0"
start "Haldo demo site (port 4000)" cmd /k node demo\staging-site.js
start "Haldo app (port 3000)" cmd /k node server.js
timeout /t 2 /nobreak >nul
start "" http://dashboard.localhost:3000

@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Install Node.js 20 or newer first. & pause & exit /b 1)
node bridge/server.mjs
pause

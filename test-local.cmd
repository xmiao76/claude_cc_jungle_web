@echo off
rem Double-click to test Claude Jungle locally on Windows.
rem Builds if needed, puts the final .wasm in release\, verifies it in this
rem window, then opens the game and the conformance host in your browser.
rem Close this window (or press Ctrl+C) to stop the local server.
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed: https://nodejs.org/ & pause & exit /b 1)
if not exist node_modules (
  echo Installing JavaScript dependencies...
  call npm ci || (pause & exit /b 1)
)
call npm start
if errorlevel 1 pause

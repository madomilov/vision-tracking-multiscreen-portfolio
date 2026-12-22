@echo off
cd /d "%~dp0"
start "" http://localhost:4186
node server.mjs
pause

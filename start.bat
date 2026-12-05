@echo off
title ADSILE
cd /d "%~dp0"

set NODE_EXEC=node
where node >nul 2>nul
if %ERRORLEVEL% NEQ 0 (
    set NODE_EXEC="C:\Users\adhir\AppData\Roaming\Antigravity\bin\agy-node.cmd"
)

echo Starting ADSILE on http://localhost:3000 ...
start "" http://localhost:3000
%NODE_EXEC% server.js
pause

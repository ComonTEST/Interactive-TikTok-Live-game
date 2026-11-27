@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul || (echo Установите Node.js LTS: https://nodejs.org & pause & exit /b 1)
if not exist node_modules (echo Устанавливаю зависимости... & call npm install || (pause & exit /b 1))
call npm start -- %*
pause

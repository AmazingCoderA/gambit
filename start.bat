@echo off
chcp 65001 >nul
title ГАМБИТ — шахматная арена
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [Ошибка] Node.js не найден. Установите Node.js 20.19 или новее: https://nodejs.org/
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo Устанавливаем зависимости ^(первый запуск^)...
  call npm install
  if errorlevel 1 (
    echo [Ошибка] Не удалось установить зависимости.
    pause
    exit /b 1
  )
)

if not exist "dist\index.html" (
  echo Собираем приложение...
  call npm run build
  if errorlevel 1 (
    echo [Ошибка] Сборка завершилась с ошибкой.
    pause
    exit /b 1
  )
)

if "%PORT%"=="" set PORT=3000
set OPEN_BROWSER=1
echo Запускаем ГАМБИТ на порту %PORT%...
node server/index.js
pause

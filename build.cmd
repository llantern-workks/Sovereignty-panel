@echo off
rem Пересобирает bundle.css/bundle.js и обновляет версии в index.html.
rem Запускать после правок любых CSS/JS перед публикацией.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0build.ps1"
if errorlevel 1 pause
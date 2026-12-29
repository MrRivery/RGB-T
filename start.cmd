@echo off
rem RGB-T one-click release starter (Windows).
rem Double-click this file, or run: start.cmd -NoBrowser
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start-release.ps1" %*
set "RC=%ERRORLEVEL%"
if /i "%~1"=="-NoBrowser" exit /b %RC%
pause

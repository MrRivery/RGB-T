@echo off
rem Windows wrapper: bypass PowerShell execution policy.
rem Arguments are passed to start-release.ps1 unchanged, e.g.
rem   scripts\start-release.cmd -ApiImage local/rgb-t-api:v1.0.0 -WebImage local/rgb-t-web:v1.0.0
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-release.ps1" %*

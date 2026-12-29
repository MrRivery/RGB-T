@echo off
rem Windows wrapper: bypass PowerShell execution policy.
rem Arguments are passed to build-release.ps1 unchanged, e.g.
rem   scripts\build-release.cmd -Version v1.0.0 -Registry ghcr.io/susansoucia -Push
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0build-release.ps1" %*

@echo off
rem Stop RGB-T release containers. Data volumes are kept.
cd /d "%~dp0"
if not exist ".env.release" (
  echo .env.release not found. Nothing to stop, or start.cmd was never run.
  if /i not "%~1"=="nopause" pause
  exit /b 1
)
docker compose -f docker-compose.release.yml --env-file .env.release down
set "RC=%ERRORLEVEL%"
if /i not "%~1"=="nopause" pause
exit /b %RC%

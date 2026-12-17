@echo off
setlocal
set "EDGE=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not exist "%EDGE%" set "EDGE=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
if not exist "%EDGE%" set "EDGE=%LOCALAPPDATA%\Microsoft\Edge\Application\msedge.exe"
if not exist "%EDGE%" (
  echo Microsoft Edge not found. Please install Edge and retry.
  pause
  exit /b 1
)
curl.exe --noproxy "*" --silent --fail --max-time 5 http://127.0.0.1:18878/ >nul
if errorlevel 1 (
  echo Start the interview service with start.cmd or Docker first.
  pause
  exit /b 1
)
start "" "%EDGE%" --user-data-dir="%LOCALAPPDATA%\TingxuCamera" --no-first-run --disable-features=MediaFoundationVideoCapture --new-window "http://127.0.0.1:18878/"

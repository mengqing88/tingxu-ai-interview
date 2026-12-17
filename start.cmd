@echo off
setlocal
set LOCAL_QWEN=1
cd /d "%~dp0"
if exist .venv\Scripts\python.exe (
 .venv\Scripts\python.exe -m uvicorn app:app --port 18878
) else (
 python -m uvicorn app:app --port 18878
)
pause

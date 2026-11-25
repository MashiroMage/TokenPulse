@echo off
setlocal
chcp 65001 >nul
title Token Pulse
powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "%~dp0start.ps1" %*
set "taskUsageExitCode=%errorlevel%"
echo.
echo Press any key to close this window, or use the X button.
pause >nul
exit /b %taskUsageExitCode%

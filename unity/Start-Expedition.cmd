@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Start-Arcadia.ps1" -Port 8002 -GamePath "%~dp0Arcadia\Builds\ArcadiaExpedition\Arcadia.exe"
if errorlevel 1 pause

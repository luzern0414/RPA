@echo off
setlocal
powershell.exe -NoProfile -File "%~dp0scripts\start-workspace-preview.ps1"
if errorlevel 1 pause

@echo off
rem Igual que setup.ps1, pero sin depender de la ExecutionPolicy de PowerShell.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup.ps1" %*
exit /b %ERRORLEVEL%

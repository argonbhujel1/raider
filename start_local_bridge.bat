@echo off
title Raider Local Bridge
cd /d "%~dp0"
where py >nul 2>nul
if %errorlevel%==0 (
  py -3 local_bridge.py
) else (
  python local_bridge.py
)
pause

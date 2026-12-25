@echo off
title Desert Campaign - start test runs
cd /d "%~dp0..\.."
powershell -NoProfile -ExecutionPolicy Bypass -File tools\runner\start-runner.ps1
timeout /t 10 >nul

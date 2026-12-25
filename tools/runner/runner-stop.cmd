@echo off
title Desert Campaign - stop test runs
cd /d "%~dp0..\.."
if not exist runs mkdir runs
echo stop> runs\STOP
echo Asked the test runner to stop. Games stopped now pick up from their last Game-Turn the next time it starts.
timeout /t 10 >nul

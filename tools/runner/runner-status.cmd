@echo off
title Desert Campaign - test runs
cd /d "%~dp0..\.."
node tools\runner\status.mjs --watch

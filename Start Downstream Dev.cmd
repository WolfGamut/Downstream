@echo off
title Downstream Dev
cd /d "%~dp0"
node server.cjs --open
if errorlevel 1 pause

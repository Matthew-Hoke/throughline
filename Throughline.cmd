@echo off
rem Starts the Throughline desktop app. Pass --project "<folder>" to open a project.
start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0app\main.js" %*

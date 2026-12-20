@echo off
rem Builds dist\Throughline\Throughline.exe and puts a pinnable "Throughline" shortcut on the Desktop.
rem Run once; run again after "npm install" updates Electron.
cd /d "%~dp0"
node tools\make-exe.js || (pause & exit /b 1)
set EXE=%~dp0dist\Throughline\Throughline.exe
powershell -NoProfile -Command ^
  "$s=(New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Desktop')+'\Throughline.lnk');" ^
  "$s.TargetPath='%EXE%'; $s.WorkingDirectory='%~dp0'; $s.IconLocation='%~dp0app\icon.ico,0'; $s.Description='Throughline'; $s.Save()"
echo Shortcut made on the Desktop. Right-click it, Pin to taskbar, and unpin the old Electron one.
pause

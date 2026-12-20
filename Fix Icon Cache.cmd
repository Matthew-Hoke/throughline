@echo off
rem Windows caches icons by file path, so a changed icon can keep showing the old picture on the
rem taskbar and Desktop. This clears the cache and restarts Explorer (open windows close; nothing is lost).
ie4uinit.exe -show
taskkill /f /im explorer.exe >nul 2>&1
del /a /q "%LOCALAPPDATA%\IconCache.db" >nul 2>&1
del /a /q "%LOCALAPPDATA%\Microsoft\Windows\Explorer\iconcache_*.db" >nul 2>&1
del /a /q "%LOCALAPPDATA%\Microsoft\Windows\Explorer\thumbcache_*.db" >nul 2>&1
start explorer.exe
echo Icon cache cleared. If the taskbar pin is still the old picture, unpin it and pin the Desktop shortcut again.
pause

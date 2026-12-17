@echo off
setlocal
cd /d "%~dp0"
call npm.cmd run package
if errorlevel 1 (
  echo Packaging failed.
  exit /b 1
)
echo Stillframe package is ready in the dist folder.
start "" explorer.exe "%~dp0dist"
endlocal

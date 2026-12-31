@echo off
chcp 65001 >nul
cd /d "%~dp0"
if exist "%~dp0release\win-unpacked-latest\皮皮猫浏览器.exe" (
  start "" "%~dp0release\win-unpacked-latest\皮皮猫浏览器.exe"
) else if exist "%~dp0release\win-unpacked\皮皮猫浏览器.exe" (
  start "" "%~dp0release\win-unpacked\皮皮猫浏览器.exe"
) else (
  call npm run start
  if errorlevel 1 pause
)

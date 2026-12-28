@echo off
setlocal
title Karobar Khata setup
cd /d "%~dp0"
echo.
echo  Karobar Khata - setup
echo  ---------------------
where node >nul 2>nul
if errorlevel 1 (
  echo  Node.js is not installed. Get the LTS installer from https://nodejs.org
  echo  then run this file again.
  start https://nodejs.org
  pause
  exit /b 1
)
for /f "tokens=1 delims=." %%v in ('node -p "process.versions.node"') do set NODEMAJOR=%%v
if %NODEMAJOR% LSS 20 (
  echo  Node.js 20 or newer is needed. You have:
  node -v
  pause
  exit /b 1
)
echo  Node found:
node -v
echo.
echo  [1/3] Installing web app packages...
call npm install || goto :fail
echo.
echo  [2/3] Building the web app...
call npm run build || goto :fail
echo.
if exist "salesman-app\package.json" (
  echo  [3/3] Installing salesman app packages...
  pushd salesman-app
  call npm install || (popd & goto :fail)
  popd
)
echo.
echo  Done. Double-click start-windows.bat, then open http://localhost:8080
pause
exit /b 0
:fail
echo.
echo  Setup stopped with an error - see the messages above.
pause
exit /b 1

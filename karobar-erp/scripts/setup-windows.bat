@echo off
setlocal
title Karobar Khata setup
cd /d "%~dp0.."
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
pushd web
call npm install || (popd & goto :fail)
echo.
echo  [2/3] Building the web page...
call npm run build:web || (popd & goto :fail)
popd
echo.
if exist "mobile\package.json" (
  echo  [3/3] Installing mobile app packages...
  pushd mobile
  call npm install || (popd & goto :fail)
  popd
)
if exist "pc\package.json" (
  echo  [+] Installing PC app packages...
  pushd pc
  call npm install || (popd & goto :fail)
  popd
)
echo.
echo  Done. Double-click scripts\start-windows.bat, then open http://localhost:8080
pause
exit /b 0
:fail
echo.
echo  Setup stopped with an error - see the messages above.
pause
exit /b 1

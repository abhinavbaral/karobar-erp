@echo off
title Karobar Khata
cd /d "%~dp0..\web"
if not exist "dist-web\index.html" (
  echo  Building first...
  call npm run build:web || (pause & exit /b 1)
)
start "" http://localhost:8080
echo  Karobar Khata is running at http://localhost:8080  - keep this window open.
echo  Other devices on the same Wi-Fi: http://THIS-PC-IP:8080  (find the IP with ipconfig)
call npm start
pause

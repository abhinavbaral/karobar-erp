#!/bin/sh
# Karobar Khata setup for Mac / Linux: checks Node, installs both apps, builds the web app.
set -e
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed. Get the LTS version from https://nodejs.org and run this again."; exit 1
fi
major=$(node -p "process.versions.node.split('.')[0]")
if [ "$major" -lt 20 ]; then echo "Node.js 20 or newer is needed (you have $(node -v))."; exit 1; fi
echo "Node $(node -v)"
echo "[1/3] Installing web app packages..."; npm install
echo "[2/3] Building the web app..."; npm run build
if [ -f salesman-app/package.json ]; then echo "[3/3] Installing salesman app packages..."; (cd salesman-app && npm install); fi
echo "Done. Run: npm start   then open http://localhost:8080"

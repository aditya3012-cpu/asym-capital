#!/bin/bash
# Double-click this file on a Mac to build "F&O Research Terminal" as a .dmg you can share.
# Needs Node.js 20 or newer (https://nodejs.org). Takes a few minutes; the result opens in Finder.
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed. Install the LTS version from https://nodejs.org, then run this again."
  read -r -p "Press Return to close." _; exit 1
fi
major=$(node -p 'process.versions.node.split(".")[0]')
if [ "$major" -lt 20 ]; then
  echo "Node.js $(node -v) is too old; install version 20 or newer from https://nodejs.org."
  read -r -p "Press Return to close." _; exit 1
fi

echo "==> Installing the web app's packages (clean install)"
(cd .. && rm -rf node_modules .next && npm ci --no-audit --no-fund)
echo "==> Installing the desktop packaging tools"
npm ci --no-audit --no-fund
echo "==> Building the app"
npm run dist:mac

open dist
echo
echo "Done. Share the .dmg in the window that just opened (see INSTALL-MAC.md for what recipients do)."
read -r -p "Press Return to close." _

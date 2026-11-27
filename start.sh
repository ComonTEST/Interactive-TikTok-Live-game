#!/usr/bin/env bash
# Запуск PixelWars (macOS / Linux)
cd "$(dirname "$0")"
command -v node >/dev/null || { echo "Установите Node.js LTS: https://nodejs.org"; exit 1; }
[ -d node_modules ] || npm install
npm start -- "$@"

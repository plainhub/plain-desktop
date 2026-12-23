#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
unset VITE_APP_MODE
yarn typecheck
yarn build
VITE_APP_MODE=tauri yarn build
yarn test
VITE_APP_MODE=tauri yarn test

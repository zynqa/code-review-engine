#!/usr/bin/env bash
# Regression tests for the Zynqa PHPCS sniffs, plus a static-analysis smoke when the tools are installed.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PHPCS_BIN="${PHPCS_BIN:-phpcs}"

if ! command -v "$PHPCS_BIN" >/dev/null 2>&1 && [ ! -x "$PHPCS_BIN" ]; then
  echo "phpcs is required (set PHPCS_BIN)" >&2
  exit 1
fi

php "$ROOT_DIR/phpcs/tests/run-sniff-tests.php"

if [ "${RUN_TOOL_SMOKE:-0}" = "1" ]; then
  bash "$ROOT_DIR/phpcs/tests/run-tool-smoke.sh"
fi

#!/usr/bin/env bash
# Regression tests for the Zynqa PHPCS sniffs.
#
# Usage: phpcs/tests/run-sniff-tests.sh
# Requires phpcs on PATH (or PHPCS_BIN) with the Magento2 standard installed.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PHPCS_BIN="${PHPCS_BIN:-phpcs}"
FIXTURES="$ROOT_DIR/phpcs/sniff-fixtures/StatelessHelper"

installed="$("$PHPCS_BIN" --config-show installed_paths 2>/dev/null | sed -n 's/^installed_paths: //p' || true)"
paths="$ROOT_DIR/phpcs"
if [ -n "$installed" ]; then
  paths="$paths,$installed"
fi

run_sniff() {
  # phpcs exits non-zero when it finds errors; that is expected here.
  {
    "$PHPCS_BIN" --runtime-set installed_paths "$paths" \
      --standard="$ROOT_DIR/phpcs/Magento" \
      --sniffs=Zynqa.Helpers.StatelessHelper \
      --report=csv -q "$@" 2>/dev/null || true
  } \
    | awk -F, 'NR > 1 { gsub(/"/, "", $1); sub(/^.*sniff-fixtures\/StatelessHelper\//, "", $1); print $1 ":" $2 }' \
    | sort
}

failures=0

expect() {
  local description="$1" expected="$2"
  shift 2
  local actual
  actual="$(cd "$FIXTURES" && run_sniff "$@")"
  if [ "$actual" = "$expected" ]; then
    echo "ok - $description"
  else
    echo "not ok - $description"
    echo "  expected:"
    printf '%s\n' "$expected" | sed 's/^/    /'
    echo "  actual:"
    printf '%s\n' "$actual" | sed 's/^/    /'
    failures=$((failures + 1))
  fi
}

expect "stateful helper properties and promoted constructor parameters are flagged" \
  "$(printf '%s\n' Helper/Stateful.php:5 Helper/Stateful.php:6 Helper/Stateful.php:7 Helper/Stateful.php:8 Helper/Stateful.php:8 Helper/Stateful.php:10 Helper/Stateful.php:10 | sort)" \
  Helper/Stateful.php

expect "method and constructor parameters on a helper are not flagged" \
  "" \
  Helper/StatelessData.php

expect "promoted constructor parameter is flagged, plain constructor parameter is not" \
  "Helper/Params.php:6" \
  Helper/Params.php

expect "unit tests under Test/Unit/Helper are excluded" \
  "" \
  Test/Unit/Helper/DataTest.php

expect "tests under dev/tests are excluded even when stateful" \
  "" \
  dev/tests/integration/Helper/StatefulHelperTest.php

expect "scanning a whole module keeps helper findings and drops test findings" \
  "$(printf '%s\n' Helper/Params.php:6 Helper/Stateful.php:5 Helper/Stateful.php:6 Helper/Stateful.php:7 Helper/Stateful.php:8 Helper/Stateful.php:8 Helper/Stateful.php:10 Helper/Stateful.php:10 | sort)" \
  .

if [ "$failures" -ne 0 ]; then
  echo "$failures sniff test(s) failed"
  exit 1
fi

echo "All sniff tests passed"

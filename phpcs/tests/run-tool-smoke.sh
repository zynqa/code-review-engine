#!/usr/bin/env bash
# Runs PHPCS, PHPStan, and PHPMD against the committed sample fixtures.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PHPCS_BIN="${PHPCS_BIN:-phpcs}"
PHPSTAN_BIN="${PHPSTAN_BIN:-phpstan}"
PHPMD_BIN="${PHPMD_BIN:-phpmd}"
FIXTURES="$ROOT_DIR/fixtures/static-analysis"

for bin in "$PHPCS_BIN" "$PHPSTAN_BIN" "$PHPMD_BIN"; do
  if ! command -v "$bin" >/dev/null 2>&1 && [ ! -x "$bin" ]; then
    echo "Missing $bin" >&2
    exit 1
  fi
done

installed="$("$PHPCS_BIN" --config-show installed_paths 2>/dev/null | sed -n 's/^installed_paths: //p' || true)"
paths="$ROOT_DIR/phpcs"
if [ -n "$installed" ]; then
  paths="$paths,$installed"
fi

phpcs_sources() {
  "$PHPCS_BIN" --runtime-set installed_paths "$paths" \
    --standard="$ROOT_DIR/phpcs/tests/ruleset.xml" \
    --report=json -q "$1" 2>/dev/null \
    | php -r '$j=json_decode(stream_get_contents(STDIN), true); $n=0; foreach (($j["files"] ?? []) as $file) { $n += count($file["messages"] ?? []); } echo $n;' \
    || true
}

phpmd_violations() {
  local version
  version="$("$PHPMD_BIN" --version 2>&1 || true)"
  local report
  report="$(mktemp)"
  set +e
  if printf '%s' "$version" | grep -Eq 'PHPMD 3| 3\.'; then
    "$PHPMD_BIN" analyze --no-progress --quiet --format=xml --reportfile-xml="$report" \
      --ruleset="$ROOT_DIR/config/phpmd.xml" "$1" >/dev/null 2>&1
  else
    "$PHPMD_BIN" "$1" xml "$ROOT_DIR/config/phpmd2.xml" --reportfile "$report" >/dev/null 2>&1
  fi
  set -e
  php -r '$xml=file_get_contents($argv[1]); echo substr_count($xml, "<violation");' "$report"
  rm -f "$report"
}

phpstan_errors() {
  local report
  report="$(mktemp)"
  set +e
  "$PHPSTAN_BIN" analyse --level=6 --no-progress --error-format=json "$1" >"$report" 2>/dev/null
  set -e
  php -r '$j=json_decode(file_get_contents($argv[1]), true); $n=(int)($j["totals"]["file_errors"] ?? 0); foreach (($j["files"] ?? []) as $file) { $n += count($file["messages"] ?? []); } echo $n;' "$report"
  rm -f "$report"
}

assert_eq() {
  local description="$1" expected="$2" actual="$3"
  if [ "$expected" = "$actual" ]; then
    echo "ok - $description"
  else
    echo "not ok - $description (expected $expected, got $actual)" >&2
    exit 1
  fi
}

good_phpcs="$(phpcs_sources "$FIXTURES/Good.php")"
bad_phpcs="$(phpcs_sources "$FIXTURES/Bad.php")"
good_phpstan="$(phpstan_errors "$FIXTURES/Good.php")"
bad_phpstan="$(phpstan_errors "$FIXTURES/Bad.php")"
good_phpmd="$(phpmd_violations "$FIXTURES/Good.php")"
bad_phpmd="$(phpmd_violations "$FIXTURES/Bad.php")"

assert_eq "clean fixture has no Zynqa PHPCS findings" "0" "$good_phpcs"
assert_eq "bad fixture has a Zynqa PHPCS finding" "1" "$bad_phpcs"
assert_eq "clean fixture has no PHPStan findings" "0" "$good_phpstan"
if [ "$bad_phpstan" = "0" ]; then
  echo "not ok - bad fixture was not reported by PHPStan" >&2
  exit 1
fi
echo "ok - bad fixture has PHPStan findings ($bad_phpstan)"
assert_eq "clean fixture has no PHPMD findings" "0" "$good_phpmd"
if [ "$bad_phpmd" = "0" ]; then
  echo "not ok - bad fixture was not reported by PHPMD" >&2
  exit 1
fi
echo "ok - bad fixture has PHPMD findings ($bad_phpmd)"

if "$PHPCS_BIN" -i 2>/dev/null | grep -q 'Magento2'; then
  set +e
  "$PHPCS_BIN" --runtime-set installed_paths "$paths" \
    --standard="$ROOT_DIR/phpcs/Magento" \
    --runtime-set testVersion 8.3 \
    --report=json -q "$FIXTURES/Good.php" >/tmp/magento-standard-smoke.json 2>/tmp/magento-standard-smoke.err
  status=$?
  set -e
  if [ "$status" -gt 1 ]; then
    echo "not ok - Magento standard failed to load (exit $status)" >&2
    cat /tmp/magento-standard-smoke.err >&2
    cat /tmp/magento-standard-smoke.json >&2
    exit 1
  fi
  echo "ok - Magento standard loads (phpcs exit $status)"
fi

php -r '
$files = [
    "phpcs/Magento/ruleset.xml",
    "phpcs/Laravel/ruleset.xml",
    "phpcs/Zynqa/ruleset.xml",
    "phpcs/tests/ruleset.xml",
    "config/phpmd.xml",
    "config/phpmd2.xml",
];
$root = $argv[1];
foreach ($files as $file) {
    $document = new DOMDocument();
    if (!$document->load($root . "/" . $file)) {
        fwrite(STDERR, "Invalid XML: $file\n");
        exit(1);
    }
}
echo "ok - XML rulesets are well formed\n";
' "$ROOT_DIR"

echo "Static-analysis smoke passed"

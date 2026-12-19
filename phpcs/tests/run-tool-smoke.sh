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

# PHPStan resolves includes relative to the generated file. A config written to a
# temp directory must include the project file by absolute path.
neon_project="$(mktemp -d)"
neon_temp="$(mktemp -d)"
cat > "$neon_project/Sample.php" << 'PHP'
<?php
declare(strict_types=1);
function sample_add(int $left, int $right): int { return $left + $right; }
PHP
for config_name in phpstan.neon phpstan.neon.dist; do
  cat > "$neon_project/$config_name" << 'NEON'
parameters:
    level: 6
    paths:
        - Sample.php
NEON
  relative_config="$neon_temp/relative-${config_name}.neon"
  absolute_config="$neon_temp/absolute-${config_name}.neon"
  printf 'includes:\n    - %s\n' "$config_name" > "$relative_config"
  printf 'includes:\n    - %s/%s\n' "$neon_project" "$config_name" > "$absolute_config"

  set +e
  relative_output="$("$PHPSTAN_BIN" analyse --configuration="$relative_config" --no-progress --error-format=json 2>&1)"
  relative_status=$?
  absolute_output="$(cd "$neon_project" && "$PHPSTAN_BIN" analyse --configuration="$absolute_config" --no-progress --error-format=json 2>/dev/null)"
  absolute_status=$?
  set -e

  if [ "$relative_status" -eq 0 ] || ! printf '%s' "$relative_output" | grep -q 'missing or is not readable'; then
    echo "not ok - relative include of $config_name from a temp neon should fail" >&2
    printf '%s\n' "$relative_output" >&2
    exit 1
  fi
  echo "ok - relative include of $config_name from a temp neon fails"

  if [ "$absolute_status" -ne 0 ]; then
    echo "not ok - absolute include of $config_name from a temp neon should analyse the project" >&2
    printf '%s\n' "$absolute_output" >&2
    exit 1
  fi
  if ! printf '%s' "$absolute_output" | php -r '$j=json_decode(stream_get_contents(STDIN), true); exit(is_array($j) && isset($j["files"]) && ($j["totals"]["file_errors"] ?? 1) === 0 ? 0 : 1);'; then
    echo "not ok - absolute include of $config_name did not analyse the project paths" >&2
    printf '%s\n' "$absolute_output" >&2
    exit 1
  fi
  echo "ok - absolute include of $config_name from a temp neon analyses the project"
  rm -f "$neon_project/$config_name"
done
rm -rf "$neon_project" "$neon_temp"

echo "Static-analysis smoke passed"

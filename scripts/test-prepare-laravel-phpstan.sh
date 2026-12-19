#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SCRIPT="$ROOT/scripts/prepare-laravel-phpstan.sh"
failures=0

assert_contains() {
  local description="$1" haystack="$2" needle="$3"
  if printf '%s' "$haystack" | grep -Fq "$needle"; then
    echo "ok - $description"
  else
    echo "not ok - $description"
    echo "  expected to find: $needle"
    echo "  output: $haystack"
    failures=$((failures + 1))
  fi
}

make_project() {
  local dir="$1" laravel_version="$2"
  mkdir -p "$dir/vendor/laravel/framework" "$dir/vendor/composer"
  printf '%s\n' '{"name":"laravel/framework"}' > "$dir/vendor/laravel/framework/composer.json"
  printf '%s\n' "{\"packages\":[{\"name\":\"laravel/framework\",\"version\":\"v${laravel_version}\"}]}" > "$dir/vendor/composer/installed.json"
  printf '%s\n' '{"name":"example/app"}' > "$dir/composer.json"
  mkdir -p "$dir/bootstrap"
  printf '%s\n' '<?php' > "$dir/bootstrap/app.php"
}

fake_phpstan() {
  local dir="$1" version="$2"
  cat > "$dir/phpstan" << EOF
#!/usr/bin/env bash
echo "PHPStan - PHP Static Analysis Tool ${version}"
EOF
  chmod +x "$dir/phpstan"
}

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

make_project "$tmp/keep" "12.5.0"
printf '%s\n' '{"require-dev":{"larastan/larastan":"^3.0"}}' > "$tmp/keep/composer.json"
fake_phpstan "$tmp" "2.4.0"
out="$(STACK=laravel PHPSTAN_BIN="$tmp/phpstan" PROJECT_DIR="$tmp/keep" SKIP_INSTALL=1 bash "$SCRIPT")"
assert_contains "existing Larastan is left alone" "$out" "action=keep"

make_project "$tmp/old" "10.48.0"
out="$(STACK=laravel PHPSTAN_BIN="$tmp/phpstan" PROJECT_DIR="$tmp/old" SKIP_INSTALL=1 bash "$SCRIPT")"
assert_contains "Laravel 10 falls back to plain PHPStan" "$out" "action=fallback"

make_project "$tmp/phpstan1" "12.5.0"
fake_phpstan "$tmp" "1.12.0"
out="$(STACK=laravel PHPSTAN_BIN="$tmp/phpstan" PROJECT_DIR="$tmp/phpstan1" SKIP_INSTALL=1 bash "$SCRIPT")"
assert_contains "PHPStan 1 falls back instead of installing Larastan 3" "$out" "action=fallback"

make_project "$tmp/inject" "12.5.0"
fake_phpstan "$tmp" "2.4.0"
out="$(STACK=laravel PHPSTAN_BIN="$tmp/phpstan" PROJECT_DIR="$tmp/inject" SKIP_INSTALL=1 bash "$SCRIPT")"
assert_contains "Laravel 12 without Larastan is eligible" "$out" "action=inject"

out="$(STACK=magento PHPSTAN_BIN="$tmp/phpstan" PROJECT_DIR="$tmp/inject" SKIP_INSTALL=1 bash "$SCRIPT")"
assert_contains "Magento stack does not inject Larastan" "$out" "action=keep"

make_project "$tmp/library" "12.5.0"
rm -rf "$tmp/library/bootstrap"
out="$(STACK=laravel PHPSTAN_BIN="$tmp/phpstan" PROJECT_DIR="$tmp/library" SKIP_INSTALL=1 bash "$SCRIPT")"
assert_contains "a library that only vendors laravel/framework does not inject Larastan" "$out" "action=keep"

make_project "$tmp/testbench" "12.5.0"
rm -rf "$tmp/testbench/bootstrap"
mkdir -p "$tmp/testbench/vendor/orchestra/testbench"
out="$(STACK=laravel PHPSTAN_BIN="$tmp/phpstan" PROJECT_DIR="$tmp/testbench" SKIP_INSTALL=1 bash "$SCRIPT")"
assert_contains "Orchestra Testbench counts as a Laravel application" "$out" "action=inject"

# Path loader: spaces and shell metacharacters stay one argument.
# shellcheck source=scripts/load-changed-files.sh
source "$ROOT/scripts/load-changed-files.sh"
list="$tmp/files.bin"
printf 'app/My File.php\0app/evil$(touch pwned).php\0' > "$list"
load_nul_list "$list" loaded
if [ "${#loaded[@]}" -eq 2 ] && [ "${loaded[0]}" = "app/My File.php" ] && [ "${loaded[1]}" = 'app/evil$(touch pwned).php' ]; then
  echo "ok - NUL path list keeps spaces and metacharacters"
else
  echo "not ok - NUL path list keeps spaces and metacharacters"
  failures=$((failures + 1))
fi

if [ "$failures" -ne 0 ]; then
  echo "$failures check(s) failed"
  exit 1
fi
echo "Laravel PHPStan helper tests passed"

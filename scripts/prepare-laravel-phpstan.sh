#!/usr/bin/env bash
# Decide whether a Laravel analysis run should include Larastan.
#
# Writes KEY=VALUE lines to stdout:
#   action=keep|inject|fallback
#   reason=...
#   extension=path   (only for inject)
#
# Environment:
#   STACK, PHPSTAN_BIN, PROJECT_DIR (default .)
#   LARASTAN_CONSTRAINT (default ^3.16)
#   SKIP_INSTALL=1 to decide without installing
set -euo pipefail

project="${PROJECT_DIR:-.}"
stack="${STACK:-}"
phpstan_bin="${PHPSTAN_BIN:-phpstan}"
constraint="${LARASTAN_CONSTRAINT:-^3.16}"

emit() {
  printf '%s=%s\n' "$1" "$2"
}

if [ "$stack" != "laravel" ]; then
  emit action keep
  emit reason "stack is not laravel"
  exit 0
fi

if [ ! -f "$project/vendor/laravel/framework/composer.json" ]; then
  emit action keep
  emit reason "laravel framework is not installed"
  exit 0
fi

# A library can vendor laravel/framework without being an application. Larastan
# expects LARAVEL_VERSION from a real app bootstrap or Orchestra Testbench.
if [ ! -f "$project/bootstrap/app.php" ] && [ ! -d "$project/vendor/orchestra/testbench" ]; then
  emit action keep
  emit reason "not a Laravel application (no bootstrap/app.php or orchestra/testbench)"
  exit 0
fi

already=0
if [ -d "$project/vendor/larastan/larastan" ] || [ -d "$project/vendor/nunomaduro/larastan" ]; then
  already=1
fi
for file in "$project/composer.json" "$project/phpstan.neon" "$project/phpstan.neon.dist" "$project/phpstan.dist.neon"; do
  if [ -f "$file" ] && grep -Eq 'larastan/larastan|nunomaduro/larastan' "$file"; then
    already=1
  fi
done
if [ "$already" = "1" ]; then
  emit action keep
  emit reason "project already includes Larastan"
  exit 0
fi

phpstan_version="$("$phpstan_bin" --version 2>/dev/null || true)"
phpstan_major="$(printf '%s' "$phpstan_version" | sed -n 's/.* \([0-9][0-9]*\)\.[0-9].*/\1/p' | tail -n 1)"
if [ "$phpstan_major" != "2" ]; then
  emit action fallback
  emit reason "PHPStan is not 2.x (${phpstan_version:-unknown}); leaving the project analysis unchanged"
  exit 0
fi

laravel_version="$(php -r '
$root = $argv[1];
$file = $root . "/vendor/composer/installed.json";
if (!is_file($file)) { exit(0); }
$raw = json_decode(file_get_contents($file), true);
$packages = $raw["packages"] ?? $raw;
if (!is_array($packages)) { exit(0); }
foreach ($packages as $package) {
    if (($package["name"] ?? "") === "laravel/framework") {
        echo ltrim((string) ($package["version"] ?? ""), "v");
        exit(0);
    }
}
' "$project")"

compatible="$(php -r '
$version = $argv[1];
if ($version === "") { echo "no"; exit(0); }
$ok = version_compare($version, "11.44.2", ">=") && version_compare($version, "12.0.0", "<")
    || version_compare($version, "12.4.1", ">=") && version_compare($version, "13.0.0", "<")
    || version_compare($version, "13.0.0", ">=") && version_compare($version, "14.0.0", "<");
echo $ok ? "yes" : "no";
' "$laravel_version")"

if [ "$compatible" != "yes" ]; then
  emit action fallback
  emit reason "Laravel ${laravel_version:-unknown} is outside Larastan 3 support (11.44.2+, 12.4.1+, or 13.x)"
  exit 0
fi

if [ "${SKIP_INSTALL:-0}" = "1" ]; then
  emit action inject
  emit reason "Laravel $laravel_version and PHPStan 2 can use Larastan $constraint"
  emit extension ""
  exit 0
fi

if ! composer global require "larastan/larastan:${constraint}" --no-interaction --no-progress >&2; then
  emit action fallback
  emit reason "Larastan ${constraint} could not be installed; continuing with plain PHPStan"
  exit 0
fi

extension="$(composer global config home)/vendor/larastan/larastan/extension.neon"
if [ ! -f "$extension" ]; then
  emit action fallback
  emit reason "Larastan installed but extension.neon is missing; continuing with plain PHPStan"
  exit 0
fi

emit action inject
emit reason "including Larastan for Laravel $laravel_version"
emit extension "$extension"

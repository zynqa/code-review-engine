#!/usr/bin/env bash
# Load a NUL-separated path list written by the review workflow.
# Usage: load_nul_list "$RUNNER_TEMP/phpcs-files.bin" phpcs_files

load_nul_list() {
  local file="$1"
  local __var="$2"
  local -n __ref="$__var"
  __ref=()
  if [ ! -s "$file" ]; then
    return 0
  fi

  mapfile -d '' __ref < "$file"

  local cleaned=()
  local item
  for item in "${__ref[@]}"; do
    if [ -n "$item" ]; then
      cleaned+=("$item")
    fi
  done
  __ref=("${cleaned[@]}")
}

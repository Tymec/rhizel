#!/usr/bin/env bash
# Fast local mirror of the CI checks for a pull request: lint/format (biome), typecheck, and the unit
# tests that need no services. Skipped on purpose: server tests (Testcontainers: Postgres + Mosquitto
# via Docker), `pnpm -r build`, `pnpm audit` (network), image builds. Runs every step, then summarises.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.." || exit 1

log_dir="$(mktemp -d)"
trap 'rm -rf "$log_dir"' EXIT

names=()
failed=()

step() {
  local name="$1"
  shift
  local log="$log_dir/${#names[@]}.log" start=$SECONDS
  names+=("$name")
  if "$@" >"$log" 2>&1; then
    printf 'ok    %-28s %3ds\n' "$name" "$((SECONDS - start))"
  else
    printf 'FAIL  %-28s %3ds\n' "$name" "$((SECONDS - start))"
    failed+=("$name|$log")
  fi
}

if [[ ! -d node_modules ]]; then
  step "install" pnpm install --frozen-lockfile
fi

step "lint (biome)" pnpm lint
step "typecheck" pnpm -r typecheck
step "test protocol" pnpm -F @rhizel/protocol test
step "test shared" pnpm -F @rhizel/shared test
step "test web" pnpm -F @rhizel/web test

if ((${#failed[@]} == 0)); then
  echo "All checks passed (server tests skipped: need Docker)."
  exit 0
fi

echo
echo "Failed steps: ${#failed[@]}"
for entry in "${failed[@]}"; do
  echo "--- ${entry%%|*} (last 15 lines) ---"
  tail -n 15 "${entry#*|}"
done
exit 1

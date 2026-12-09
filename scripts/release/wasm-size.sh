#!/bin/sh
# Fails when the Rust core's WebAssembly module is over its size budget: about 300 KB gzipped,
# measured as gzip -9 of core_bg.wasm.
#
#   pnpm --filter @openodeon/core-wasm build && scripts/release/wasm-size.sh [--budget-kb 300] [file]
set -eu
root=$(cd "$(dirname "$0")/../.." && pwd)
budget_kb=300
if [ "${1:-}" = "--budget-kb" ]; then
  budget_kb=$2
  shift 2
fi
wasm=${1:-$root/crates/bindings-wasm/pkg/core_bg.wasm}
if [ ! -f "$wasm" ]; then
  echo "wasm-size: $wasm not found: run pnpm --filter @openodeon/core-wasm build first" >&2
  exit 1
fi
raw=$(wc -c <"$wasm" | tr -d ' ')
gz=$(gzip -9 -c "$wasm" | wc -c | tr -d ' ')
budget=$((budget_kb * 1024))
echo "wasm-size: $(basename "$wasm") $((raw / 1024)) KiB raw, $((gz / 1024)) KiB gzipped, budget ${budget_kb} KiB"
if [ "$gz" -gt "$budget" ]; then
  echo "wasm-size: over budget by $(((gz - budget) / 1024)) KiB" >&2
  exit 1
fi

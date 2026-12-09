#!/bin/sh
# Builds the generated Rust (crates/core/src/generated) in a throwaway crate outside the repo,
# checks it is rustfmt-clean and clippy-clean, and runs verify/rust/verify.rs against verify/cases and
# the server's current-protocol output.
# Needs cargo with network access or the serde crates in the local cache.
set -eu
HERE=$(cd "$(dirname "$0")/.." && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/src" "$WORK/tests" "$WORK/cases" "$WORK/server"
cp -R "$ROOT/crates/core/src/generated" "$WORK/src/generated"
cp "$HERE/verify/rust/verify.rs" "$WORK/tests/verify.rs"
cp "$HERE"/verify/cases/*.json "$WORK/cases/"
cp -R "$HERE/verify/server/proto1" "$WORK/server/"
cat > "$WORK/Cargo.toml" <<'TOML'
[package]
name = "openodeon-generated-verify"
version = "0.0.0"
edition = "2024"
publish = false

[dependencies]
serde = { version = "1", features = ["derive"] }
serde_json = "1"
TOML
printf 'pub mod generated;\n' > "$WORK/src/lib.rs"
cd "$WORK"
rustfmt --edition 2024 --check src/generated/*.rs
cargo clippy --quiet --all-targets -- -D warnings
cargo test --quiet

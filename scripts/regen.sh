#!/bin/sh
# Everything generated from the schema, the API and the interface strings, in the order each
# step reads the one before:
#
#   pnpm regen
#
#   1. i18n update     the catalogs from the ids the tree uses, the pseudo-locales, the compiled JSON
#   2. codegen         Swift, Kotlin, Rust and JSON Schema from the schema, the apps' strings from
#                      the catalogs, the MCP tool list
#   3. openapi         apps/server/openapi/v1.json
#   4. sdk:generate    the SDK from that document
#   5. format          oxfmt over the tree
#
# It ends with what a translator still has to do (`pnpm i18n:check`): fill those in
# packages/i18n/catalogs and run it again, which carries them into the apps' strings.
set -eu
cd "$(dirname "$0")/.."

step() { printf '\nregen: %s\n' "$1" >&2; }

step "i18n update"
pnpm -s --filter @openodeon/i18n run update
step "codegen"
pnpm -s codegen
step "openapi"
pnpm -s openapi
step "sdk:generate"
pnpm -s sdk:generate
step "format"
pnpm -s format
step "i18n check"
pnpm -s i18n:check

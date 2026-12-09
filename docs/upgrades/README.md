# Upgrade notes

One note per release, `<version>.md`, linked from its manifest's `upgradeNote`. `scripts/release/cut.sh` writes it from `scripts/release/templates/upgrade-note.md` when it is missing; fill it in before the release is committed.

A note lists what `odeon upgrade` cannot do by itself: steps to take before or after, and every breaking REST or MCP change. In 0.x only the API and MCP tools may break between minors. Stored data never does, nor do blocks and feeds: `pnpm contract:breaking` holds them to the `ir.json` and `schema.json` of every release and accepts no recorded break.

## Recording a REST API break

This applies from the first release on. Until then `pnpm openapi:breaking` is not run in CI and `api-breaks.json` stays empty.

`pnpm openapi:breaking` fails on any breaking change to `/v1` that is not recorded. To make one on purpose in 0.x:

1. Run `pnpm openapi:breaking`. It prints an entry for each break.
2. Add the entries to `api-breaks.json`, with `release` set to the next minor (`0.N.0`, newer than every release in `deploy/releases`) and a `reason` that says what clients do instead.
3. Add a changeset that names the break. If the SDK's types change incompatibly, name `@openodeon/sdk` in it.

`cut.sh` lists the release's entries under "Breaking changes" in its upgrade note. After the release is cut, the check fails if the note no longer names each entry as `METHOD /v1/path`. From 1.0 no entry is accepted; a break needs a new path major.

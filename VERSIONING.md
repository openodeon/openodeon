# Versioning and upgrades

This is the policy for how openodeon versions what it stores and sends, how it releases, and how installs upgrade. The goal: an install can go from any supported release to the latest one without losing data, without breaking apps already on phones, and without downtime during an event.

Every change that touches stored data or a wire format ships with its migration in the same pull request.

No release exists yet: the repository holds one unreleased baseline, and the first release is `0.1.0`. This policy applies from that release on. Until then nothing has to stay compatible, and the baseline migration, protocol 1 and the version 1 of every entity and block are edited in place. What the policy names and is not built yet is marked "not built".

## What carries a version

| Thing | Version | Rule |
|---|---|---|
| Product release (server, admin, site, CLI, images) | One semver for the whole repo, e.g. `1.4.2` | Minor monthly, patch when needed, major at most once a year |
| Database | Ordered SQL migrations, stamped in the database | Forward only, expand then contract |
| Block | `type@major`, e.g. `lineup@1` | Every block is at major 1 and changes in place until the first release. Up migrations and down-converters are not built |
| Published website version | `schemaVersion` on the body, and on the site document and pages inside it | Never rewritten. Checked against the current schema on every read |
| Entities and custom collections | `schemaVersion` on every stored document | At 1, changed in place until the first release. Upgrade jobs and upcasting are not built |
| Sync protocol (snapshot and feed format) | Integer, e.g. `proto=1` | One protocol, `1`, changed in place until the first release. Serving older protocols is not built |
| REST API | Path major, e.g. `/v1` | Additive changes only inside a major |
| MCP tools | Tool name plus schema | Additive changes only. A breaking change means a new tool name |
| MIT packages (`schema`, `map-style`, `sdk`) | Their own semver through Changesets | Not published: `0.1.0` ships without them, and they stay private at `0.0.0`. A later release publishes them to npm from the same release |
| Plugins and designs (not built) | `engines: { "openodeon": "^1.4" }` | The server refuses an incompatible plugin at boot and says why |
| Instance config | `ODEON_CONFIG_VERSION` in `.env`, today `1` | `odeon doctor` refuses a version it does not know. `odeon config migrate` comes with version 2 |

## Releases

- Channels: `stable`, `beta` and `edge`. `edge` is to be built from every merge to main; nothing builds it yet.
- Each release holds a signed manifest (cosign), SBOMs, build provenance, a changelog and an upgrade note in `docs/upgrades/`. An install trusts the release keys `odeon init` pinned into it and the keys they sign into it by rotation statements, never keys that arrive with the manifests. A key declares whether its signatures are in the Rekor transparency log; for one that does, each signature needs its Rekor entry unless `--offline`, and the entry's time is what the key's validity is checked against. `odeon release verify` runs the same check without an install ([deploy/releases/README.md](deploy/releases/README.md#release-keys)). The development key never logs, is never in the keyring of a release that is not a prerelease, and an install refuses its signature on any other release. Images are not signed themselves: the manifest pins each by digest. They are pinned by local image id and not pushed until a registry is chosen.
- `deploy/releases/` holds a signed manifest per release: image digests, required database migration, minimum previous version, and protocol versions served.

### 0.x releases

0.x releases follow the same upgrade rules as 1.x:

- Every 0.x release can upgrade to the next one.
- Every 0.x release's database dump joins the CI upgrade job. The first release adds the first dump.
- Data never breaks. Only the REST API and MCP tools may break between 0.x minors, and each such change is listed in the upgrade note.

### LTS

- One LTS release per year, picked in the autumn after festival season.
- An LTS release gets security and data-loss fixes for 18 months.
- CI also upgrades the oldest supported LTS to the current code.

### Supported versions

- The latest stable release.
- Every LTS release less than 18 months old.
- App binaries for 24 months after their release (see below).

## Upgrading an install

`odeon upgrade` is the only supported upgrade path for a Compose install. A managed install that does not run on Compose takes the same signed release: its deploy verifies the manifest, runs the same migrate step and rolls the service. The steps below are `odeon upgrade`'s.

1. Reads the signed manifest and works out the path. Inside a major, any supported version jumps straight to the latest. Across majors, the path steps through the last minor of each major.
2. Runs `odeon doctor`: disk space, Postgres version, pending background migrations.
3. Takes a backup: `pg_dump` plus a manifest of the object store. It refuses to continue without one.
4. Loads the new images, runs schema migrations, then stops the old server and starts the new one, and swaps the site and Caddy once it is ready. A Compose install is down for the seconds in between.
5. Starts the release's data migrations as resumable background jobs. None exists yet.
6. On failure, the previous release keeps running. A failed migration file is rolled back in its own transaction; the files before it stay applied, which the previous release runs on (expand then contract). The old server never stopped, so nothing else changes. When the new server or site does not come up, the previous images go back on the migrated database. The upgrade does not restore its backup itself, since that would drop everything written since; the error prints the `odeon restore` command for it. A migrate error names a failed file only when the runner reports one; otherwise it gives the step's own error, the files that applied and the first still pending.

[deploy/cli/README.md](deploy/cli/README.md) has the steps as the code runs them.

Not built:

- `odeon freeze --until 2027-07-20` freezes an install for an event. During a freeze only security patches install, and only when the operator confirms.
- The admin shows when an update is available, its changelog and any security advisory. The check reads a static signed feed and sends nothing about the install. Air-gapped installs load the manifest by hand.

## Database changes

- Expand then contract. A release first adds the new column or table and writes to both old and new. A later release, at least one minor after, removes the old one. Versions N and N+1 can run on the same database, which allows rolling upgrades and rolling back code without touching data.
- Migrations are forward only. There are no down scripts.
- A data migration is idempotent and resumable, runs as a graphile-worker job in batches, and records its progress.
- From the first release, CI keeps a database dump from every supported release. Each pull request upgrades every dump to the current code and runs the test suite on the result.

## Content and blocks

- Stored documents and blocks carry their version, all at 1. Nothing is released, so a change edits them in place: there is no job that migrates them and no upcasting on read.
- A version's body is immutable and checked against the current schema on every read. Its content hash stays the hash of the stored bytes.
- Stored snapshots keep their names and stay fetchable; the server release is part of what names a build, so the first request after an upgrade compiles a new one.
- Removing a block type takes two steps. First it gets a fallback and a deprecation warning in the admin. It is removed in the next major.
- A variant that needs different data, or a query filter or enum value whose absence changes what an old binary shows rather than how it looks, is a new block major or a new block type. An old binary shows the default variant for one it does not know, ignores a filter it does not know and reads an enum value it does not know as unknown.
- `pnpm contract:breaking` compares `packages/schema/generated/schema.json` with the `schema.json` of every release in `deploy/releases/` and fails when the current schema rejects a document that release's accepted: a property that became required, a new required property, a narrowed type, a removed enum value, a tighter bound or pattern, additional properties forbidden. What it cannot compare fails too, and is named. No break is accepted.

## Apps already on phones

App users update slowly or never, so the server keeps supporting old binaries.

- Each request sends a client header:

  ```
  X-Odeon-Client: ios/1.4.2 (build 57; proto 1; caps <hash>; shell 0.3.0)
  ```

  The fields are platform, app version, build number, sync protocol version and a hash of the block capabilities the binary can render.
- Capability negotiation handles new blocks: the server falls back for blocks the binary can't render.
- Old binaries keep working for at least 24 months after their release.
- The snapshot carries `minSupportedBuild` for a forced update screen and `recommendedBuild` for a soft prompt. Kill switches and maintenance mode travel with it.
- The snapshot pointer states the protocol the server answers the app in. A binary that speaks an earlier one shows the forced update screen without the organiser setting anything: this is how a binary learns that its protocol is no longer served.
- The server's output in each supported protocol is kept in `packages/codegen/verify/server/`: a test of the server fails when it changes, and the Rust core's tests decode it with the generated decoders.
- `pnpm contract:breaking` also compares `packages/schema/generated/ir.json`, which the decoders are generated from, with the `ir.json` of every release in `deploy/releases/`. It fails when a binary of that release could not decode what the current server sends, or the current server could not read the stats a binary sends, given the decoders' leniency (unknown keys ignored, an unknown enum value or union tag kept as unknown, an unknown variant shown as the default): a type, field, feed or block type removed or renamed, a required field made optional, a field's type changed, a block's `children` flag or default variant changed, a block taken off the app surface. It accepts no recorded break. It also prints, without failing, each block variant, query filter, enum value and union tag that a pull request adds compared with the base branch's `ir.json`, for the reviewer (see [Content and blocks](#content-and-blocks)). CI runs it from the first release on; until then no release holds the files and it checks no break.
- Content changes never need a new app build. New app shells roll out to customer apps in rings (internal, canary, then batches) through the build agent, with a manual stop.
- An app keeps calling the API address it was built with, or the one its server's snapshot pointer sent it to, for its whole life. An organization that leaves an install takes its apps along: on its own domain with a DNS change, otherwise through the old install's `308` to the new one, which an install keeps for 24 months (`ODEON_MOVED_MONTHS`) after the move. The managed service keeps it at least that long.

## API and MCP

- Breaking REST changes wait for the next path major.
- A deprecated endpoint will send `Deprecation` and `Sunset` headers and keep working for at least 12 months. No endpoint is deprecated.
- The three checks below exist as scripts. CI runs them from the first release on, since until then there is nothing to stay compatible with.
- `oasdiff` fails a pull request that breaks the API inside a major: `pnpm openapi:breaking` compares `apps/server/openapi/v1.json` with the base branch's.
- In 0.x, a deliberate break is recorded in `docs/upgrades/api-breaks.json` for the next minor. The check accepts only recorded breaks, and fails once the release is cut if its upgrade note does not list them. Each release keeps its OpenAPI document in `deploy/releases/<version>/openapi.json`.
- The TypeScript SDK (`@openodeon/sdk`) is generated from the OpenAPI document and has its own semver. A break in the API is a break in the SDK, and its changeset says so.
- MCP tool changes are additive. A breaking change means a new tool name. `pnpm mcp:breaking` compares `apps/server/mcp/tools.json` with the base branch's and fails when a tool disappears or its input schema accepts less. Output schemas, titles and descriptions may change.
- The MCP server reports its version (the product release). Deprecated tools stay listed, with a warning in their description, until the next major: `apps/server/mcp/deprecations.json` names them.

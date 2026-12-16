# odeon

The operator CLI for an openodeon Compose install: `init`, `migrate`, `backup`, `restore`, `doctor`, `upgrade`, `mcp`, `site`, `limits`, `products`, and the operator's `admin`, `operator token`, `build-agents` and `org`. `freeze` and `config migrate` come later.

Node 24 runs the TypeScript directly, as in the other packages. From a checkout:

```sh
pnpm install
pnpm --filter @openodeon/cli odeon <command> [options]    # or: node deploy/cli/src/main.ts
```

It needs `docker` with Compose v2, and `cosign` for `upgrade` and for the release check in `doctor`.

Every command takes `--dir <install dir>`: a directory with `docker-compose.yml` and `.env`. The default is the current directory if it has `docker-compose.yml`, else `deploy/compose` of the checkout. Every command takes `--json` and then prints one JSON object on stdout: `{ "ok": true, "command": …, …result }` or `{ "ok": false, "error": { "code", "message" } }`. Progress goes to stderr. Exit codes: 0 success, 1 failure (including a failed doctor check), 2 bad usage.

The CLI talks to the install only through `docker compose` and the install's own image. It never connects to Postgres from the host. Database work runs in the `postgres` container (`psql`, `pg_dump`, `pg_restore`, so the client always matches the server's major), or in a throwaway `pgclient` container for an [external database](#external-database), and migration status runs the migration runner of the image the install runs. Inherited `ODEON_*` and `COMPOSE_*` variables are dropped before calling Compose, so `.env` is always what runs.

## Commands

### `odeon init`

```sh
odeon init --org-name "Chanclachella" --owner-email owner@example.org [--org-slug chanclachella] [--operator-email ops@example.org] [--env KEY=VALUE ...] [--release-keys <file>]
```

1. Pins the release keyring: copies `--release-keys` (default `<dir>/../releases/release-keys.json`, the keyring of the checkout the install comes from) to `<dir>/release-keys.json`, after checking it is a valid keyring. From then on `doctor` and `upgrade` trust only the keys in that copy and the rotations they sign ([deploy/releases/README.md](../releases/README.md#release-keys)). Refuses if `<dir>/release-keys.json` exists.
2. Writes `.env` from `.env.example` with four generated secrets (32 random bytes, hex: the two database passwords, `ODEON_AUTH_SECRET` and `ODEON_SECRETS_KEY`, see [Secrets](../compose/README.md#secrets)), the owner's email as `ODEON_ACME_EMAIL` (Caddy's ACME contact), and any `--env` values. Refuses if `.env` exists.
3. `docker compose up -d`. Compose builds the image from the checkout when `ODEON_IMAGE` is unset. `.env.example` turns on the `caddy` profile; pass `--env COMPOSE_PROFILES=` to start without Caddy. See [the Compose install](../compose/README.md) for the hostnames and DNS.
4. Waits for the migrate step and `/readyz`.
5. Creates the first organization and its owner (by email) as a member with role `owner`, through the organization service of the install's server image (see `odeon org`), and makes an instance admin with owner rights: the person of `--operator-email` when given (a hosted install's operator, who is not the organization's owner), else the owner (a self-hoster is both).
6. Prints how to sign in with an email code.

Missing name or email are asked for in a terminal; without one they are required flags. The slug defaults to the name, lowercased with dashes.

### `odeon migrate [--status]`

Runs the Compose `migrate` service: the image's migration runner as the owner role, then graphile-worker's own migrations for the job queue (schema `graphile_worker`) with the grants the server's role needs there, then creates or updates the server's login role. `--status` lists applied, pending, changed and newer-than-the-code migrations and exits 1 when anything is pending or changed. Its `workerSchema` field gives the job schema's applied and shipped revision.

### `odeon backup [--out <parent dir>]`

Refuses when Postgres is not healthy or migrations are pending or changed. Writes `<parent>/odeon-backup-<timestamp>/` (default parent `<dir>/backups`), mode 0700:

| File | Content |
|---|---|
| `database.dump` | `pg_dump -Fc`, run inside the postgres container (or `pgclient`). It includes the job queue (`graphile_worker` schema) and `job_runs`, so queued jobs and the progress of batch jobs come back with a restore |
| `objects.json` | the objects of the file store a restore must find: key, size, sha256. Organization export archives (`exports/`), which the server deletes a week after it made them, are left out |
| `files.tar` | the files volume. Local driver only: S3 objects stay in the bucket, and the backup holds only their list |
| `backup.json` | see below |

`backup.json` (zod schema in `src/backup-format.ts`):

```json
{
  "backupVersion": 1,
  "createdAt": "2026-11-09T13:56:43.198Z",
  "release": null,
  "image": "sha256:fd54…",
  "migrationHead": 1,
  "database": { "name": "openodeon", "owner": "odeon_owner", "postgresMajor": 17 },
  "secretsKeyIds": ["q3k9Zb1xTt0aVw2L"],
  "files": { "driver": "local", "count": 1, "bytes": 13 },
  "parts": {
    "database.dump": { "sha256": "…", "size": 36194 },
    "objects.json": { "sha256": "…", "size": 266 },
    "files.tar": { "sha256": "…", "size": 10240 }
  }
}
```

`release` is null for a development build. `migrationHead` is the highest migration applied to the database. `secretsKeyIds` are fingerprints of the install's `ODEON_SECRETS_KEY` and `ODEON_SECRETS_KEY_PREVIOUS`, the current one first, which the server writes to the database when it starts (`instance_settings`, `secrets.key_ids`); they say nothing of the keys, and the list is empty when no server ever ran on the database. The backup holds no secret of the install: keep its `.env` with it, somewhere a backup's reader cannot reach.

The object list is taken after the dump and before the archive. A file uploaded in between is in the archive and not listed. A file the server deletes in between (an organization's on its deletion, a map tile file no map names any more) may be named by the dump and missing from the list or the archive; with S3, an object deleted while the list is read is left out of it.

### `odeon restore <backup dir> [--force] [--other-secrets-key] [--missing-objects]`

A backup restores into an install that has the secrets keys it was made with: install with the backed-up install's `ODEON_SECRETS_KEY` (and `ODEON_SECRETS_KEY_PREVIOUS`) in `.env`, then restore the backup.

1. Checks the size and sha256 of every part.
2. Refuses when the backup's owner role or file driver differ from the install's. The dump's default privileges name the owner role, so set `ODEON_PG_OWNER_USER` to match before the first start. Refuses when the install lacks one of the backup's `secretsKeyIds`, unless `--other-secrets-key`: with another key the stored push and store credentials and OAuth client secrets cannot be read and are entered again, media URLs already handed out stop answering, and custom domains verified by a TXT record need their record changed.
3. Starts Postgres (an external database must answer). Refuses a backup with a higher migration head than the install's image knows, or from a newer release than `ODEON_RELEASE`.
4. With S3, checks that the bucket holds every object of `objects.json` with the same sha256, before anything changes: the bucket is not in the backup, so bring it back to the backup's time first (its object versions). `--missing-objects` goes on with a warning.
5. Refuses when the database has any table, unless `--force`, which drops and recreates the database.
6. Stops the server, creates the `odeon_app` group role if missing, runs `pg_restore --single-transaction --exit-on-error` in the postgres container (or `pgclient`), drops the read policies a backup by an owner without BYPASSRLS carries (see [External database](#external-database)), and unpacks `files.tar` into the files volume.
7. With the local driver, checks that every object in `objects.json` is in the restored volume with the same sha256.
8. Runs the migrate step, so an older backup comes forward to the install's release.
9. Releases the locks that workers of the backed-up install held on jobs (`graphile_worker.force_unlock_workers`). Those workers are gone; without this the jobs would wait for graphile-worker's four-hour stale-lock timeout. Batch jobs resume from the cursor stored in `job_runs`.
10. Starts the install and waits for `/readyz`.

### `odeon doctor`

Read-only. Every check runs, and the command exits 1 if any check fails.

| Check | Fails when |
|---|---|
| `config` | `ODEON_CONFIG_VERSION` is not one the CLI knows (1) |
| `secrets` | `ODEON_AUTH_SECRET` or `ODEON_SECRETS_KEY` is missing or shorter than 32 characters, the two are the same, or `ODEON_SECRETS_KEY_PREVIOUS` holds a short key, the current key or the auth secret ([Secrets](../compose/README.md#secrets)) |
| `api-host` | `ODEON_API_HOST` is set and is not the hostname of `ODEON_BASE_URL`. Skipped when it is not set |
| `proxy` | the `caddy` profile is on (`COMPOSE_PROFILES`) and `ODEON_ACME_EMAIL` is empty (Caddy does not start), or `ODEON_TLS_ISSUER` is not `acme` or `internal`. Warns when `ODEON_API_HOST` is not set. Skipped without the profile |
| `postgres` | the container is not healthy, or the major is not 17. For an external database: it does not answer, is not 17, the owner lacks CREATEROLE, or `unaccent` is not available; warns when the owner does not own the database or lacks CREATEDB (`restore --force` needs both), or an unused postgres container runs. The detail says whether TLS is on and whether the owner is subject to row-level security |
| `disk.database`, `disk.files`, `disk.backups` | less than 1 GiB free on the database volume, the files volume (local driver), or the backup directory. `disk.database` is skipped for an external database |
| `migrations` | pending migrations, or an applied file changed. A database ahead of the code only warns |
| `site-event` | never: warns when `ODEON_SITE_EVENT` names no event, or an event slug that several organizations use (ambiguous: the site then serves nothing on hosts without a domain of their own, and logs `site.config_invalid`). Skipped when it is not set |
| `jobs` | graphile-worker's schema is missing or older than the image needs. Warns when a job run failed or a job used up its attempts, and reports how many runs are unfinished. |
| `data-migrations` | never yet: none exist, so it reports "none" |
| `plugins` | never yet: no plugins exist, so it reports "none installed" |
| `server` | `/readyz` is not 200: migrations or the job schema pending, the database unreachable, or the in-process job worker stopped |
| `release-keys` | the pinned keyring (`--keyring`) is not a valid keyring. Warns when it is missing, or when no key in it is valid now |
| `release` | the install's release has a manifest and its signature does not verify against the pinned keyring, or the server does not run the image it pins. Skipped for a development build or without a pinned keyring, a warning when no manifest is found |

Images carry no signature of their own: the signed manifest pins each one by its digest, and the release check compares the image the server runs with it. A manifest signed with a development key verifies for a prerelease only.

### `odeon upgrade [--to <version>] [--channel stable|beta|edge]`

Release options, shared with `doctor`:

- `--releases <dir>`: the release source, `<version>/manifest.json` with its cosign bundle `manifest.json.bundle` next to it. Default `<dir>/../releases`, which is `deploy/releases` in a checkout.
- `--manifest <file>`: use these manifests instead (repeatable), for air-gapped installs.
- `--keyring <file>`: the pinned release keyring. Default `<dir>/release-keys.json`, which `odeon init` writes. Keys found in the release source are never trusted on their own.
- `--offline`: verify signatures against the keys only, without the Rekor transparency log, for an air-gapped install. Without it each signature of a key with `"transparencyLog": true` must have its Rekor entry, which needs network access, and the key's validity is judged at the entry's integrated time. A key with `"transparencyLog": false` (the development key) never has one, and its signatures verify the same with or without `--offline`.

Steps:

1. Refuses a development build (`ODEON_RELEASE` empty): upgrades start from a release.
2. Applies the release source's rotation statements (`<releases>/keys/*.json`) that a key of the pinned keyring signed, and writes the keys they add into the pinned keyring ([deploy/releases/README.md](../releases/README.md#release-keys)). A statement that names a trusted signer but breaks a rotation rule or does not verify stops the upgrade.
3. Verifies every manifest with `cosign verify-blob --key <key> --bundle manifest.json.bundle manifest.json` against the keys of the keyring (with `--insecure-ignore-tlog=true` for a key without `transparencyLog`, and for every key under `--offline`) before parsing it, then validates it and checks that the key that signed it was valid when it signed: at the integrated time of its Rekor entry when that was checked, else at the manifest's `releasedAt`. An unsigned manifest or a bad signature stops the upgrade.

Steps 2 and 3 are `odeon release verify`, which runs them without an install.
4. Works out the path (`src/upgrade-path.ts`, pure, unit tested): straight to the target inside a major; across majors, through the last release of each major; never to a release whose `minPreviousVersion` is newer than the running one, stopping at the newest release in between that allows the jump. A channel includes the more stable ones.
5. For each release on the path:
   1. `odeon doctor`. Any failure stops the upgrade.
   2. `odeon backup`. No backup, no upgrade.
   3. Pulls the server image by digest, or checks that a local image id is present, and the same for the site image (`images.site`) and, where Caddy runs, Caddy's (`images.caddy`). Runs the new image's migration status read-only and checks its migration head (and checksums, when the manifest lists them) against the manifest.
   4. Runs the migrate step with the new image. The old server keeps serving meanwhile: expand/contract migrations keep the old release working on the new schema.
   5. Recreates the server container on the new image and waits for `/readyz`, then checks that the container runs the expected image id. The server goes first: the old site works against the new server, which keeps serving the protocols the old site speaks.
   6. When the manifest has `images.site`, recreates the site on it and waits for its health check.
   7. Writes `ODEON_IMAGE`, `ODEON_SITE_IMAGE` and `ODEON_RELEASE` into `.env`.
   8. When Caddy runs and the manifest pins another Caddy image than the running one, recreates Caddy on it last, waits for its health check, and writes `ODEON_CADDY_IMAGE`. Listening stops for about a second.
   9. Starts the release's data migrations. None exist yet: `startDataMigrations` in `src/commands/upgrade.ts` is the hook.
6. On failure:
   - The migrate step failed: nothing else changes. The runner rolled the failing file back in its own transaction, the files of the release before it stay applied, and the old server, which never stopped, keeps running on them (expand/contract). The error (`migration_failed`) gives the migrate step's own error, the failed file when the runner reports one (`details.failed`; null when the step failed before running a file, say on a database connection error), the files of the release that stay applied (`details.applied`), the first file still pending (`details.firstPending`), and the `odeon restore <backup> --force --dir <install>` command for the backup just taken; running it puts the database back as it was before the upgrade and drops everything written since, so the upgrade never runs it itself.
   - The new server did not become ready, or the new site did not become healthy: starts the previous server and site images again. The database stays migrated, which the previous release can run on.
   - Caddy did not come up: puts the previous Caddy image back and fails with `caddy_failed`. The server and the site stay on the new release, which `.env` says.
   - If putting the previous images back fails too, the error names the backup.

**Downtime.** Compose cannot run two versions of a service on one port, so steps 5 and 6 stop the old container and start the new one. The server is gone from the stop until the new one answers `/readyz`, a few seconds on a small install, and `odeon upgrade` reports it as `downtimeMs`. Behind Caddy visitors do not see it: `lb_try_duration` holds their requests until the new container accepts connections, and the site serves from memory while the server restarts. Live streams drop and reconnect. Starting the new version next to the old one and moving traffic once it is healthy is not built. The upgrade never changes the install's `docker-compose.yml` or `Caddyfile`.

### `odeon release verify <release dir> --keyring <file> [--offline] [--json]`

Runs the verification `odeon upgrade` runs before it changes anything (steps 2 and 3 above), on a release source alone: reads the keyring, applies the rotation statements of `<release dir>/keys/` to it, and verifies every `<release dir>/<version>/manifest.json` against the result, with the Rekor entry required for keys with `"transparencyLog": true` unless `--offline`. It needs no install and writes nothing, not even the keyring. Exits 0 when everything verifies, 1 on the first failure (with its error code under `--json`), 2 on a usage error.

```sh
odeon release verify deploy/releases --keyring /srv/odeon/release-keys.json --json
```

With `--json` it prints `{ ok, command: "release", releasesDir, offline, keysAdded, keys, releases }`, where each release is `{ version, channel, signedBy, signedAt, logged }`. The hosted cloud's deploy runs this command against its own pinned keyring before it rolls out a release, so the cloud and a self-hosted install trust release keys the same way.

### `odeon mcp enable [--scopes <scope,...>] [--org-default on|off] | disable | status`

Turns MCP and API clients on or off. MCP is off on a new install. While it is off, `/mcp`, the OAuth discovery documents (`/.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server`), the sign-in and consent pages under `/oauth/` and Better Auth's provider endpoints (`/api/auth/oauth2/*`) all answer 404, and `/v1` refuses bearer tokens. Cookie sessions of the admin are not affected.

```sh
odeon mcp enable                                         # every scope a user's role allows
odeon mcp enable --scopes content:read,translations:write # cap every token to these scopes
odeon mcp status
odeon mcp disable
```

Per organization, under the install's switch:

```sh
odeon mcp enable --org-default off                        # organizations are off unless switched on
odeon mcp enable --org acme                               # acme on, with the install's scopes
odeon mcp enable --org acme --scopes content:read         # acme on, its tokens capped further
odeon mcp disable --org acme                              # acme off; its tokens answer 403 mcp_disabled
odeon mcp reset --org acme                                # acme follows the install's default again
odeon mcp status --org acme
```

- `--scopes` is an allow-list that caps every token, whatever the person granted at consent. Scopes: `content:read`, `content:write`, `content:publish`, `media:write`, `translations:write`, `import:run`, `audit:read`, `site:write`, `site:publish`, `app:write`, `app:publish`, `forms:read`, `forms:write`, `push:write`, `builds:write`, `insights:read`. A token never does more than its user's role allows either way. `enable` without `--scopes` removes the cap; `disable` keeps it on record.
- The CLI writes `mcp.enabled` and `mcp.scopes` in `instance_settings` with owner rights through the postgres container, and in the same transaction appends `operator.mcp_enable` or `operator.mcp_disable` (source `operator`, client `odeon`) to every organization's audit log. The server reads the settings on each request: the change applies at once on every replica, with no restart, and tokens issued before stop working while MCP is off.
- `status` prints `{ enabled, scopes, orgDefault, organizations }`, the organizations being those with a setting of their own, each with `effective: { enabled, scopes }`. Members can read the install's and their organization's through `GET /v1/instance/mcp`.
- The install's switch is the ceiling: off there is off for every organization, and its `--scopes` bound every organization's. `--org-default` (`mcp.org_default`, on when absent) is what an organization without a switch of its own gets while the install is on: a self-hoster's one organization follows the install. `--org <slug>` writes the organization's `mcp_enabled` and `mcp_scopes` with owner rights and appends `organization.mcp_update` to that organization's log only. `enable --org` without `--scopes` takes the install's list. An organization switched off cannot be chosen on the consent page, and its existing tokens answer `403 mcp_disabled` at their next request. The operator API sets the same with `PUT /v1/instance/organizations/{id}/mcp`. The switch is this install's term: an organization's export does not carry it.

Connecting an agent: point an MCP client at `<ODEON_BASE_URL>/mcp`. It registers itself (dynamic client registration), opens the sign-in page in the browser, and the person chooses which organization it acts in on the consent page. Without SMTP, sign-in codes are in the server log.

## External database

The database can be an external Postgres 17 (a managed one such as AWS RDS) instead of the Compose `postgres` service. In `.env`:

```sh
ODEON_PG_HOST=mydb.abc123.eu-west-1.rds.amazonaws.com   # as the containers reach it
ODEON_PG_PORT=5432
ODEON_PG_SSLMODE=verify-full   # empty, disable, no-verify (TLS without a certificate check) or verify-full
ODEON_PG_SSLROOTCERT=./global-bundle.pem   # with verify-full: the authority to check against; empty for the public ones
ODEON_PG_OWNER_USER=odeon_owner
ODEON_PG_OWNER_PASSWORD=...
ODEON_PG_DATABASE=openodeon
```

- The database must exist, owned by the owner role. The owner needs CREATEROLE (the migrate step creates `odeon_app` and the server's role) and CREATEDB for `restore --force`; it need not be a superuser. RDS's master user has both.
- `docker-compose.yml` points the migrate step and the server at that host. `odeon` starts no `postgres` container: it adds `--scale postgres=0` to `up` and `--no-deps` to `run`. A plain `docker compose up -d` needs `--scale postgres=0` too.
- psql, pg_dump and pg_restore run in a throwaway container of the `pgclient` service, `postgres:<major>-alpine` of the server's major (asked once per command), on the install's Compose network. The owner's credentials are passed as libpq `PG*` variables by environment, never on a command line. `ODEON_PG_SSLMODE=no-verify` is node-postgres's name; libpq gets `require`.
- `ODEON_PG_SSLMODE=verify-full` makes the migrate step, the server and the client tools check the database's certificate and that it names `ODEON_PG_HOST`. Without `ODEON_PG_SSLROOTCERT` the certificate must come from a public certificate authority (PlanetScale's does): the server checks against the ones Node carries, the client tools against the ones in the `pgclient` image. AWS RDS signs with its own authority: download its [certificate bundle](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/UsingWithRDS.SSL.html) into the install directory and name it in `ODEON_PG_SSLROOTCERT` (a path that starts with `/` or `./`). `docker-compose.yml` mounts the file read-only in the three containers, and only certificates it signs are then accepted. `require` and `verify-ca` are refused, because node-postgres and libpq read them differently.
- An owner that is not a superuser and has no BYPASSRLS (RDS's master user) is subject to the row-level security the tenant tables force on their owner. The CLI reads tenant tables across organizations one organization at a time (`acrossOrgsSql` in `src/owner-rls.ts`; new commands that do such reads must use it too). `odeon backup` adds an owner-only read policy (`odeon_backup_read_<token>`) to each such table for the length of the dump, one table at a time with a 10-second lock timeout, runs `pg_dump --enable-row-security` with the token as a session setting, and drops them; `odeon restore` drops the copies the dump holds.
- The backup format is the same in both modes: a backup of an external database restores into a Compose install and the other way round, provided `ODEON_PG_OWNER_USER` matches (name the RDS master user `odeon_owner`).
- `restore` stops and starts the Compose `server`. A server that runs elsewhere must be stopped there first.

A nightly backup of such an install with S3 files, from a host with Docker and the install directory:

```sh
odeon backup --dir /srv/odeon --out /var/backups/odeon --json
```

`.env` there needs the database settings above, `ODEON_FILES_DRIVER=s3` with the `ODEON_S3_*` settings (the object list is read from the bucket), `ODEON_IMAGE` (migration status and the object list run in the image), and `ODEON_APP_DB_PASSWORD`, `ODEON_AUTH_SECRET` and `ODEON_SECRETS_KEY`, which Compose requires to read the file at all.

## Background jobs

The server runs the job worker (graphile-worker) in its own process, so the Compose install stays Postgres, the migrate step, the server, the site and Caddy. The settings in `.env` for it and for the database pools:

- `ODEON_WORKER_ENABLED` (default `true`): `false` turns the in-process worker off.
- `ODEON_WORKER_CONCURRENCY` (default `2`): jobs run at once in each of the worker's two lanes, so twice as many in all. The `prompt` lane runs what is due at a given time (scheduled publications, pushes, domain checks, mail), the `bulk` lane what takes as long as the organization is large (imports, map tile cuts, exports, deletions, nightly cleanups). Bulk jobs never take a prompt slot; an organization runs one bulk job at a time; and the next free slot of a lane goes to the organization with the fewest jobs waiting in it, so one client's backlog does not delay another's job by more than about one job. graphile-worker's own queries hold up to `2 + max(2, ODEON_WORKER_CONCURRENCY)` Postgres connections: one per lane that listens for new jobs, the rest for the short queries of both.
- `ODEON_DATABASE_POOL_SIZE` (default `10`): Postgres connections the server's requests hold at most, besides the jobs' (`2 × ODEON_WORKER_CONCURRENCY + 2`) and two for `/readyz`. A request waits at most 5 seconds for one, then gets `503 database_unavailable`.
- `ODEON_DATABASE_STATEMENT_TIMEOUT_MS` (default `30000`): how long one statement of a request may run before Postgres cancels it. Jobs have no such limit. Behind a transaction pooler the server does not send it: the limit is the server role's own (below).
- `ODEON_SERVER_TASKS` (default `1`): how many server tasks the install runs side by side. Ticketing lets each process create at most `min(4, floor(0.4 × ODEON_DATABASE_POOL_SIZE))` orders of one event at once, divided by this number (at least 1), and run at most `floor(0.6 × ODEON_DATABASE_POOL_SIZE)` ticketing writes at once; past either a buyer's request answers `429 sales_busy` with `Retry-After`.

A server process holds at most 23 Postgres connections with these defaults: 10 for requests, 6 for the jobs, 2 for `/readyz`, 4 for graphile-worker's own queries and 1 that listens for feed changes. Postgres's `max_connections` must cover that for every server and worker process, plus the migrate step and `odeon`'s own.

A refused connection does not end the process. The jobs' pools try a failed connect again for about 31 seconds, a request gets `503 database_unavailable`, and every pool logs its connection errors (`db.pool_error`, `db.connect_retrying`). A promise that rejects with nobody waiting for it is logged as `process.unhandled_rejection`.

A larger setup turns it off on the server and runs one or more worker containers from the same image, with the server's environment and the command `node apps/server/src/worker.ts`. That process runs only the worker and answers `/healthz` and `/readyz` on `ODEON_PORT`, so the image's health check works unchanged. Both stop gracefully on `SIGTERM`: no new jobs are taken, running jobs get five seconds before their abort signal fires, and a batch job stops between batches and resumes from its cursor later. Either exits within 9.5 seconds, under Docker's default grace period of 10.

If the server or a worker container is killed (not stopped), the jobs it was running stay locked until graphile-worker's stale-lock timeout, four hours. `odeon restore` releases such locks; on a live install, `SELECT graphile_worker.force_unlock_workers(ARRAY['<worker id>'])` with the dead worker's id (`locked_by` in `graphile_worker.jobs`) does the same.

### Behind a transaction pooler

With an external database, `ODEON_PG_POOLER_PORT` in `.env` names the port of a transaction pooler (PgBouncer in transaction mode) on `ODEON_PG_HOST`, such as PlanetScale's 6432. `docker-compose.yml` then gives the server `ODEON_DATABASE_URL` on the pooler's port and `ODEON_DATABASE_DIRECT_URL` on `ODEON_PG_PORT`. A server that gets the two from elsewhere is behind a pooler when the second is set and differs from the first.

- Through the pooler: every pool of the server and of a worker container, that is requests, jobs, `/readyz` and graphile-worker's own queries. graphile-worker runs without prepared statements, with or without a pooler.
- Direct: one connection per process, which listens (`LISTEN`), because a transaction pooler delivers no notifications. It hears the feed changes for the live streams and graphile-worker's notice of new jobs, and wakes the worker. It is replaced every 12 to 18 hours, and there are two for a moment while it is. The migrate step and `odeon` connect as the owner, direct.
- PgBouncer refuses session settings at connect, so the server sends none and the statement timeouts are the server role's own settings. Set them once, as the owner:

  ```sql
  ALTER ROLE "odeon_server" SET statement_timeout = '30s';
  ALTER ROLE "odeon_server" SET idle_in_transaction_session_timeout = '60s';
  ```

  The role is `ODEON_APP_DB_USER`. Without them Postgres cancels no statement of the server, and at start the server logs `db.pooled_without_timeouts` with the statements to run. `ODEON_DATABASE_STATEMENT_TIMEOUT_MS` then sets nothing but the value in that log line. The role's statement timeout bounds a job's statements too, which without a pooler have no limit.
- Sizing: a process opens up to 22 client connections to the pooler with the defaults (the 23 above without the listener), so PgBouncer's `max_client_conn` must cover 22 per server and worker process. Its pool size for the server's role, plus the direct connections (one per process, two while one is replaced), plus the migrate step's and `odeon`'s, must stay under Postgres's `max_connections`.

## Media

The server renders resized images (variants) itself, with sharp, at most `ODEON_MEDIA_RENDER_CONCURRENCY` (default 2) at once. A variant is rendered once, on the first request for it, and kept in the file store under `media-variants/`, next to the files themselves: on the `files` volume with the local driver, in the bucket with S3. Later requests read it from there, whichever server process answers. Stored variants are removed with their organization and can be deleted at any time: the next request renders them again. Media URLs are signed with a key derived from `ODEON_AUTH_SECRET`: rotating it changes every media URL, and apps download each image again.
## Streets on maps

A map with streets draws them from its own tile file: a PMTiles archive cut to the map's area, zooms 0 to 15, at most 64 MB. The server cuts it, in a background job, from the archive `ODEON_MAP_TILES_SOURCE` names: a clustered PMTiles v3 archive in the Protomaps basemap schema, as an `https` URL it reads with range requests or a path inside the server container. Unset (the default), maps have no streets, the admin says why, and nothing is fetched from anyone.

- A public planet build works as it is: `ODEON_MAP_TILES_SOURCE=https://build.protomaps.com/<YYYYMMDD>.pmtiles` (the list is at `https://build-metadata.protomaps.dev/builds.json`; builds are removed after a while, so pin one you have copied, or host your own). The server then reads from that host when a map's area changes. Visitors' browsers and phones never do: they read the map's own file from your install.
- A file: put the archive (a planet, or a country cut with `pmtiles extract`) on a volume mounted into the server container, and name its path. A worker container needs it too.
- The file is read in place, a few dozen range requests per map, and must stay the same while a map is cut from it; one replaced mid-read fails that build, which is retried.
- After replacing the source, `POST /v1/maps/{id}/rebuild-tiles` (the admin's button, or the `maps_rebuild_tiles` tool) cuts a map's file again. A change of a map's area or background does it by itself.
- Tile files live in the files volume or bucket under `map-tiles/<org id>/`, one per map with streets (maps with the same area share one), and are backed up with them. A file a map stops naming is removed an hour later.
- The server logs `"mapTiles":"source"` (or `"none"`) in `server.listening`, and each build as `map.tiles_ready` with its requests, bytes and time, or `map.tiles_failed` with its code.

## Visitors' countries

The website's insights can count each day's visitors by country. The server finds the country of a visitor's address in a local database, in memory, and drops the address; no one else is asked. Unset (the default), no country is counted and the admin says so.

- The database is the `user-country` CSV of [ip-location-db](https://github.com/sapics/ip-location-db), IPv4 and IPv6 in one file of about 26 MB, published daily under the [PDDL 1.0](https://opendatacommons.org/licenses/pddl/1-0/), which asks for no attribution and no account. `scripts/fetch-country-db.sh <dir>` downloads it, checks it against the published SHA-256 and replaces the old file only once the new one checks out.
- Put it on a volume mounted into the server container and name its path in `ODEON_COUNTRY_DB`. The server reads it on the first page view after it starts (under a second) and holds about 13 MB of ranges. Restart the server to read a newer file; a monthly refresh is plenty for a country.
- A file that cannot be read is logged once as `insights.country_db_failed`, and no country is counted until a restart. An address in no range (private, reserved, not announced) counts as unknown (`ZZ`).
- A country header set by a CDN in front of the site (`CF-IPCountry`, `CloudFront-Viewer-Country`) is not read: anyone reaching the site without the CDN could set it, while the address the server counts is the one the site saw.
- The server logs `"countryDb":"file"` (or `"none"`) in `server.listening`.

## Feed responses

When a set-time change goes out, every connected app re-syncs the same feed within a second or two. The server answers identical feed reads (same feed, edition, locale, cursor, limit and protocol) from one computation: requests that arrive while it runs share it, and its result is served again until that feed changes. Responses are exactly those of a computation of their own; a feed change is never answered from a response computed before it. Settings in `.env`:

- `ODEON_FEED_SHARE` (default `true`): `false` turns sharing off.
- `ODEON_FEED_CACHE_TTL_MS` (default 30000, at most 60000): how long a computed response is served again at most. A change of the feed drops its responses at once; the lifetime bounds what no change announces, such as a suspension, a deleted edition or the event's locales, which feed reads show this much later. `0` keeps none (requests in flight are still shared).
- `ODEON_FEED_CACHE_MAX_ENTRIES` (default 1000) and `ODEON_FEED_CACHE_MAX_BYTES` (default 64 MiB): what one server process keeps at most, least recently used out.

Sharing needs the live channel's database listener; while it is disconnected every read is computed on its own. Each replica keeps its own responses and needs no coordination. The server logs `feed.cache` lines with hits, shared computations and evictions.

### `odeon admin add|remove <email>`, `odeon admin list`

The install's instance admins: who may create organizations and call the operator API with a session. Written with owner rights through the postgres container. `add` creates the account when the address has none, so the person signs in by email code right away. Each change writes `operator.admin_add` or `operator.admin_remove` in every organization's log.

### `odeon operator token create --name <name>`, `list`, `revoke <id|name>`

Tokens of the operator API (`/v1/instance`), for a console that manages the install's organizations. `create` prints the token once (`odeon_op_` and 43 url-safe characters); the database keeps its sha256. `list` shows each token's creation, last use (to the minute) and revocation; `revoke` stops one at once. Written with owner rights: the server's role only reads tokens and records their last use. Issuing and revoking write `operator.token_create` and `operator.token_revoke` in every organization's log.

### `odeon build-agents add --name <name> [--platform ios,android]`, `list`, `revoke <id|name>`

Tokens of the machines that build the install's native apps (`apps/build-agent`). `add` prints the token once (`odeon_ba_` and 43 url-safe characters); the database keeps its sha256. Without `--platform` the token builds both. `list` shows each agent's platforms, when a machine last used it (to the minute) and its revocation; `revoke` stops one at once, and agents are never deleted, since builds name the one that built them. The machine that holds a token is handed the store credentials and signing keys of every organization's real builds, so this is the operator's alone: the admin does not show or issue these tokens, and issuing and revoking write `operator.build_agent_add` and `operator.build_agent_revoke` in every organization's log.

### `odeon org create --name <name> --owner-email <email> [--slug <slug>]`, `list [--q <text>]`, `suspend <slug> [--reason <text>]`, `resume <slug>`

The organization lifecycle, run inside a fresh container of the install's server image (`apps/server/src/operator-cli.ts`) with the same service as the operator API, the server's database role and its job queue. `create` invites the owner: the invitation is mailed by the `organizations.invite_mail` job when SMTP is set; either way the owner signs in with that address by email code (which makes their account) and accepts it in the admin. `suspend` makes the organization dark on every public surface (see the ADR), and `resume` brings it back. Each writes its entries (`organization.create`, `invitation.create`, `organization.suspend`, `organization.resume`) with client `odeon` in the organization's log. An image older than these commands answers `image_too_old`.

### `odeon org export <slug> --out <dir>`

One organization's data as an archive another install can import: its rows in every tenant table, its members' accounts and open invitations, and its files from the file driver (local or S3), with a manifest of versions, counts and sha256 per part. On a shared install this is how one client leaves, where `odeon backup` covers every organization.

```sh
odeon org export acme --out ./exports
# export 3a5d8617-…: ./exports/acme-3a5d8617-….tar
```

- It starts the `organizations.export` job (as `POST /v1/instance/organizations/{id}/exports` does), so the server's worker must run, waits for it, then copies the archive out of the file driver into `--out`, from a server image container running as you, and checks its sha256. The archive stays on the install, outside the organization's files and limits, for 7 days.
- Push and store credentials are not in the archive: they are sealed with this install's key. The manifest lists them (`secretsToReenter`) to be entered again on the other install. Limits, OAuth clients and tokens, sessions and build agents are left out too (see the ADR for every table).
- It works on a suspended organization, and is refused for one being deleted.

### `odeon org import <archive>`

Imports an archive as a new organization of this install, with owner rights, in a fresh container of the server image (the owner's connection is passed to it by name, never on a command line) and with the install's file driver.

- Refused, with nothing written, when the archive was changed (`archive_invalid`), when this install's migrations are not the archive's (`migration_mismatch`: import into an install of the archive's release, then upgrade; a newer install does not migrate an older archive), or when the organization's id or slug, a verified hostname, an app identity (bundle or application id) or a live event slug is in use here.
- Members' accounts are matched by email and created when absent. The organization's id, rows and files are the source's; feed positions are new, and the organization's feed epoch is raised so apps and sites that kept a cursor from the old install sync once in full instead of skipping rows.
- Work that was waiting on the old install's queue does not move: unfinished job runs fail, unfinished builds are cancelled, scheduled push notifications come back as drafts.
- While the rows go in, server writes to the same tables wait (reads go on). On Linux, the server image's user (uid 1000) must be able to read the archive.
- It prints the command the old install's operator deletes the organization with, `--moved-to` this install's `ODEON_BASE_URL` included: the apps the old install still serves are then sent here.

### `odeon org delete <slug> --export <export id> [--confirm <slug>] [--moved-to <url>]`, `odeon org deletion <slug>`, `odeon org moved <slug> --to <url|none>`

Deletes an organization that has a finished, unexpired export, after you type its slug (or with `--confirm <slug>` when not on a terminal). It turns `deleting` at once: dark like a suspended one, with its memberships and invitations removed so nobody signs in to it. The `organizations.delete` job then removes its rows (through `odeon_purge_org_rows`, which works with an owner that does not bypass row-level security), its files, the organization, and the accounts left in no organization (instance admins aside); its domains are released with its rows. Its export archives stay until they expire. `deletion` prints the record, which outlives the organization: who, when, which export, how far the job is, and where its apps go.

`--moved-to` is the API address of the install that imported the organization, as its `odeon org import` printed it. From the deletion on, every request of an app of one of its events is answered `308` to the same path there, for 24 months (`ODEON_MOVED_MONTHS`), so apps built on this install's address keep working after the move. `odeon org moved` sets or changes it later (`none` stops it), also once the organization is gone; setting it starts the 24 months again.

### `odeon org support <slug> --email <email> [--minutes <1-480>]`

Time-boxed support access for a staff address: a membership with the role `support` for 60 minutes by default, with no approval by the client. It sees and fixes content, the website, the app and settings, but cannot manage members, replace credentials, read form submissions, send push notifications or start builds; it is not counted by the members limit and works on a suspended organization. The client sees it in the admin's members list with its end and can end it. Grant and end are in the organization's audit log as `operator`. The staff member signs in by email code at the link printed.

## Operator entries in the audit log

`odeon init`, `backup`, `restore`, `upgrade`, `mcp enable|disable`, `admin`, `operator token`, `build-agents` and `org` (`organization.export`, `organization.delete`, `organization.import`, `support_access.grant`) act on the organizations' data or access with owner rights, so each writes an entry with source `operator` and client `odeon` in the audit log of every organization it touched: `organization.create` for the organization `init` creates, `operator.backup` (before the dump, so the backup holds it; the backup is refused if it cannot be written), `operator.restore` and `operator.upgrade` (after the data is in place; a failure only warns), `operator.mcp_enable` and `operator.mcp_disable` (in the same transaction as the change). The `org` and `operator token` commands write the entries listed with them above. The summary names the command, the operating-system user and the release. Organizations see them in `GET /v1/audit`. `migrate` and `doctor` write none.

## Instance admins and creating organizations

Only instance admins may create organizations. Better Auth's `allowUserToCreateOrganization` (in `apps/server/src/auth.ts`) checks for a row in `instance_admins`, a table with one row per admin user (`user_id`, `created_at`).

A table rather than a `role` column on `users`: `users` belongs to Better Auth, and the role column comes with its admin plugin, which adds more columns and endpoints we do not use. The table is easy to drop or fold into something else later. The server's role can only read it, so no API call or server bug can make someone an instance admin. `odeon init` adds the first one with owner rights, and `odeon admin add|remove` manages them. The operator API also takes an operator token (`odeon operator token create`) instead of an instance admin's session; organizations are created with `odeon org create` or `POST /v1/instance/organizations`.

## Image references

A manifest pins each image in one of two forms:

- `registry/name@sha256:<digest>`: the normal form for a release. The digest is the registry manifest digest. `odeon upgrade` pulls it, Docker checks the content against the digest, and the same string goes into `ODEON_IMAGE`.
- `sha256:<image id>`: an image already on this Docker host, for example loaded with `docker load` on an air-gapped host, or built locally in the tests. The image id is the digest of the image config, which lists every layer's digest, so it pins the content just as firmly. It is never pulled. Compose accepts it as `ODEON_IMAGE` directly.

`docker image inspect --format '{{.Id}}'` prints the image id, not a registry digest. A locally built image has no registry digest until it is pushed, so the tests use image ids.

## Tests

```sh
pnpm --filter @openodeon/cli test           # unit: upgrade path, manifest, signatures (needs cosign), backup.json, .env
pnpm --filter @openodeon/cli test:compose   # a real Compose install; needs Docker and cosign, about a minute
```

The Compose test copies `deploy/compose` into a temporary directory and runs it under a random project name and ports, without the `caddy` profile, then removes it with `down -v`. It runs `init`, signs in and uploads a file, checks the in-process job worker started, then `doctor`, `backup`, wipes the volumes, `restore`, `doctor`, and checks that the organization, the file, a queued job (now unlocked) and a job run's cursor survived.

For upgrades it builds three server images. "0.1.0" is built from the checkout. "0.2.0" is that image plus one migration. "0.3.0" adds a migration that creates a table and then one that fails. Each release also has its own site image, the checkout's relabelled so its id differs. Their manifests pin local image ids and are signed with a throwaway cosign key by `scripts/release/sign.sh`, offline, into bundles. The test checks that a tampered manifest is refused, that 0.1.0 → 0.2.0 runs the new server and site images and the migration, that the failing 0.3.0 leaves 0.2.0 running on the database as it is (the earlier migration's table stays, the failed one left nothing) and names the backup's restore command, and that a release whose site never becomes healthy puts the 0.2.0 server and site back.

`test/compose/caddy.test.ts` (`pnpm --filter @openodeon/cli test:compose -- caddy`) runs `odeon init` with the `caddy` profile on, on its own project name and ports, with `ODEON_TLS_ISSUER=internal` and server and site images built from the checkout. It checks that the API host reaches the server, that `/internal/*` is not reachable from outside on any host, that a platform hostname and a custom name verified with `odeon site domains verify --skip-dns` reach their own event, that the event's other names redirect to its primary one, that a handshake for an unknown or pending name fails, that plain HTTP redirects to HTTPS, that `/_/media/` serves an image, and that a visitor on a network outside Compose's posts a form through Caddy: the server stores the visitor's own address prefix, not the `X-Forwarded-For` they forged, and its rate limit refuses the sixth post. Caddy's swap by `odeon upgrade` is not exercised by a test.

`test/compose/mcp.test.ts` (`pnpm --filter @openodeon/cli test:compose -- mcp`) runs on its own project name and ports with a server image built from the checkout: `odeon mcp status` on a new install, `/mcp` answering 404, `odeon mcp enable --scopes ...` making `/mcp` answer with an OAuth challenge and the discovery documents appear without a restart, the audit entry, `disable`, then `--org-default off` and `enable|disable|reset|status --org` with the organization's entries.

`test/compose/operator.test.ts` (`pnpm --filter @openodeon/cli test:compose operator`) runs on its own project name and ports with server and site images built from the checkout: `init --operator-email`, `admin add|list|remove`, `operator token create|list|revoke` with the token against `GET /v1/instance`, `org create|list|suspend|resume` (which run `apps/server/src/operator-cli.ts` from the image), `limits set` of every limit with the usage the operator API then answers, `org support`, and `org export`, `org delete` with `org deletion` until it is done, and `org import` of the archive back into the install.

`test/compose/external-db.test.ts` (`pnpm --filter @openodeon/cli test:compose external-db`) runs a Postgres 17 that is not the Compose service, with an owner that has CREATEROLE and CREATEDB and neither SUPERUSER nor BYPASSRLS: `init --operator-email` on it (no postgres container starts), `doctor`, `migrate --status`, `limits` (every limit), `admin`, `operator token`, `org`, `backup` (no read policy left behind), `restore --force` into it, the same backup restored into a plain Compose install, and that install's backup restored back into the external database; then `org export` of an organization on it, `org import` into the plain install, `org delete` on the external database (its rows purged through row-level security) and `org import` back into it.

What this does not exercise: pulling from a registry, a transparency log, and S3 backups. Those need a registry, published images and network access, and come with the release pipeline.

## Manifest schema

`src/manifest.ts` holds the zod schema. `deploy/releases/manifest.schema.json` is generated from it:

```sh
pnpm --filter @openodeon/cli manifest-schema             # write
node deploy/cli/scripts/manifest-schema.ts --check         # fail if out of date
```

### `odeon site domains verify <hostname> --skip-dns [--org <slug>]`

Marks a custom domain verified with owner rights, without checking DNS. It is for installs whose server cannot resolve public DNS: everywhere else the server verifies a domain from its DNS records, when the organizer asks and on a schedule. The command refuses to run without `--skip-dns`.

```sh
odeon site domains verify www.example.com --skip-dns
odeon site domains verify www.example.com --skip-dns --org acme   # when two organizations added the name
```

- The name must have been added to an event first, in the admin or through `POST /v1/site-domains`. A name held by another event is refused (`domain_taken`).
- In one transaction it sets the domain `verified`, removes its scheduled DNS check, and appends `operator.site_domain_verify` (source `operator`, client `odeon`) to the organization's audit log. The name routes at once. Without the scheduled check the name is not looked at again until someone asks for a check in the admin, which starts the daily checks again.

### `odeon limits set [--org <slug>] <limit> <n|none>` and `odeon limits list`

Per-organization limits. A new install has none: an absent limit means no limit, which is what a self-hoster wants.

| Limit | What counts |
|---|---|
| `custom_domains` | custom domains of the organization's websites, an apex and its `www` counting once |
| `storage_bytes` | bytes kept with the file driver: media originals, uploaded and imported files, map tile files (each once); not media variants or build files |
| `events` | events not deleted |
| `members` | members plus open invitations; the operator's own owner invitations count but are never refused |
| `live_streams` | open live streams (`/v1/live`) of the organization's editions, in each server process |

```sh
odeon limits set custom_domains 3                     # the install's default
odeon limits set --org acme custom_domains 10         # one organization's override
odeon limits set --org acme storage_bytes 53687091200 # 50 GiB, in bytes
odeon limits set --org acme custom_domains none       # back to the default
odeon limits list
```

- The default is `limits.<limit>` in `instance_settings`. An override is a row of `organization_limits`. `none` removes either. Values are whole numbers up to 2^53 - 1.
- The operator API sets overrides too (`PUT /v1/instance/organizations/{id}/limits`, or `limits` when creating an organization), as the server's role inside that organization; no route of an organization does. The organization sees its usage against each limit, read-only, in the admin (Organization, Usage and limits) and at `GET /v1/usage`.
- Past a limit, the call that would add fails with `403 limit_reached` and `limit` naming it; a live stream is refused with `503 live_full`, as when the process is full. An organization already past a lowered limit keeps what it has.
- `live_streams` holds per server process, like `ODEON_LIVE_MAX_SUBSCRIBERS`: with several server tasks an organization can open up to that many times its limit.
- Each write appends `operator.limits_set` to the audit log: of the organization for an override, of every organization for the default. The server reads the limits on each request, except the live channel, which keeps an edition's limit for a minute.

### `odeon white-label enable --org <slug> | disable --org <slug> | status`

Takes the "Built with openodeon" line off an organization's website footer, its checkout, order and ticket pages and its ticket confirmation emails, or puts it back. Every organization has the line unless it is switched off here.

```sh
odeon white-label status
odeon white-label enable --org acme
odeon white-label disable --org acme
```

- `enable` needs a commercial license on the install: `ODEON_LICENSE` in `.env`, a token signed by openodeon that gives white-labeling. Without one it fails with `license_required`. `disable` needs none.
- The server checks the license at each use, against the public keys in `packages/core/src/license/token.ts`. When it ends, every organization shows the line again and the switches stay as they are (`status` says so). After adding or changing `ODEON_LICENSE`, restart the server: `docker compose up -d`.
- The switch is `organizations.white_label`. The operator API sets it too (`PUT /v1/instance/organizations/{id}/white-label`, `{ "enabled": true }`, `403 license_required` without a license), and `GET /v1/instance` shows the install's license. Each change appends `organization.white_label_update` to that organization's audit log.
- A website shows the change within a minute; mails sent after it follow it.
- An organization's export does not carry the switch: the other install's operator sets it.

### `odeon products default <site,app|site|app|none>`, `contact-url <url|none>`, `set --org <slug> <event slug> <site|app> <on|off|default>`, `list`

Whether each event has its website (`site`) and its app (`app`). A new install sets nothing, so every event has both, which is what a self-hoster wants. An install that sells them per event sets the default to `none` and turns them on per event.

```sh
odeon products default none                           # events have neither unless set
odeon products contact-url https://example.com/plans  # where the admin sends organizers
odeon products set --org acme summer-fest site on     # one event's override
odeon products set --org acme summer-fest app default # back to the default
odeon products list
```

- The default is `products.default` in `instance_settings`, the list of products on; the contact address is `products.contact_url`. An override is a row of `event_products`; `default` removes it.
- The operator API sets overrides too (`PUT /v1/instance/organizations/{id}/events/{eventId}/products`, `{ site, app }`, each true, false or null), as the server's role inside that organization, and lists an organization's events with their products and where each comes from (`GET /v1/instance/organizations/{id}/events`); `GET /v1/instance` answers the default and the contact address. No route of an organization writes them. The admin reads an event's `products` and the contact address (`GET /v1/me`, `instance.products.contactUrl`).
- A product off freezes it: its writes and publishing answer `403 product_disabled` with `product`, while nothing is deleted, reads work and what is live stays live. Taking things down and the app's controls stay allowed. [CONTRACT.md](../../CONTRACT.md#products-per-event) lists what each product covers.
- Each write appends `operator.products_set` to the audit log: of the organization for an override, of every organization for a setting of the install. The server reads them on each request. They are this install's terms: an organization's export does not carry them.

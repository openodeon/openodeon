# Upgrading to {{version}}

Run `odeon upgrade` (see `deploy/cli/README.md`). It verifies the signed manifest, runs `odeon doctor`, takes a backup, migrates the database and switches the server to the new image.

## Before you upgrade

Nothing beyond what `odeon upgrade` checks.

<!-- List anything the operator must do first: free disk space, config changes, a minimum
     previous version, a Postgres upgrade. Delete this comment. -->

## Manual steps

None.

<!-- Steps `odeon upgrade` cannot do, in order, with the exact commands. Delete this comment. -->

## Breaking changes

{{breakingChanges}}

<!-- 0.x: only the REST API and MCP tools may break between minors, never stored data. List every
     breaking endpoint or tool with what replaces it. REST breaks come from
     docs/upgrades/api-breaks.json; `pnpm openapi:breaking` checks each is listed here. Delete this
     comment. -->

## Database

Migrations up to {{migrationHead}}. Data migrations: none.

## Apps already on phones

Sync protocols served: {{protocols}}.

# Changesets

No release exists yet, so no changeset is needed until `0.1.0` is cut. From then on:

Every user-facing change gets a changeset: `pnpm changeset`.

- Name a package only when the change touches one of the MIT packages, `@openodeon/schema`, `@openodeon/map-style` or `@openodeon/sdk`. Its version is bumped when the release runs `changeset version`.
- For anything else (server, admin, site, CLI, database), make an empty one: `pnpm changeset --empty`, then write the summary in the file. It still goes into the release changelog.

The product itself has one version, the root `package.json` `version`, set by `scripts/release/cut.sh`. The other workspace packages are in `ignore` in `config.json`. `scripts/release/check.ts` fails (in CI from the first release on) when that list does not match the packages that are not MIT.

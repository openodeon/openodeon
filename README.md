# openodeon

openodeon is a platform for festivals, venues, sports events and conferences. Organizers manage their data in one place, and that data feeds their website and their native iOS and Android apps. Pages on both are built from blocks.

The whole stack is self-hostable. Postgres is the only required service.

## Ways to run it

| | What it is | Who it suits |
|---|---|---|
| The Compose install ([deploy/compose](deploy/compose/README.md)) | Everything on one host: Postgres, the server, the website and Caddy | Evaluation, a small event, and a team that runs its own servers. In the event-day load test it held 10,000 apps on 2 vCPU and 4 GB. One host means no failover, and you bring the rest: a mail provider, backups kept off the host, a street tile archive, and a Mac to build the apps |
| The AWS module ([deploy/terraform/aws](deploy/terraform/aws/README.md)) | The same images on ECS, RDS and S3, sized by changing a number | Larger events and teams that want a managed database and more than one server task. A draft until CI provisions it |
| openodeon Cloud ([openodeon.com](https://openodeon.com)) | Installs run by openodeon: app builds without a Mac of your own, mail, maps and backups set up, someone on call on event day | Organizers and agencies who would rather not operate any of this. Not open yet |

## Repo layout

```
apps/        server, admin, site, ios, android, build-agent
packages/    schema, codegen, db, document, core, renderer-web, map-style, ui, i18n, sdk-js, demo
crates/      Rust core: core, sync, store, bindings-node, bindings-wasm, bindings-uniffi
deploy/      compose, cli (odeon), releases, terraform (aws)
scripts/     release, api and mcp breaking-change checks, bundle-content.sh
docs/        upgrades (one note per release)
```

## Quickstart

```sh
pnpm install
pnpm --filter @openodeon/cli odeon init --org-name "My festival" --owner-email you@example.org --env COMPOSE_PROFILES=
```

`odeon init` writes `deploy/compose/.env` with generated secrets and starts the Compose install, here without Caddy. The owner is also the install's instance admin; an install run for several clients names its operator with `--operator-email` and adds organizations with `odeon org create` or the operator API. See [deploy/cli/README.md](deploy/cli/README.md). `pnpm demo` starts a local install seeded with sample events instead.

For development you need Node 24, pnpm 12 and the Rust toolchain in `rust-toolchain.toml`.

```sh
pnpm install
pnpm build
pnpm test
pnpm lint
pnpm rust:check
```

## Policies

- [CONTRACT.md](CONTRACT.md): the schema is the contract
- [VERSIONING.md](VERSIONING.md): versions, releases and upgrades
- [SECURITY.md](SECURITY.md): reporting vulnerabilities
- [GOVERNANCE.md](GOVERNANCE.md): licensing and contributions
- [TRADEMARK.md](TRADEMARK.md): what you may do with the openodeon name and logo

## License

The server, the website, the web renderer and the apps are licensed under AGPL-3.0 ([LICENSE](LICENSE)). The apps carry an additional permission for distribution through app stores ([LICENSE-APP-STORE](LICENSE-APP-STORE)), and the Android app one for linking Google's optional client libraries ([LICENSE-GOOGLE-LIBRARIES](LICENSE-GOOGLE-LIBRARIES)). The SDK, schema and map style packages are licensed under MIT, with a `LICENSE` file in each package.

The openodeon name and logo are not licensed with the code: see [TRADEMARK.md](TRADEMARK.md).

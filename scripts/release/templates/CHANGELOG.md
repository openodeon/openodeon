# openodeon {{version}}

Released {{date}} on the `{{channel}}` channel.

## Changes

{{changes}}

## Public packages

{{packages}}

## Upgrading

Upgrade with `odeon upgrade`. Manual steps and breaking API or MCP changes are in [the upgrade note](../../../docs/upgrades/{{version}}.md).

## Verifying this release

`manifest.json` pins the images by content. `odeon upgrade` checks its signature against the release keys your install pinned at `odeon init`. To run the same check without upgrading, against your install's `release-keys.json`:

```sh
odeon release verify deploy/releases --keyring release-keys.json
```

{{keyNotice}}

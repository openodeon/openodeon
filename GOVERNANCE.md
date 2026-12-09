# Governance

## Who publishes it

openodeon is published by OPENODEON, a société par actions simplifiée at 60 rue François Ier, 75008 Paris, France, SIREN 133 420 828, called OPENODEON SAS in this repository. It holds the copyright and grants the licenses. "OPENODEON SAS" names the company and "openodeon" names the software.

## The repository

The `openodeon` repository is public: anyone can read the code, open issues and report security problems (see [SECURITY.md](SECURITY.md)).

Pull requests are closed at launch. The maintainers write all code changes. This keeps the license situation simple while the project settles, and it keeps commercial licensing possible.

When outside contributions open, contributors will sign a Contributor License Agreement (CLA) before a pull request can be merged. The CLA lets the project keep offering the code under a commercial license next to AGPL-3.0.

## Translations

Community translations of interface strings are the one place outside contributions are accepted at launch. They will go through a self-hosted Weblate instance, not through pull requests. A translator accepts contributor terms there before a first contribution: they give OPENODEON SAS the right to license the translation under AGPL-3.0 and under its commercial licenses. Neither the instance nor the terms exist yet.

## Decisions

The maintainers decide. The code and its comments say what was built and why. Promises to people outside the project are written down in four places: this file, [TRADEMARK.md](TRADEMARK.md), [VERSIONING.md](VERSIONING.md) and [CONTRACT.md](CONTRACT.md).

## Licensing

The server and the apps are AGPL-3.0 ([LICENSE](LICENSE)). Anyone can self-host, read and audit the code, and anyone who runs a modified server for others must publish their changes.

Every event's website footer, its checkout, order and ticket pages and its ticket confirmation emails say "Built with openodeon". The software ships that way; the license does not require the line. The apps do not show it.

The SDK, schema and map style packages are MIT. They get embedded in other people's websites, scripts and tools, and copyleft would keep people from using them. Each carries its own `LICENSE` file. An MIT package must not depend on an AGPL one.

A commercial license from OPENODEON SAS gives what the AGPL terms do not. There are two reasons to buy one:

- to run a modified server without publishing its changes;
- to take the "Built with openodeon" line off an unmodified install and run events under one's own brand only (white-labeling). The license comes as a signed token for the install, `ODEON_LICENSE`, checked against a public key in the server (`packages/core/src/license/token.ts`); with it the operator switches the line off per organization (`odeon white-label`, or `PUT /v1/instance/organizations/{id}/white-label`). When the license ends, the line is back.

## The name

The name and the logo are not part of any of these licenses. [TRADEMARK.md](TRADEMARK.md) says what anyone may do with them, and what takes a partner agreement: selling hosting under the name, or presenting an install as an official openodeon service.

The apps carry an additional permission under AGPL-3.0 section 7 ([LICENSE-APP-STORE](LICENSE-APP-STORE)). They may be distributed through app stores whose terms add restrictions the AGPL forbids, as long as the source of each distributed version is available and the app says where. Every build of an event's app names the release it was made from in Settings › About › Source code, and openodeon Scan names it under This scanner › Source code; both link to that source.

One list decides which licenses a dependency of the apps may have: `allow` in [deny.toml](deny.toml). CI applies it to the Rust crates, the Swift packages and the Gradle modules. An unknown license fails. A new kind of license is a change to that file.

Three optional Google libraries of the Android app come under Google's terms, not an open-source license: the code scanner in openodeon Go, Firebase push in a build that uses it, and the Play Install Referrer in a build with link hosts. An additional permission under AGPL-3.0 section 7 ([LICENSE-GOOGLE-LIBRARIES](LICENSE-GOOGLE-LIBRARIES)) lets anyone convey the app linked with them, without their source. The default build and openodeon Scan contain none of them. Those three builds are outside the license check.

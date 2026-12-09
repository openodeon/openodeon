# @openodeon/i18n

Interface strings for the admin, site and apps: PO catalogs, the en-XA pseudo-locale, the CI check and a small runtime.

## Declaring a string

```ts
import { createI18n, msg } from "@openodeon/i18n";

const title = msg("site.schedule.title", "Schedule");
const { t } = createI18n("site", "fr-CA", organizerOverrides);
t(title); // fr-CA, then fr, then en
t(msg("site.schedule.count", "{count, plural, one {# session} other {# sessions}}"), { count: 3 });
```

Both `msg` arguments must be string literals. The id prefix picks the catalog: `admin.*`, `field.*`, `enum.*` and `block.*` go to `admin`, `site.*` to `site`, `app.*` to `app`. Swift and Kotlin use the id directly, for example `Text("app.schedule.title")`.

## Layout

- `catalogs/<catalog>/<locale>.po`: `msgid` is the id, `msgstr` the ICU message. `en.po` is the source text.
- `catalogs/<catalog>/en-XA.po`: the generated pseudo-locale. Do not edit.
- `src/generated/<catalog>.json`: compiled messages for the runtime. Do not edit.
- `tools/`: the scanner, pseudo-localizer and check.

## Commands

- `pnpm --filter @openodeon/i18n run update` adds new ids to every launch locale, removes unused ones, copies English from code into `en.po`, and regenerates the pseudo-locale and compiled catalogs.
- `pnpm i18n:check` changes nothing and fails on missing, unused or outdated keys and on hardcoded user-facing strings. Add `i18n-ignore` in a comment on a line to allow a literal.

After `update`, fill in the empty `msgstr` entries for fr, es, de, it, nl and pt, then run `update` again to recompile.

The current French, Spanish, German, Italian, Dutch and Portuguese texts have not been reviewed by native speakers yet.

import { describe, expect, it } from "vitest";

import { check, update } from "../tools/catalogs.ts";
import { poPath, readPo, writePo } from "../tools/po.ts";
import { append, cleanFixture, fillTranslations, read, write } from "./helpers.ts";

const summary = (problems: { kind: string; file: string; text: string }[]) =>
  problems.map((p) => `${p.kind} ${p.file} ${p.text}`);

describe("i18n check", () => {
  it("passes on a clean tree", async () => {
    const layout = await cleanFixture();
    expect(await check(layout)).toEqual([]);
  });

  it("extracts ids into catalogs by prefix, with native-only ids and no Generated dirs", async () => {
    const layout = await cleanFixture();
    const admin = await readPo(poPath(layout.catalogsDir, "admin", "en"));
    expect([...admin.keys()]).toEqual(["enum.SessionStatus.draft", "field.session.title.label"]);
    expect(admin.get("field.session.title.label")).toEqual({
      translation: "Title",
      origins: ["packages/schema/src/session.ts"],
    });
    const site = await readPo(poPath(layout.catalogsDir, "site", "en"));
    expect([...site.keys()]).toEqual(["site.schedule.count", "site.schedule.title"]);
    const app = await readPo(poPath(layout.catalogsDir, "app", "en"));
    expect([...app.keys()]).toEqual(["app.schedule.refresh", "app.schedule.title"]);
    expect(app.get("app.schedule.title")!.origins).toEqual([
      "apps/android/app/src/main/kotlin/Schedule.kt",
      "apps/ios/Openodeon/ScheduleView.swift",
    ]);
    expect(read(layout, "packages/i18n/catalogs/app/en.po")).toContain(
      'msgid "app.schedule.title"',
    );
    // Where an id is used is in the English catalog alone.
    const german = await readPo(poPath(layout.catalogsDir, "app", "de"));
    expect(german.get("app.schedule.title")!.origins).toEqual([]);
    expect(read(layout, "packages/i18n/catalogs/app/en-XA.po")).not.toContain("#:");
  });

  it("fails on an id used in code but absent from the catalogs", async () => {
    const layout = await cleanFixture();
    append(
      layout,
      "packages/schema/src/session.ts",
      'export const x = msg("field.session.room.label", "Room");\n',
    );
    const problems = summary(await check(layout));
    expect(problems).toContain(
      'missing packages/i18n/catalogs/admin/en.po "field.session.room.label" is not in the catalog (used in packages/schema/src/session.ts)',
    );
    expect(problems.filter((p) => p.startsWith("missing"))).toHaveLength(7);
  });

  it("fails on an untranslated entry in a launch locale", async () => {
    const layout = await cleanFixture();
    const file = poPath(layout.catalogsDir, "site", "de");
    const entries = await readPo(file);
    entries.get("site.schedule.title")!.translation = "";
    await writePo(file, "de", entries);
    expect(summary(await check(layout))).toContain(
      'missing packages/i18n/catalogs/site/de.po "site.schedule.title" has no de text',
    );
  });

  it("fails on a native id that has no English text yet", async () => {
    const layout = await cleanFixture();
    append(layout, "apps/ios/Openodeon/ScheduleView.swift", 'let empty = "app.schedule.empty"\n');
    await update(layout);
    expect(summary(await check(layout))).toContain(
      'missing packages/i18n/catalogs/app/en.po "app.schedule.empty" has no en text',
    );
  });

  it("fails when the English text in code changed and the catalog was not updated", async () => {
    const layout = await cleanFixture();
    const path = "packages/schema/src/session.ts";
    write(layout, path, read(layout, path).replace('"Title"', '"Session title"'));
    expect(summary(await check(layout))).toContain(
      `outdated packages/i18n/catalogs/admin/en.po "field.session.title.label" English text differs from ${path}`,
    );
  });

  it("fails on a key no code references", async () => {
    const layout = await cleanFixture();
    const path = "packages/schema/src/session.ts";
    write(layout, path, read(layout, path).replace(/.*enum\.SessionStatus\.draft.*\n/, ""));
    const problems = summary(await check(layout));
    expect(problems).toContain(
      'unused packages/i18n/catalogs/admin/fr.po "enum.SessionStatus.draft" is not referenced anywhere',
    );
    expect(problems.filter((p) => p.startsWith("unused"))).toHaveLength(7);
  });

  it("fails on user-facing literals in JSX, Swift and Kotlin, unless marked i18n-ignore", async () => {
    const layout = await cleanFixture();
    append(
      layout,
      "apps/site/src/schedule.tsx",
      [
        "export const A = () => <p>Buy tickets</p>;",
        'export const B = () => <input placeholder="Search" />;',
        'export const C = () => <img alt={"Stage map"} />;',
        "export const D = () => <b>{`Today`}</b>;",
        "export const E = () => <p>Opens soon</p>; // i18n-ignore",
        "",
      ].join("\n"),
    );
    append(
      layout,
      "apps/ios/Openodeon/ScheduleView.swift",
      'let a = Text("Favorites")\nlet b = Label("Map", systemImage: "map")\n',
    );
    append(
      layout,
      "apps/android/app/src/main/kotlin/Schedule.kt",
      'fun x() { Text("Favorites") }\n',
    );
    const literals = (await check(layout))
      .filter((p) => p.kind === "literal")
      .map((p) => `${p.file}:${p.line} ${p.text}`);
    expect(literals).toEqual([
      "apps/android/app/src/main/kotlin/Schedule.kt:6 Favorites",
      "apps/ios/Openodeon/ScheduleView.swift:14 Favorites",
      "apps/ios/Openodeon/ScheduleView.swift:15 Map",
      "apps/site/src/schedule.tsx:14 Buy tickets",
      "apps/site/src/schedule.tsx:15 Search",
      "apps/site/src/schedule.tsx:16 Stage map",
      "apps/site/src/schedule.tsx:17 Today",
    ]);
  });

  it("fails when a pseudo-locale or the compiled catalog is out of date", async () => {
    const layout = await cleanFixture();
    const file = poPath(layout.catalogsDir, "app", "en");
    const entries = await readPo(file);
    entries.get("app.schedule.refresh")!.translation = "Reload";
    await writePo(file, "en", entries);
    const problems = summary(await check(layout));
    expect(problems).toContain(
      "outdated packages/i18n/catalogs/app/en-XA.po pseudo-locale is out of date with the English catalog",
    );
    expect(problems).toContain(
      "outdated packages/i18n/src/generated/app.json compiled catalog is out of date with the PO files",
    );
  });

  it("fails on a hand-edited pseudo-locale", async () => {
    const layout = await cleanFixture();
    const path = "packages/i18n/catalogs/site/en-XA.po";
    write(layout, path, read(layout, path).replace("[Šçĥéðûļé", "[Schedule"));
    expect(summary(await check(layout))).toEqual([
      "outdated packages/i18n/catalogs/site/en-XA.po pseudo-locale is out of date with the English catalog",
      "outdated packages/i18n/src/generated/site.json compiled catalog is out of date with the PO files",
    ]);
  });

  it("fails on msg() without literals and on ids with no catalog", async () => {
    const layout = await cleanFixture();
    append(
      layout,
      "packages/schema/src/session.ts",
      'const id = "field.x";\nexport const y = msg(id, "X");\nexport const z = msg("misc.thing", "Thing");\n',
    );
    const invalid = (await check(layout)).filter((p) => p.kind === "invalid").map((p) => p.text);
    expect(invalid).toEqual([
      "msg() takes two string literals: an id and the English text",
      '"misc.thing" has no catalog. Ids start with field., enum., block., admin., site. or app.',
    ]);
  });
});

describe("i18n check of Android resource references", () => {
  const kotlin = "apps/android/app/src/main/kotlin/Schedule.kt";
  const swift = "apps/ios/Openodeon/ScheduleView.swift";

  it("counts R.string and R.plurals references as uses of the catalog id", async () => {
    const layout = await cleanFixture();
    // Only Kotlin uses these ids now, through their generated resources.
    write(layout, swift, read(layout, swift).replace('Button("app.schedule.refresh") {}', ""));
    write(layout, kotlin, read(layout, kotlin).replace('stringFor("app.schedule.title")', "x"));
    append(
      layout,
      kotlin,
      [
        "fun y() {",
        "    Text(stringResource(R.string.app_schedule_refresh))",
        "    Text(pluralStringResource(R.plurals.app_schedule_title, 2, 2))",
        "}",
        "",
      ].join("\n"),
    );
    expect(await check(layout)).toEqual([]);
    await update(layout);
    const app = await readPo(poPath(layout.catalogsDir, "app", "en"));
    expect(app.get("app.schedule.refresh")!.origins).toEqual([kotlin]);
  });

  it("maps a resource name back to a catalog id with a hyphen", async () => {
    const layout = await cleanFixture();
    append(layout, swift, 'let signIn = "app.schedule.sign-in"\n');
    await update(layout);
    await fillTranslations(layout);
    write(layout, swift, read(layout, swift).replace('"app.schedule.sign-in"', '""'));
    append(layout, kotlin, "fun y() = stringResource(R.string.app_schedule_sign_in)\n");
    expect(await check(layout)).toEqual([]);
  });

  it("fails on a resource with no catalog key, and leaves the platform's resources alone", async () => {
    const layout = await cleanFixture();
    append(
      layout,
      kotlin,
      [
        "fun y(n: Int) {",
        "    Text(pluralStringResource(R.plurals.app_schedule_count, n, n))",
        "    Text(stringResource(android.R.string.ok))",
        "    Text(context.getString(R.string.misc_thing))",
        "}",
        "",
      ].join("\n"),
    );
    const problems = summary(await check(layout));
    expect(problems).toContain(
      `missing packages/i18n/catalogs/app/en.po "app.schedule.count" is not in the catalog (used in ${kotlin})`,
    );
    expect(problems.filter((p) => p.startsWith("missing"))).toHaveLength(7);
    expect(problems.filter((p) => p.startsWith("invalid"))).toEqual([
      `invalid ${kotlin} "misc.thing" has no catalog. Ids start with field., enum., block., admin., site. or app.`,
    ]);
    expect(problems.some((p) => p.includes('"ok"'))).toBe(false);
  });

  it("fails on literals in Text and contentDescription, unless marked i18n-ignore", async () => {
    const layout = await cleanFixture();
    append(
      layout,
      kotlin,
      [
        "fun y() {",
        '    Text(text = "Buy tickets")',
        '    Icon(Icons.Star, contentDescription = "Favorite")',
        "    Icon(Icons.Star, contentDescription = null)",
        '    Text("Opens soon") // i18n-ignore',
        "    Text(stringResource(R.string.app_schedule_title))",
        "}",
        "",
      ].join("\n"),
    );
    const literals = (await check(layout))
      .filter((p) => p.kind === "literal")
      .map((p) => `${p.file}:${p.line} ${p.text}`);
    expect(literals).toEqual([`${kotlin}:7 Buy tickets`, `${kotlin}:8 Favorite`]);
  });
});

// The data sets against the management API's own input schemas, without a server: every body the
// seed would send is a valid create body, every reference names something written before it, the
// website and the app are made of what the festival has, and building twice gives the same thing.
import { defaultApp, validateSubmission, type FormFieldDef } from "@openodeon/core";
import {
  FormSubmission,
  validateActivityTypeSchema,
  validateCollectionItem,
} from "@openodeon/schema";
import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { build, type AppDoc, type Built, type Doc } from "../src/build.ts";
import { DATASETS } from "../src/datasets/index.ts";
import { addDemoForms, demoSubmissions, VOLUNTEER_FORM } from "../src/submissions.ts";
import { addDemoTickets, withSale } from "../src/tickets.ts";
import { check, checkSite } from "./check.ts";

const NOW = new Date("2026-11-11T12:00:00Z");
const slugs = Object.keys(DATASETS);
const built = (slug: string, when: "upcoming" | "live" | "past" = "upcoming") =>
  build(DATASETS[slug]!(), when, NOW);
const docs = (b: Built, resource: string) =>
  b.steps.filter((s) => s.resource === resource).flatMap((s) => s.docs);
const start = (b: Built) => {
  const locales = docs(b, "events")[0]!.locales as { enabledLocales: string[] };
  return defaultApp({
    perpetual: false,
    enabledLocales: locales.enabledLocales,
  }) as unknown as AppDoc;
};
const withExtra = (f: (e: NonNullable<Built["extras"]>) => boolean) =>
  slugs.filter((slug) => f(built(slug).extras ?? {}));

describe("the demo's festivals", () => {
  it("are named by their slugs, each with a key of its own", () => {
    const all = slugs.map((slug) => built(slug));
    expect(all.map((b) => b.eventSlug)).toEqual(slugs);
    expect(new Set(all.map((b) => b.key)).size).toBe(slugs.length);
  });

  for (const slug of slugs) {
    describe(slug, () => {
      for (const when of ["upcoming", "live", "past"] as const) {
        it(`builds valid create bodies and a website (${when})`, () => {
          const b = built(slug, when);
          check(b);
          checkSite(b);
        });
      }

      it("builds the same thing twice", () => {
        const plain = (b: Built) => JSON.stringify({ ...b, app: b.app!(start(b)) });
        expect(plain(built(slug))).toBe(plain(built(slug)));
      });

      it("makes an app whose screens, tabs and blocks have ids of their own", () => {
        const b = built(slug);
        const app = b.app!(start(b));
        const ids = app.screens.map((s) => s.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const s of app.screens) {
          const blocks = (s.blocks ?? []).map((x) => x.id);
          expect(new Set(blocks).size, s.id).toBe(blocks.length);
        }
        // Made again over what it made: the same document.
        expect(b.app!(app)).toEqual(app);
      });

      it("gives activities data their type's fields hold and roles their type has", () => {
        const b = built(slug);
        const types = new Map(docs(b, "activity-types").map((x) => [x.id, x]));
        for (const x of types.values()) {
          if (x.jsonSchema) expect(validateActivityTypeSchema(x.jsonSchema)).toEqual({ ok: true });
        }
        for (const a of docs(b, "activities")) {
          const type = a.activityTypeId ? types.get(a.activityTypeId as string) : undefined;
          if (a.data) {
            expect(type?.jsonSchema, a.id).toBeDefined();
            expect(validateCollectionItem(type!.jsonSchema, a.data), a.id).toEqual({ ok: true });
          }
          const keys = ((type?.roles as { key: string }[] | undefined) ?? []).map((r) => r.key);
          for (const p of (a.participants as { role?: string }[] | undefined) ?? []) {
            if (p.role) expect(keys, a.id).toContain(p.role);
          }
        }
      });

      it("writes every text in the event's default language", () => {
        const b = built(slug);
        const L = (docs(b, "events")[0]!.locales as { defaultLocale: string }).defaultLocale;
        for (const p of docs(b, "pages")) {
          expect(Object.keys(p.title as object), String(p.id)).toContain(L);
        }
      });
    });
  }
});

describe("the photographs of a festival", () => {
  it("each stand for one thing the festival has, as a credited file of the package", () => {
    for (const slug of slugs) {
      const d = DATASETS[slug]!();
      const pictures = Object.values(d.pictures ?? {});
      const files = built(slug).media.filter((m) => m.file && m.file.path.endsWith(".webp"));
      expect(files).toHaveLength(pictures.length);
      expect(new Set(pictures.map((p) => p.photo)).size).toBe(pictures.length);
      for (const m of files) {
        expect(existsSync(m.file!.path), m.file!.path).toBe(true);
        expect(m.credit![d.event.defaultLocale]).toMatch(
          / \/ Unsplash\. https:\/\/unsplash\.com\/photos\//,
        );
      }
    }
  });
});

describe("a festival's own font", () => {
  it("is a file of the package with its licence, which the website's theme and the app's both name", () => {
    const d = DATASETS["cannes-sur-meuse"]!();
    const font = d.look.fontFiles!.display!;
    const b = built("cannes-sur-meuse");
    const item = b.media.find((m) => m.file?.path.endsWith(font.file))!;
    expect(existsSync(item.file!.path)).toBe(true);
    expect(existsSync(item.file!.path.replace(font.file, font.licence))).toBe(true);
    expect(item.credit![d.event.defaultLocale]).toContain("SIL Open Font License");
    // Over the family, which stays for a client that does not have the file yet.
    const site = b.site.theme as { fonts: Record<string, string> };
    expect(site.fonts).toEqual({
      display: "playfairDisplay",
      body: "inter",
      displayFileId: item.id,
    });
    const app = b.app!({ screens: [], tabs: [], more: [], theme: {} } as never) as unknown as {
      theme: { fonts: Record<string, string> };
    };
    expect(app.theme.fonts).toEqual(site.fonts);
  });
});

describe("the home of a festival", () => {
  const homeOf = (slug: string) => {
    const b = built(slug);
    const pages = b.steps.findLast((s) => s.resource === "pages")!.docs;
    return pages.find((p) => p.id === b.site.homePageId)!.blocks as {
      type: string;
      variant?: string;
      props: Record<string, unknown>;
    }[];
  };

  it("opens its own way: a logo over a photo, a loop, a poster", () => {
    const heroes = slugs.map((slug) => homeOf(slug)[0]!);
    expect(heroes.map((h) => h.variant)).toEqual(["image", "video", "poster"]);
    expect(heroes[0]!.props.logoId).toBeTypeOf("string");
    const loop = built("south-by-souwester").media.find((m) => m.id === heroes[1]!.props.videoId);
    expect(existsSync(loop!.file!.path), loop!.file!.path).toBe(true);
  });

  it("is no other festival's: the blocks and their order differ", () => {
    const shapes = slugs.map((slug) =>
      homeOf(slug)
        .map((b) => `${b.type}/${b.variant ?? ""}`)
        .join(" "),
    );
    expect(new Set(shapes).size).toBe(slugs.length);
  });
});

describe("the app's home", () => {
  it("opens on the festival's own line: the app shows its name already", () => {
    for (const slug of slugs) {
      const d = DATASETS[slug]!();
      const doc = built(slug).app!({
        screens: [{ id: "home", title: { en: "Home" }, blocks: [] }],
        tabs: [],
        more: [],
      });
      const hero = doc.screens.find((s) => s.id === "home")!.blocks![0]!;
      const heading = Object.values((hero.props as { heading: object }).heading);
      const name = typeof d.event.name === "string" ? d.event.name : Object.values(d.event.name)[0];
      expect(hero.type).toBe("hero@1");
      expect(heading).not.toContain(name);
    }
  });
});

describe("what the demo adds to the forms", () => {
  it("is a volunteer form for one festival, valid, with submissions the submit path would store", () => {
    const volunteers = withExtra((e) => e.volunteers === true);
    expect(volunteers.length).toBe(1);
    for (const slug of slugs) {
      const b = built(slug);
      const before = docs(b, "forms").length;
      addDemoForms(b);
      check(b);
      const forms = docs(b, "forms");
      expect(forms.length - before, slug).toBe(volunteers.includes(slug) ? 1 : 0);
      const submissions = demoSubmissions(b, NOW);
      for (const form of forms.filter((f) => f.status === "published")) {
        const fields = form.fields as FormFieldDef[];
        const sent = submissions.filter((s) => s.formId === form.id);
        expect(sent.length, `${slug} ${String(form.key)}`).toBe(
          form.key === VOLUNTEER_FORM ? 24 : 3,
        );
        for (const s of sent) {
          // Posted again as a visitor would, each answer is stored as the demo wrote it.
          const data = s.data as Record<string, unknown>;
          const posted = Object.fromEntries(
            Object.entries(data).map(([k, v]) => [k, v === true ? "yes" : v === false ? "" : v]),
          );
          const result = validateSubmission(fields, posted);
          expect(result.errors, `${slug} ${String(form.key)} ${JSON.stringify(data)}`).toEqual([]);
          expect(result.data).toEqual(data);
          expect(FormSubmission.schema.safeParse({ ...s, schemaVersion: 1 }).success).toBe(true);
        }
      }
      if (!volunteers.includes(slug)) continue;
      const sent = submissions.filter((s) => s.formId === forms.at(-1)!.id);
      // Both sides of the condition, several days, notes and tags: something for every screen.
      expect(sent.some((s) => "team_other" in (s.data as object))).toBe(true);
      expect(sent.some((s) => !("team_other" in (s.data as object)))).toBe(true);
      expect(new Set(sent.map((s) => s.createdAt.slice(0, 10))).size).toBeGreaterThan(7);
      expect(sent.filter((s) => s.tags).length).toBeGreaterThan(2);
      expect(new Set(sent.map((s) => s.emails)).size).toBe(sent.length);
    }
  });
});

describe("what the demo adds to the homes of the festival that sells passes", () => {
  it("is its sale block, the only tickets block, on the site and in the app", () => {
    const passes = withExtra((e) => e.tickets === "passes");
    expect(passes.length).toBe(1);
    expect(withExtra((e) => e.tickets === "screenings").length).toBe(1);
    const b = built(passes[0]!, "live");
    const homeOf = () =>
      docs(b, "pages")
        .filter((p) => p.id === b.site.homePageId)
        .at(-1)!.blocks as Doc[];
    const tickets = (blocks: readonly Record<string, unknown>[]) =>
      blocks.filter((x) => x.type === "tickets@1").map((x) => x.variant);
    const appHome = (doc: AppDoc) => doc.screens.find((s) => s.id === "home")!.blocks ?? [];
    addDemoTickets(b);
    addDemoTickets(b);
    expect(tickets(homeOf())).toEqual(["sale"]);
    const app = b.app!(start(b));
    expect(tickets(appHome(app))).toEqual(["sale"]);
    // Seeded again over what it wrote: still once.
    expect(tickets(appHome(b.app!(app)))).toEqual(["sale"]);
  });

  it("puts the sale block under the first block where there is no tickets block", () => {
    const blocks: { id: string; type?: string }[] = [{ id: "a" }, { id: "b" }];
    expect(withSale(blocks, { id: "s", type: "tickets@1" }).map((x) => x.id)).toEqual([
      "a",
      "s",
      "b",
    ]);
  });
});

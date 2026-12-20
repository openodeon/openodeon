// Behaviour of the shell: routing, redirects, moments, drafts and previews, headings, markdown,
// structured data and the sitemap.
import { blockRegistry, fixturePages } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { sameOriginPath, sitemap, splitLocale, SUPPORTED_BLOCKS } from "../src/index.ts";
import { addPage, fixtureData, fixtureSnapshot, ORIGIN, render } from "./harness.ts";

const HOME = fixturePages[0]!.id;
const LEGAL = fixturePages[1]!.id;

const ICON = "3ed1a000-0000-4000-8000-000000000001";

/**
 * The fixture site with detail pages for every type, each under a page of its own: participants'
 * under the legal page, places' under `/places`, articles' under `/news` and activities' under the
 * home page. And a site icon.
 */
const withDetails = (s: ReturnType<typeof fixtureSnapshot>) => {
  s.site!.detailPages = {
    participants: LEGAL,
    places: addPage(s, "places", "Places"),
    articles: addPage(s, "news", "News"),
    activities: HOME,
  };
  s.site!.iconId = ICON;
};

describe("splitLocale", () => {
  const event = { defaultLocale: "en", enabledLocales: ["en", "fr", "pt-BR"] };
  it("never redirects off the host: the default locale's prefix before more slashes names a path", () => {
    for (const path of ["/en//evil.example/x", "/en/\\evil.example/x", "/en///\\evil.example/x"]) {
      expect(splitLocale(path, event), path).toEqual({
        locale: "en",
        path: "/evil.example/x",
        redirect: "/evil.example/x",
      });
    }
    // Encoded, a slash or backslash is a character of the segment, which a browser keeps.
    expect(splitLocale("/en/%2F%2Fevil.example", event).redirect).toBe("/%2F%2Fevil.example");
    expect(splitLocale("/en/%5Cevil.example", event).redirect).toBe("/%5Cevil.example");
    // Another locale's redirect keeps its prefix in front.
    expect(splitLocale("/FR//evil.example", event).redirect).toBe("/fr//evil.example");
    expect(splitLocale("/FR/\\evil.example", event).redirect).toBe("/fr/\\evil.example");
  });
});

describe("sameOriginPath", () => {
  it("refuses what a browser reads as another host or cannot carry in a header", () => {
    for (const path of [
      "",
      "legal",
      "//evil.example",
      "/\\evil.example",
      "\\\\evil.example",
      "/a\\b",
      "https://evil.example",
      "/\tevil",
      "/a\r\nset-cookie: x=1",
      "/a\u007f",
    ]) {
      expect(sameOriginPath(path), JSON.stringify(path)).toBeNull();
    }
  });
});

describe("routing", () => {
  it("serves the home page at the root and a page by its slug in the locale", () => {
    const home = render("/");
    expect(home).toMatchObject({ status: 200, kind: "page", pageId: HOME });
    expect(render("/legal")).toMatchObject({ status: 200, kind: "page", pageId: LEGAL });
    const fr = render("/", { locale: "fr" });
    expect(fr.html).toContain('<html lang="fr"');
    expect(fr.html).toContain('href="/fr/legal"');
  });

  it("redirects a slug of another locale to the slug in the requested one", () => {
    const s = (snap: ReturnType<typeof fixtureSnapshot>) => {
      snap.pages![1]!.slug = snap.locale === "fr" ? "mentions" : "legal";
      snap.pages![1]!.slugs = { en: "legal", fr: "mentions" };
    };
    expect(render("/legal", { locale: "fr", change: s })).toMatchObject({
      status: 301,
      location: "/fr/mentions",
    });
    expect(render("/mentions", { change: s })).toMatchObject({ status: 301, location: "/legal" });
    expect(render("/mentions", { locale: "fr", change: s }).status).toBe(200);
  });

  it("answers 404 with the chrome for unknown paths, types without detail pages and items not public", () => {
    const missing = render("/nope", { locale: "fr" });
    expect(missing).toMatchObject({ status: 404, kind: "notFound" });
    expect(missing.html).toContain('data-odeon-region="header"');
    expect(missing.html).toContain('<meta name="robots" content="noindex"/>');
    expect(missing.html).not.toContain('rel="canonical"');
    expect(missing.html).toContain('href="/fr/"');
    expect(render("/legal/les-etoiles").status).toBe(404);
    expect(render("/practical-info/see-you-next-year").status).toBe(404);
    expect(render("/a/b/c").status).toBe(404);
  });

  it("answers 301 for an organizer redirect where there is no page, never over content", () => {
    expect(render("/infos")).toMatchObject({ status: 301, location: "/practical-info" });
    expect(render("/INFOS", { locale: "fr" }).location).toBe("/fr/practical-info");
    expect(render("/infos", { locale: "fr" }).location).toBe("/fr/practical-info");
    expect(render("/blog/2026/recap")).toMatchObject({
      location: "https://blog.festival.example/2026/recap",
      external: true,
    });
    expect(render("/infos").external).toBeUndefined();
    const shadowed = render("/legal", {
      change: (s) => s.site!.redirects.push({ from: "/legal", to: "/elsewhere" }),
    });
    expect(shadowed.status).toBe(200);
  });
});

describe("moments", () => {
  const ids = (html: string) => [...html.matchAll(/data-block-id="([^"]+)"/g)].map((m) => m[1]);
  it("leaves out blocks placed for another moment, with the children of a hidden section", () => {
    const during = ids(render("/", { moment: "during" }).html);
    expect(during).toContain("fx-section-columns");
    expect(during).toContain("fx-section-columns-text");
    const after = ids(render("/", { moment: "after" }).html);
    expect(after).not.toContain("fx-section-columns");
    expect(after).not.toContain("fx-section-columns-text");
    expect(after).toContain("fx-section-stack");
  });
});

describe("query", () => {
  it("marks a form outcome no-store and noindex", () => {
    const sent = render("/legal", { query: { sent: "1" } });
    expect(sent.noStore).toBe(true);
    expect(sent.html).toContain('<meta name="robots" content="noindex"/>');
    expect(render("/", { query: "day=x" }).noStore).toBe(false);
  });
});

describe("drafts and previews", () => {
  it("serves a draft page by its address, noindex, and links to it nowhere", () => {
    const change = (s: ReturnType<typeof fixtureSnapshot>) => {
      s.pages![1]!.draft = true;
    };
    const page = render("/legal", { change });
    expect(page.status).toBe(200);
    expect(page.html).toContain('<meta name="robots" content="noindex"/>');
    expect(render("/", { change }).html).not.toContain('href="/legal"');
  });
  it("marks a preview: the bar, noindex, no canonical, links inside the preview", () => {
    const html = render("/", { preview: { base: "/_/preview/tok/" }, locale: "fr" }).html;
    expect(html).toContain("data-odeon-preview-bar");
    expect(html).toContain('<meta name="robots" content="noindex"/>');
    expect(html).not.toContain('rel="canonical"');
    expect(html).toContain('href="/_/preview/tok/fr/legal"');
    expect(html).toContain('href="/_/preview/tok/" hreflang="en"');
    expect(render("/").html).not.toContain("data-odeon-preview-bar");
  });
});

describe("blocks", () => {
  it("advertises every block of the schema, and renders nothing for an unknown type", () => {
    expect(SUPPORTED_BLOCKS).toEqual(blockRegistry.types());
    const html = render("/legal", {
      change: (s) => s.pages![1]!.blocks.push({ id: "x", type: "carousel@3", props: {} } as never),
    }).html;
    expect(html).not.toContain('data-block-id="x"');
  });
  it("reports a block that throws and renders the rest", () => {
    const seen: unknown[] = [];
    const result = render("/legal", {
      change: (s) =>
        s.pages![1]!.blocks.unshift({
          id: "bad",
          type: "schedule@1",
          props: { query: { source: "sessions" } },
        } as never),
      data: {
        ...fixtureData("en"),
        query: () => {
          throw new Error("boom");
        },
      },
      onError: (e) => seen.push(e.blockId),
    });
    expect(result.status).toBe(200);
    expect(result.errors.map((e) => e.blockId)).toEqual(["bad"]);
    expect(seen).toEqual(["bad"]);
    expect(result.html).toContain("Published by Demo Festival.");
  });
});

describe("headings", () => {
  const count = (html: string, tag: string) =>
    html.match(new RegExp(`<${tag}[\\s>]`, "g"))?.length ?? 0;
  it("has one h1 on every kind of page", () => {
    for (const path of ["/", "/legal", "/practical-info/lineup-announced", "/nope"]) {
      expect(count(render(path).html, "h1"), path).toBe(1);
    }
  });
});

describe("markdown", () => {
  const body = (text: string, change?: (s: ReturnType<typeof fixtureSnapshot>) => void) =>
    render("/legal", {
      change: (s) => {
        s.pages![1]!.blocks = [{ id: "t", type: "richText@1", props: { body: text } } as never];
        change?.(s);
      },
    }).html;
  it("never lets text become markup, and drops unsafe destinations keeping the text", () => {
    const html = body(
      "Hi <script>alert(1)</script> [x](javascript:alert(1)) [y](data:text/html,x) <img src=x onerror=1>",
    );
    expect(html).not.toContain("<script>alert");
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain(
      "<p>Hi &lt;script&gt;alert(1)&lt;/script&gt; x y &lt;img src=x onerror=1&gt;</p>",
    );
    expect(body("<script>alert(1)</script>")).not.toContain("<script>alert");
  });
});

describe("head", () => {
  it("embeds structured data as data blocks, and emits no inline script", () => {
    const home = render("/", { change: withDetails }).html;
    const blocks = [...home.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map(
      (m) => JSON.parse(m[1]!) as Record<string, unknown>,
    );
    expect(blocks.map((b) => b["@type"])).toEqual(["WebSite", "Event"]);
    expect(blocks[1]).toMatchObject({
      startDate: "2027-07-09",
      endDate: "2027-07-11",
      location: { "@type": "Place", name: "Festival grounds" },
    });
    expect((blocks[1]!.performer as { name: string; url?: string }[])[0]).toEqual({
      "@type": "PerformingGroup",
      name: "Les Étoiles",
      url: `${ORIGIN}/legal/les-etoiles`,
    });
    // A dated event's edition is a schema.org Event; a venue's programme is no one event.
    const editionType = (perpetual: boolean) =>
      [
        ...render("/", {
          change: (s) => {
            withDetails(s);
            s.event.perpetual = perpetual;
          },
        }).html.matchAll(
          /<script type="application\/ld\+json">\{"@context":"https:\/\/schema.org","@type":"(\w+)"/g,
        ),
      ].map((m) => m[1]);
    expect(editionType(false)).toEqual(["WebSite", "Event"]);
    expect(editionType(true)).toEqual(["WebSite"]);
    const types = (path: string) =>
      [...render(path, { change: withDetails }).html.matchAll(/"@type":"(\w+)"/g)].map((m) => m[1]);
    expect(types("/legal/les-etoiles")).toEqual(
      expect.arrayContaining(["PerformingGroup", "BreadcrumbList"]),
    );
    expect(types("/places/main-stage")).toEqual(
      expect.arrayContaining(["Place", "GeoCoordinates", "BreadcrumbList"]),
    );
    expect(types("/news/lineup-announced")).toEqual(
      expect.arrayContaining(["Article", "BreadcrumbList"]),
    );
  });
});

describe("fixed files", () => {
  const snapshot = fixtureSnapshot("fr");
  it("lists a locale's pages and detail pages with alternates, without noindex pages", () => {
    const xml = sitemap({ snapshot, data: fixtureData("fr"), origin: ORIGIN });
    expect(xml).toContain(`<url><loc>${ORIGIN}/fr/</loc>`);
    expect(xml).toContain(`hreflang="x-default" href="${ORIGIN}/"`);
    expect(xml).toContain(`<loc>${ORIGIN}/fr/infos-pratiques/programmation-annoncee</loc>`);
    expect(xml).toContain(`hreflang="en" href="${ORIGIN}/practical-info/lineup-announced"`);
    expect(xml).not.toContain("legal");
    expect(xml.match(/<url>/g)).toHaveLength(2);
  });
});

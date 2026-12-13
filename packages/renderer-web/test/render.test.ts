// Behaviour of the shell: routing, redirects, moments, drafts, headings, links, the head,
// languages and the fixed files.
import {
  blockRegistry,
  FIXTURE_PLACES,
  fixtureArticles,
  fixturePages,
  fixtureParticipants,
  type BlockJson,
  type Moment,
} from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import {
  cacheQuery,
  dataFeeds,
  pageUsesWhen,
  robotsTxt,
  routeFeeds,
  sameOriginPath,
  sitemap,
  renderBlock,
  sitemapIndex,
  splitLocale,
  SUPPORTED_BLOCKS,
  visibleBlocks,
  webManifest,
} from "../src/index.ts";
import {
  addPage,
  dataWithPromos,
  fixtureContext,
  fixtureData,
  VIDEO_ID,
  withVideo,
  fixtureFeeds,
  fixtureSnapshot,
  ORIGIN,
  render,
  URLS,
} from "./harness.ts";

const HOME = fixturePages[0]!.id;
const LEGAL = fixturePages[1]!.id;
const ARTICLE = fixtureArticles[0]!;
const GROUP = fixtureParticipants[0]!;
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
  it("gives the default locale every path without an enabled prefix", () => {
    expect(splitLocale("/", event)).toEqual({ locale: "en", path: "/" });
    expect(splitLocale("/programme", event)).toEqual({ locale: "en", path: "/programme" });
    expect(splitLocale("/de/programme", event)).toEqual({ locale: "en", path: "/de/programme" });
    expect(splitLocale("/france", event)).toEqual({ locale: "en", path: "/france" });
  });
  it("reads another enabled locale's prefix", () => {
    expect(splitLocale("/fr/", event)).toEqual({ locale: "fr", path: "/" });
    expect(splitLocale("/fr/programme/x", event)).toEqual({ locale: "fr", path: "/programme/x" });
  });
  it("redirects a prefix in another case, the default locale's prefix, and a prefix without its slash", () => {
    expect(splitLocale("/FR/x", event).redirect).toBe("/fr/x");
    expect(splitLocale("/pt-br/x", event)).toEqual({
      locale: "pt-BR",
      path: "/x",
      redirect: "/pt-BR/x",
    });
    expect(splitLocale("/en/x", event).redirect).toBe("/x");
    expect(splitLocale("/en", event).redirect).toBe("/");
    expect(splitLocale("/fr", event).redirect).toBe("/fr/");
  });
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
  it("keeps a path on this host, encoded slashes and backslashes included", () => {
    for (const path of ["/", "/legal?x=1#top", "/fr/", "/%2F%2Fevil.example", "/%5Cevil.example"]) {
      expect(sameOriginPath(path), path).toBe(path);
    }
  });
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

  it("gives the home page one address: its own slug redirects to the root of its locale", () => {
    expect(render("/practical-info")).toMatchObject({ status: 301, location: "/" });
    expect(render("/infos-pratiques", { locale: "fr" })).toMatchObject({
      status: 301,
      location: "/fr/",
    });
  });

  it("redirects a trailing slash, an empty segment and another case, keeping the query", () => {
    expect(render("/legal/")).toMatchObject({ status: 301, location: "/legal", html: "" });
    expect(render("//legal")).toMatchObject({ status: 301, location: "/legal" });
    expect(render("/Legal", { query: "utm=x&day=1" }).location).toBe("/legal?utm=x&day=1");
    expect(render("/legal/", { locale: "fr" }).location).toBe("/fr/legal");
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

  it("serves detail pages under the page the site names for their type", () => {
    const article = render("/practical-info/lineup-announced");
    expect(article).toMatchObject({ status: 200, kind: "article", pageId: HOME });
    expect(article.html).toContain("<h1");
    expect(article.html).toContain("The 2027 lineup is out");
    const artist = render("/legal/les-etoiles", { change: withDetails });
    expect(artist).toMatchObject({ status: 200, kind: "participant" });
    expect(artist.html).toContain("Electric chanson quartet from Lyon.");
    const place = render("/places/main-stage", { change: withDetails });
    expect(place).toMatchObject({ status: 200, kind: "place" });
    expect(place.html).toContain("Open air, standing only.");
  });

  it("redirects an item's slug of another locale, and the parent's too", () => {
    expect(render("/practical-info/programmation-annoncee").location).toBe(
      "/practical-info/lineup-announced",
    );
    expect(render("/infos-pratiques/lineup-announced", { locale: "fr" }).location).toBe(
      "/fr/infos-pratiques/programmation-annoncee",
    );
    expect(render("/infos-pratiques/programmation-annoncee").location).toBe(
      "/practical-info/lineup-announced",
    );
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
  it("shows a venue, always open, only what is placed for every moment or for open", () => {
    const block = (id: string, moments?: Moment[]): BlockJson => ({
      id,
      type: "richText@1",
      props: {},
      ...(moments ? { moments } : {}),
    });
    const blocks = [
      block("always"),
      block("during", ["during"]),
      block("open", ["open"]),
      block("open-or-after", ["after", "open"]),
    ];
    expect(visibleBlocks(blocks, "open").map((b) => b.id)).toEqual([
      "always",
      "open",
      "open-or-after",
    ]);
    expect(visibleBlocks(blocks, "during").map((b) => b.id)).toEqual(["always", "during"]);
  });
  it("carries a preview's forced moment on internal links", () => {
    const html = render("/", {
      preview: { base: "/_/preview/tok", as: "after" },
      moment: "after",
    }).html;
    expect(html).toContain('href="/_/preview/tok/legal?as=after"');
    expect(html).toContain('href="/_/preview/tok/?as=after"');
  });
  it("reports pages with a when query, and the feeds a path reads", () => {
    const snapshot = fixtureSnapshot("en");
    expect(pageUsesWhen(snapshot.pages![0]!)).toBe(true);
    expect(pageUsesWhen(snapshot.pages![1]!)).toBe(false);
    expect(render("/").usesWhen).toBe(true);
    expect(render("/legal").usesWhen).toBe(false);
    expect(routeFeeds(snapshot, "/legal")).toEqual(["articles", "media"]);
    expect(routeFeeds(snapshot, "/")).toEqual(
      expect.arrayContaining(["articles", "media", "participants", "places", "sessions"]),
    );
    expect(routeFeeds(snapshot, "/practical-info/x")).toEqual(["articles", "media"]);
  });
  it("adds the collections a map's features stand for, and their definitions", () => {
    const features = [{ target: { entity: "collection:exhibitors", id: "x" } }];
    const data = { list: (feed: string) => (feed === "map-features" ? features : []) };
    expect(dataFeeds(["map-features"], data as never)).toEqual([
      "collection:exhibitors",
      "collections",
    ]);
    expect(dataFeeds(["map-features", "collections"], data as never)).toEqual([
      "collection:exhibitors",
    ]);
    expect(dataFeeds(["places"], data as never)).toEqual([]);
  });
});

describe("query", () => {
  it("keys the cache on the parameters the renderer reads, sorted", () => {
    expect(cacheQuery("utm_source=x&page=2&day=2027-07-10&fbclid=1")).toBe("day=2027-07-10&page=2");
    expect(render("/legal", { query: "gclid=1" }).cacheQuery).toBe("");
    // An activities block's picks: a type, a place, and a tag of each kind it filters by.
    expect(cacheQuery("type=t&tag.genre=g&place=p&tag.Genre=x&tag.=y&tag.section=s")).toBe(
      "place=p&tag.genre=g&tag.section=s&type=t",
    );
  });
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
  it("keeps a noindex page out of search engines but serves it", () => {
    expect(render("/legal").html).toContain('<meta name="robots" content="noindex"/>');
    expect(render("/").html).not.toContain('name="robots"');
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
  it("marks every block root with its id and the chrome with its region", () => {
    const html = render("/").html;
    expect(html).toMatch(/<section data-block-id="fx-richtext-prose"/);
    expect(html).toContain('data-odeon-region="header"');
    expect(html).toContain('data-odeon-region="footer"');
  });
  it("advertises every block of the schema, and renders nothing for an unknown type", () => {
    expect(SUPPORTED_BLOCKS).toEqual(blockRegistry.types());
    const html = render("/legal", {
      change: (s) => s.pages![1]!.blocks.push({ id: "x", type: "carousel@3", props: {} } as never),
    }).html;
    expect(html).not.toContain('data-block-id="x"');
  });
  it("shows the default variant for one it does not know", () => {
    const html = renderBlock(fixtureContext(), {
      id: "l",
      type: "linkList@1",
      variant: "chips",
      props: { items: [{ id: "a", link: { kind: "url", url: "https://x.example/", label: "X" } }] },
    });
    expect(html).toContain('class="band linklist linklist-list"');
  });
  it("renders nothing for an empty section", () => {
    expect(render("/").html).not.toContain('data-block-id="fx-section-empty"');
  });
  it("leaves out a button whose link does not resolve", () => {
    const change = (s: ReturnType<typeof fixtureSnapshot>) => {
      s.pages![1]!.draft = true;
      s.pages![0]!.blocks.push({
        id: "to-draft",
        type: "button@1",
        props: { link: { kind: "page", pageId: LEGAL } },
      } as never);
    };
    expect(render("/", { change }).html).not.toContain('data-block-id="to-draft"');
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
  it("promotes the first block heading to the page's h1, keeping its size", () => {
    const html = render("/", {
      change: (s) => {
        s.pages![0]!.blocks = s.pages![0]!.blocks.filter((b) => !b.type.startsWith("hero@"));
      },
    }).html;
    expect(count(html, "h1")).toBe(1);
    expect(html).toMatch(/<h1 class="h2 block-heading">/);
  });
  it("shows the page title as the h1 when no block carries a heading", () => {
    const html = render("/legal").html;
    expect(count(html, "h1")).toBe(1);
    expect(html).toContain(
      '<main id="main"><div class="band page-head"><div class="wrap"><h1 class="page-title">Legal notice</h1></div></div><section',
    );
    // The title is not among what is hidden for the eye.
    expect(/[^{}]*\.visually-hidden\{/.exec(html)?.[0]).not.toContain("page-title");
  });
  it("shows the title of a page without blocks, so the page is not blank", () => {
    const html = render("/legal", {
      change: (s) => {
        s.pages![1]!.blocks = [];
      },
    }).html;
    expect(html).toContain(
      '<main id="main"><div class="band page-head"><div class="wrap"><h1 class="page-title">Legal notice</h1></div></div></main>',
    );
  });
  it("titles a page whose blocks have group headings only, without skipping a level", () => {
    const html = render("/legal", {
      change: (s) => {
        s.pages![1]!.blocks = [
          { id: "s", type: "schedule@1", props: { groupBy: "day" } },
        ] as BlockJson[];
      },
    }).html;
    expect(html).toContain('<h1 class="page-title">Legal notice</h1>');
    // A day is a group, not the page's heading: it is not promoted, and it follows the h1.
    expect(count(html, "h1")).toBe(1);
    expect(html).toContain('<h2 class="schedule-group" data-group="2027-07-09">');
    expect(count(html, "h3")).toBe(0);
  });
  it("keeps the title of the home page for screen readers only", () => {
    const html = render("/", {
      change: (s) => {
        s.pages![0]!.blocks = [];
      },
    }).html;
    expect(html).toMatch(/<main id="main"><h1 class="visually-hidden">[^<]+<\/h1><\/main>/);
  });
  it("has one h1 on every kind of page", () => {
    for (const path of ["/", "/legal", "/practical-info/lineup-announced", "/nope"]) {
      expect(count(render(path).html, "h1"), path).toBe(1);
    }
  });
});

describe("links", () => {
  it("falls back to the page title, the host, the address", () => {
    const html = render("/").html;
    expect(html).toContain('<a class="cta cta-secondary" href="/">Practical information</a>');
    expect(html).toContain('<a class="cta" href="mailto:hello@festival.example">Write to us</a>');
    expect(html).toContain('<a href="mailto:hello@festival.example">hello@festival.example</a>');
  });
  it("resolves an entity link once its type has detail pages, and drops a sub-menu without children", () => {
    expect(render("/").html).not.toContain('href="/places/main-stage"');
    expect(render("/", { change: withDetails }).html).toContain(
      '<a href="/places/main-stage">Main stage</a>',
    );
    const html = render("/", {
      change: (s) => {
        s.navigation!.header[1]!.children = s.navigation!.header[1]!.children.filter(
          (c) => c.id !== "legal",
        );
      },
    }).html;
    expect(html).not.toContain("data-odeon-submenu");
  });
  it("marks the current page in the menu, and its parent on a detail page", () => {
    expect(render("/legal").html).toContain(
      '<a href="/legal" aria-current="page">Legal notice</a>',
    );
    expect(render("/legal/les-etoiles", { change: withDetails }).html).toContain(
      '<a href="/legal" aria-current="page">',
    );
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
  it("resolves page, entity and media destinations, and leaves plain text for what does not resolve", () => {
    const md = `[home](page:${HOME}) [gone](page:9a9e0000-0000-4000-8000-000000000099) [news](article:${ARTICLE.id}) [band](participant:${GROUP.id}) ![](media:${ICON}) ![x](media:3ed1a000-0000-4000-8000-000000000099) [pdf](media:3ed1a000-0000-4000-8000-000000000002)`;
    const html = body(md);
    expect(html).toContain(
      '<a href="/">home</a> gone <a href="/practical-info/lineup-announced">news</a> band ',
    );
    expect(html).toMatch(
      /<picture><source type="image\/avif" srcset="[^"]+\/sig1\/w288\.avif 288w, [^"]+\/sig1\/w1280\.avif 1200w" sizes="100vw"\/><img src="\/_\/media\/0a000000-0000-4000-8000-000000000001\/3ed1a000-0000-4000-8000-000000000001\/sig1\/w960\.webp" srcset="[^"]+ 288w, [^"]+ 1200w" sizes="100vw" width="960" height="640" alt="The band on stage under blue lights" loading="lazy" decoding="async"\/>/,
    );
    expect(html).toContain(
      '<a href="/_/media/0a000000-0000-4000-8000-000000000001/3ed1a000-0000-4000-8000-000000000002/sig2">pdf</a>',
    );
    expect(html.match(/<img/g)).toHaveLength(1);
  });
  it("shifts headings under the block's own", () => {
    expect(body("# One\n\n## Two")).toContain("<h3>One</h3>\n<h4>Two</h4>");
  });
});

describe("head", () => {
  it("writes the title, canonical, hreflang with translated slugs and x-default", () => {
    const html = render("/", { locale: "fr", query: "day=2027-07-10" }).html;
    expect(html).toContain("<title>Festival démo</title>");
    expect(html).toContain('<link rel="canonical" href="https://festival.example/fr/"/>');
    expect(html).toContain(
      '<link rel="alternate" hreflang="en" href="https://festival.example/"/>',
    );
    expect(html).toContain(
      '<link rel="alternate" hreflang="fr" href="https://festival.example/fr/"/>',
    );
    expect(html).toContain(
      '<link rel="alternate" hreflang="x-default" href="https://festival.example/"/>',
    );
    expect(html).toContain('<meta property="og:locale" content="fr_FR"/>');
    const article = render("/infos-pratiques/programmation-annoncee", { locale: "fr" }).html;
    expect(article).toContain(
      'hreflang="en" href="https://festival.example/practical-info/lineup-announced"',
    );
    expect(article).toContain(
      '<link rel="canonical" href="https://festival.example/fr/infos-pratiques/programmation-annoncee"/>',
    );
    expect(article).toContain('<meta property="og:type" content="article"/>');
  });
  it("uses the SEO title whole, and the item's image as a 1200 by 630 JPEG", () => {
    const html = render("/practical-info/lineup-announced").html;
    expect(html).toContain("<title>Lineup 2027 · Demo Festival</title>");
    expect(html).toContain(
      '<meta name="description" content="Everyone playing the Demo Festival in 2027."/>',
    );
    expect(html).toContain(
      `<meta property="og:image" content="${ORIGIN}/_/media/0a000000-0000-4000-8000-000000000001/${ICON}/sig1/w1200-h630-cover.jpeg"/>`,
    );
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image"/>');
  });
  it("takes motion, colours and fonts from the theme, and only the fonts it uses", () => {
    const html = render("/").html;
    expect(html).toContain('data-motion="subtle"');
    expect(html).toContain('<meta name="theme-color" content="#0a0a0a"/>');
    expect(html).toContain("--primary:#ff3d8b");
    expect(html).toContain("--radius:20px");
    expect(html.match(/@font-face/g)).toHaveLength(2);
    expect(html).toContain('url("/_/assets/fonts/unbounded.woff2")');
    expect(html).not.toContain("inter.woff2");
    const hashed = render("/", {
      assets: { fonts: { "unbounded.woff2": "fonts/unbounded.abc.woff2" } },
    }).html;
    expect(hashed).toContain('href="/_/assets/fonts/unbounded.abc.woff2"');
  });
  it("draws a role in the theme's own font file, served by the site itself, and not in a file that is no font", () => {
    const data = withVideo(fixtureData("en"), "font/ttf");
    const own = (s: ReturnType<typeof fixtureSnapshot>) => {
      s.theme!.fonts = { ...s.theme!.fonts, displayFileId: VIDEO_ID };
    };
    const html = render("/", { change: own, data }).html;
    const address = `/_/media/0a000000-0000-4000-8000-000000000001/${VIDEO_ID}/sig6`;
    expect(html).toContain(
      `@font-face{font-family:'Odeon Display';font-style:normal;font-weight:1 1000;font-display:swap;src:url("${address}") format("truetype")}`,
    );
    expect(html).toContain("--font-display:'Odeon Display',");
    expect(html).toContain(
      `<link rel="preload" as="font" type="font/ttf" href="${address}" crossorigin="anonymous"/>`,
    );
    // The family the file replaces is not loaded.
    expect(html).not.toContain("unbounded.woff2");
    // An id that names a video, or nothing in the feed: the theme's family as before.
    for (const other of [withVideo(fixtureData("en")), fixtureData("en")]) {
      const plain = render("/", { change: own, data: other }).html;
      expect(plain).not.toContain("Odeon Display");
      expect(plain).toContain('url("/_/assets/fonts/unbounded.woff2")');
    }
  });
  it("links the icon and the manifest when the site has an icon, and no manifest in preview", () => {
    expect(render("/").html).not.toContain('rel="icon"');
    const html = render("/", { change: withDetails }).html;
    expect(html).toContain(
      `sizes="32x32" href="/_/media/0a000000-0000-4000-8000-000000000001/${ICON}/sig1/w32-h32-cover.png"`,
    );
    expect(html).toContain('<link rel="manifest" href="/site.webmanifest"/>');
    expect(
      render("/", { change: withDetails, preview: { base: "/_/preview/t" } }).html,
    ).not.toContain('rel="manifest"');
  });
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
  it("loads the runtime and the stylesheet as files when the caller names them", () => {
    const html = render("/legal", { assets: { js: "site.abc.js", css: "site.def.css" } }).html;
    expect(html).toContain('<script type="module" src="/_/assets/site.abc.js"></script>');
    expect(html).toContain('<link rel="stylesheet" href="/_/assets/site.def.css"/>');
    expect(html).not.toContain(".colophon{");
    expect(html).toContain("--primary:#ff3d8b");
    expect(render("/legal").html).not.toContain('<script type="module"');
  });
});

describe("languages", () => {
  it("renders the language switch with each page's translated slug", () => {
    const html = render("/", { locale: "fr" }).html;
    expect(html).toContain(
      '<a href="/" hreflang="en" lang="en" data-odeon-locale="en">English</a>',
    );
    expect(html).toContain('data-odeon-locale="fr" aria-current="true">Français</a>');
  });
  it("embeds the alternates with the banner's text in the suggested language", () => {
    const html = render("/legal", { locale: "fr" }).html;
    const data = JSON.parse(/id="odeon-alternates">(.*?)<\/script>/.exec(html)![1]!) as {
      locale: string;
      alternates: { locale: string; href: string; text?: string }[];
    };
    expect(data.locale).toBe("fr");
    expect(data.alternates).toEqual([expect.objectContaining({ locale: "en", href: "/legal" })]);
    expect(data.alternates[0]!.text).toContain("English");
    expect(html).toContain("data-odeon-language-banner");
  });
  it("uses the snapshot's string overrides", () => {
    const html = render("/", { change: (s) => (s.strings["site.nav.menu"] = "Browse") }).html;
    expect(html).toContain('<span class="menu-label">Browse</span>');
  });
});

describe("fixed files", () => {
  const snapshot = fixtureSnapshot("fr");
  it("indexes one sitemap per enabled locale", () => {
    const xml = sitemapIndex({ snapshot, origin: `${ORIGIN}/` });
    expect(xml).toContain(`<loc>${ORIGIN}/sitemap-en.xml</loc>`);
    expect(xml).toContain(`<loc>${ORIGIN}/sitemap-fr.xml</loc>`);
  });
  it("lists a locale's pages and detail pages with alternates, without noindex pages", () => {
    const xml = sitemap({ snapshot, data: fixtureData("fr"), origin: ORIGIN });
    expect(xml).toContain(`<url><loc>${ORIGIN}/fr/</loc>`);
    expect(xml).toContain(`hreflang="x-default" href="${ORIGIN}/"`);
    expect(xml).toContain(`<loc>${ORIGIN}/fr/infos-pratiques/programmation-annoncee</loc>`);
    expect(xml).toContain(`hreflang="en" href="${ORIGIN}/practical-info/lineup-announced"`);
    expect(xml).not.toContain("legal");
    expect(xml.match(/<url>/g)).toHaveLength(2);
  });
  it("allows the site and its assets, and names the sitemap", () => {
    expect(robotsTxt({ origin: ORIGIN, sitemaps: true })).toBe(
      `User-agent: *\nAllow: /\nAllow: /_/assets/\nAllow: /_/media/\nDisallow: /_/\n\nSitemap: ${ORIGIN}/sitemap.xml\n`,
    );
  });
  it("names no sitemap where none is served, and still allows crawling", () => {
    expect(robotsTxt({ origin: ORIGIN, sitemaps: false })).toBe(
      "User-agent: *\nAllow: /\nAllow: /_/assets/\nAllow: /_/media/\nDisallow: /_/\n",
    );
  });
  it("names the site in the manifest, with the icon at 192 and 512", () => {
    const data = fixtureData("fr");
    expect(webManifest({ snapshot, data, urls: URLS })).toMatchObject({
      name: "Festival démo",
      lang: "fr",
      theme_color: "#0a0a0a",
      icons: [],
    });
    const withIcon = fixtureSnapshot("fr", withDetails);
    expect(webManifest({ snapshot: withIcon, data, urls: URLS }).icons.map((i) => i.sizes)).toEqual(
      ["192x192", "512x512"],
    );
  });
});

describe("detail pages", () => {
  it("shows a participant's sessions, details, links and group", () => {
    const html = render("/legal/les-etoiles", { change: withDetails }).html;
    expect(html).toContain("data-odeon-back");
    expect(html).toMatch(/<span data-odeon-back-label="[^"]*">Legal notice<\/span>/);
    expect(html).toContain("<dt>From</dt><dd>Lyon</dd>");
    expect(html).toContain('<a href="https://les-etoiles.example" rel="noopener">Website</a>');
    expect(html).toContain("Main stage");
    expect(html).toContain("<time datetime=");
    // A participant who is not on the edition's lineup is not in the feed: no page.
    expect(render("/legal/camille-roy", { change: withDetails }).status).toBe(404);
  });
  it("shows a place's sessions, its parent and a map link", () => {
    const html = render("/places/main-stage", { change: withDetails }).html;
    expect(html).toContain("Festival grounds");
    expect(html).toContain("openstreetmap.org/?mlat=45.7581");
    expect(html).toContain('<a href="/legal/les-etoiles">Les Étoiles</a>');
  });
  const rows = (html: string) =>
    [...html.matchAll(/<li>(<time.*?)<\/li>/g)].map((m) => m[1]!.replace(/<[^>]+>/g, "|"));
  it("says what each session of a participant is, and leaves out a title that is their name", () => {
    const html = render("/legal/les-etoiles", { change: withDetails }).html;
    // Their own set is titled by their name; the one they headline says who else is on.
    expect(html).toMatch(
      /<li><time datetime="2027-07-09">Friday, July 9<\/time><time datetime="2027-07-09T19:00:00Z"[^>]*>[^<]*<\/time><span class="appearance-where">Main stage<\/span><\/li>/,
    );
    expect(html).toContain(
      '<span class="appearance-what">with Aurore</span><span class="appearance-where">Main stage</span>',
    );
  });
  it("lists a place's sessions by festival day, and says when one has no time yet", () => {
    const html = render("/places/main-stage", { change: withDetails }).html;
    // The day is known, the time is not.
    expect(html).toContain(
      '<li><time datetime="2027-07-10">Saturday, July 10</time><span class="appearance-tba">Time to be announced</span><span class="appearance-what">Secret set</span></li>',
    );
    // The Club has no page of its own: its sessions on the main stage, for this test.
    const data = fixtureData("en");
    const moved = {
      ...data,
      get: data.get.bind(data),
      bySlug: data.bySlug.bind(data),
      query: (q: Parameters<typeof data.query>[0]) =>
        q.source === "sessions"
          ? data
              .query(q)
              .map((s) =>
                (s as { placeId?: string }).placeId === FIXTURE_PLACES.club
                  ? { ...(s as object), placeId: FIXTURE_PLACES.main }
                  : s,
              )
          : data.query(q),
    } as typeof data;
    const club = render("/places/main-stage", { change: withDetails, data: moved }).html;
    // Aurore starts at 00:30 on Saturday in Paris: the festival's Friday (the day starts at 06:00).
    expect(rows(club).find((r) => r.includes("Aurore|"))).toMatch(/^\|Friday, July 9\|\|12:30/);
    // Neither day nor time: no date is made up.
    expect(club).toContain(
      '<li><span class="appearance-tba">Time to be announced</span><span class="appearance-what">Silent disco</span></li>',
    );
  });
});

describe("activity pages", () => {
  const TALK = "5e550000-0000-4000-8000-000000000007";
  const CLOSING = "5e550000-0000-4000-8000-000000000009";
  const SOUND = "ac710000-0000-4000-8000-000000000002";
  const MAKING = "ac710000-0000-4000-8000-000000000001";
  const CHOIR = "ac710000-0000-4000-8000-000000000003";
  const AURORE = "9a470000-0000-4000-8000-000000000003";
  const LEA = "9a470000-0000-4000-8000-000000000004";
  /**
   * The fixture data with sessions changed by id, and slugs for the choir, the making-of, Aurore
   * and Léa Martin, who have none in the fixtures.
   */
  const changed = (changes: Record<string, object> = {}) => {
    const feeds = fixtureFeeds("en");
    const slugs: Record<string, string> = {
      [CHOIR]: "midnight-choir",
      [MAKING]: "making-of-the-festival",
      [AURORE]: "aurore",
      [LEA]: "lea-martin",
    };
    const slugged = <T extends { id: string }>(list: T[]) =>
      list.map((i) => (slugs[i.id] ? { ...i, slug: slugs[i.id] } : i));
    return dataWithPromos([], {
      feeds: {
        activities: slugged(feeds.activities!),
        participants: slugged(feeds.participants!),
        sessions: feeds.sessions!.map((s) => (changes[s.id] ? { ...s, ...changes[s.id] } : s)),
      },
    });
  };
  const talk = {
    doorsAt: "2027-07-10T13:30:00Z",
    priceMin: 25,
    priceMax: 35,
    currency: "EUR",
    availability: "fewLeft",
    onSaleAt: "2027-06-01T08:00:00Z",
    minimumAge: 18,
    links: [{ kind: "tickets", url: "https://tickets.example/sound-101" }],
  };
  const page = (
    changes: Record<string, object> = {},
    path = "/practical-info/sound-engineering-101",
  ) => render(path, { change: withDetails, data: changed(changes) });
  const jsonLd = (html: string) =>
    [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map(
      (m) => JSON.parse(m[1]!) as Record<string, unknown>,
    );
  const times = (html: string) =>
    [...html.matchAll(/<li data-session-id="([^"]+)"[^>]*>(.*?)<\/li>/g)].map((m) => ({
      id: m[1]!,
      text: m[2]!.replace(/<[^>]+>/g, "|"),
    }));

  it("serves an activity under the page the site names: its type, facts, fields and text", () => {
    const r = page();
    expect(r).toMatchObject({ status: 200, kind: "activity", pageId: HOME });
    const html = r.html;
    expect(html).toContain('<p class="meta detail-kind">Talk</p>');
    expect(html).toContain('<h1 class="display">Sound engineering 101</h1>');
    expect(html).toContain("<dt>Length</dt><dd>60 min</dd>");
    // The type's fields, in its order.
    expect(html).toContain("<dt>Level</dt><dd>beginner</dd><dt>Topics</dt><dd>live, mixing</dd>");
    expect(html).toContain("Une introduction à la sonorisation en direct.");
    expect(html).toContain("https://video.example/sound-101");
    // Without the type's own word, its sessions are "On the schedule".
    expect(html).toContain(
      '<section class="activity-sessions" id="sessions"><h2 class="small-heading">On the schedule</h2>',
    );
    expect(html).toContain('<meta property="og:title"');
  });

  it("names its participants by role, credits a line a role, and heads its sessions with the type's word", () => {
    const html = page({}, "/practical-info/midnight-choir").html;
    // The type's name and the tags of the activity and of its entry.
    expect(html).toContain('<p class="meta detail-kind">Show · Electronic · French pop</p>');
    expect(html).toContain(
      "<dt>Country</dt><dd>France</dd><dt>Conductor</dt><dd>Inès Laurent</dd>",
    );
    expect(html).toContain('<h2 class="small-heading">Performances</h2>');
    expect(times(html).map((t) => t.id)).toEqual(["5e550000-0000-4000-8000-000000000008", CLOSING]);
    // The closing concert: its label, and who is on with it, linked to their page.
    const closing = times(html).find((t) => t.id === CLOSING)!.text;
    expect(closing).toContain("Closing concert");
    expect(html).toContain('With <a href="/legal/les-etoiles">Les Étoiles</a>');
    const opera = page({}, "/practical-info/summer-opera");
    expect(opera.status).toBe(404);
  });

  it("lists a participant's activities with their role, and their sessions beside their own", () => {
    const html = page({}, "/legal/lea-martin").html;
    expect(html).toContain(
      '<h2 class="small-heading">Activities</h2><ul class="links detail-activities"><li><a href="/practical-info/making-of-the-festival">Making of the festival</a><span class="detail-role">Speaker</span></li></ul>',
    );
    // What the event calls its activities heads them.
    const named = render("/legal/lea-martin", {
      change: (snap) => {
        withDetails(snap);
        snap.event.activityName = "Show";
        snap.event.activityNamePlural = "Shows";
      },
      data: changed(),
    }).html;
    expect(named).toContain('<h2 class="small-heading">Shows</h2>');
    // The talk she gives is on her schedule.
    expect(html).toContain(
      '<span class="appearance-what"><a href="/practical-info/making-of-the-festival">Making of the festival</a></span>',
    );
    // Les Étoiles' own sets say who else is on, and the closing concert its activity and label.
    const etoiles = page({}, "/legal/les-etoiles").html;
    expect(etoiles).toContain(
      '<span class="appearance-what"><a href="/practical-info/midnight-choir">Midnight Choir</a> <span class="appearance-also">Closing concert</span></span>',
    );
    expect(etoiles).toContain('<span class="appearance-what">with Aurore</span>');
  });

  it("says on a place's page each session's title, its label beside it and who else is on", () => {
    const html = page({}, "/places/main-stage").html;
    expect(html).toContain(
      '<span class="appearance-what"><a href="/practical-info/midnight-choir">Midnight Choir</a> <span class="appearance-also">Closing concert · with Les Étoiles</span></span>',
    );
  });

  it("shows what each session is presented with, linked, both ways", () => {
    const shared = { [TALK]: { activityIds: [SOUND, MAKING] } };
    const sound = page(shared).html;
    expect(sound).toContain(
      '<span class="appearance-with">Presented with <a href="/practical-info/making-of-the-festival">Making of the festival</a></span>',
    );
    const making = page(shared, "/practical-info/making-of-the-festival").html;
    expect(times(making).map((t) => t.id)).toEqual(["5e550000-0000-4000-8000-000000000002", TALK]);
    expect(making).toContain(
      'Presented with <a href="/practical-info/sound-engineering-101">Sound engineering 101</a>',
    );
  });

  it("gives each session its price, doors, age, status and ticket button", () => {
    const [row] = times(page({ [TALK]: talk }).html);
    expect(row!.text).toContain("Saturday, July 10");
    expect(row!.text).toContain("Talks tent");
    expect(row!.text).toContain("Few tickets left");
    expect(row!.text).toContain("Doors 3:30 PM · €25 – €35 · 18+");
    const html = page({ [TALK]: talk }).html;
    expect(html).toContain(
      '<a class="appearance-buy" href="https://tickets.example/sound-101" rel="noopener">Tickets</a>',
    );
    const sold = page({ [TALK]: { ...talk, availability: "soldOut" } }).html;
    expect(sold).toContain(
      '<span class="appearance-buy is-sold-out" aria-disabled="true">Sold out</span>',
    );
    const off = page({ [TALK]: { ...talk, cancelledAt: "2027-07-01T00:00:00Z" } }).html;
    expect(off).toContain('data-cancelled="true"');
    expect(off).toContain('data-status="cancelled">Cancelled</span>');
    expect(off).not.toContain("tickets.example/sound-101");
    const later = page({ [TALK]: { postponedAt: "2027-07-01T00:00:00Z" } }).html;
    expect(later).toContain('data-status="postponed">Postponed</span>');
  });

  it("shows a session's minimum age, else the highest of its activities'", () => {
    const opera = "ac710000-0000-4000-8000-000000000004";
    // The talk shared with the opera, whose minimum age is 8: the session asks for it.
    const html = page({ [TALK]: { activityIds: [SOUND, opera] } }).html;
    expect(times(html)[0]!.text).toContain("8+");
    expect(
      times(page({ [TALK]: { activityIds: [SOUND, opera], minimumAge: 16 } }).html)[0]!.text,
    ).toContain("16+");
  });

  it("describes each session as an Event named after the activity", () => {
    const [event] = jsonLd(page({ [TALK]: talk }).html);
    expect(event).toMatchObject({
      "@type": "Event",
      name: "Sound engineering 101",
      description: "Une introduction à la sonorisation en direct.",
      startDate: "2027-07-10T14:00:00Z",
      endDate: "2027-07-10T15:00:00Z",
      doorTime: "2027-07-10T13:30:00Z",
      eventStatus: "https://schema.org/EventScheduled",
      location: { "@type": "Place", name: "Talks tent" },
      url: `${ORIGIN}/practical-info/sound-engineering-101`,
      offers: {
        "@type": "AggregateOffer",
        lowPrice: 25,
        highPrice: 35,
        priceCurrency: "EUR",
        availability: "https://schema.org/LimitedAvailability",
        validFrom: "2027-06-01T08:00:00Z",
        url: "https://tickets.example/sound-101",
      },
    });
    const off = jsonLd(page({ [TALK]: { postponedAt: "2027-07-01T00:00:00Z" } }).html)[0];
    expect(off).toMatchObject({ eventStatus: "https://schema.org/EventPostponed" });
    // The choir's two performances, the Les Étoiles of the second among its performers.
    const choir = jsonLd(page({}, "/practical-info/midnight-choir").html).filter(
      (n) => n["@type"] === "Event",
    );
    expect(choir).toHaveLength(2);
    expect(choir[1]!.performer).toEqual([
      { "@type": "PerformingGroup", name: "Les Étoiles", url: `${ORIGIN}/legal/les-etoiles` },
    ]);
  });

  it("is where a schedule row leads, else the headliner's page; a label alone leads nowhere", () => {
    const html = render("/", { change: withDetails, data: changed() }).html;
    expect(html).toContain(
      '<a href="/practical-info/sound-engineering-101">Sound engineering 101</a>',
    );
    expect(html).toContain('<a href="/legal/les-etoiles">Les Étoiles</a>');
    expect(html).toContain('<span class="session-title">Doors open</span>');
    // A link to a session leads where its row does.
    expect(html).toContain('<a href="/practical-info/midnight-choir">Midnight Choir</a>');
  });

  it("has no page for a session, and none while the site names no page for activities", () => {
    expect(page({}, "/practical-info/5e550000-0000-4000-8000-000000000007").status).toBe(404);
    expect(page({}, "/practical-info/exhibition-match").status).toBe(404);
    const without = (s: ReturnType<typeof fixtureSnapshot>) => {
      withDetails(s);
      delete s.site!.detailPages!.activities;
    };
    expect(render("/practical-info/sound-engineering-101", { change: without }).status).toBe(404);
  });

  it("redirects the slug of another locale, and names the alternates", () => {
    const fr = render("/practical-info/sonorisation-101", { change: withDetails });
    expect(fr.location).toBe("/practical-info/sound-engineering-101");
    const html = render("/practical-info/sound-engineering-101", { change: withDetails }).html;
    expect(html).toContain(`hreflang="fr" href="${ORIGIN}/fr/infos-pratiques/sonorisation-101"`);
  });

  it("lists activity pages in the sitemap, and no session", () => {
    const snapshot = fixtureSnapshot("en", withDetails);
    const xml = sitemap({ snapshot, data: fixtureData("en"), origin: ORIGIN });
    expect(xml).toContain(`<loc>${ORIGIN}/practical-info/sound-engineering-101</loc>`);
    expect(xml).toContain(`hreflang="fr" href="${ORIGIN}/fr/infos-pratiques/sonorisation-101"`);
    expect(xml).not.toContain("exhibition-match");
  });

  it("counts a view of the activity", () => {
    const html = render("/practical-info/sound-engineering-101", {
      change: (s) => {
        withDetails(s);
        s.site!.measurement = true;
      },
      assets: { insights: "insights.js" },
    }).html;
    expect(html).toContain(`"view":{"k":"activity","id":"${SOUND}"}`);
  });
});

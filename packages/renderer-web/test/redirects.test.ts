// Organizer redirects. The rule's shape is checked by `redirectProblems`.
import { describe, expect, it } from "vitest";
import {
  matchRedirect,
  normalizeRedirectFrom,
  normalizeRedirectTo,
  redirectProblems,
  type Redirect,
} from "../src/index.ts";

/** Indexed fields that carry a problem, each once. */
const issues = (list: Redirect[]) => [
  ...new Set(redirectProblems(list).map((p) => `${p.index}.${p.field}`)),
];
const one = (from: string, to: string) => issues([{ from, to }]).map((i) => i.slice(2));

describe("redirectProblems", () => {
  it("accepts a site path with query and fragment, or an https url, as the destination", () => {
    for (const to of [
      "/lineup",
      "/",
      "/lineup?day=2027-07-10#late",
      "https://tickets.example/2027?x=1",
      "HTTPS://example.com",
    ]) {
      expect(one("/old", to), to).toEqual([]);
    }
  });
  it("rejects an old path that is not a plain site path", () => {
    const bad = [
      "",
      "old",
      "https://example.com/old",
      "/",
      "///",
      "//evil.com",
      "/\\evil.com",
      "/old?x=1",
      "/old#x",
      "/a b",
      "/_",
      "/_/img/x",
      "/_/",
    ];
    for (const from of bad) expect(one(from, "/new"), JSON.stringify(from)).toEqual(["from"]);
    expect(one("/_next/static", "/new")).toEqual([]);
  });
  it("rejects a destination on another scheme or a protocol-relative one", () => {
    const bad = [
      "",
      "new",
      "http://example.com",
      "//evil.com",
      "/\\evil.com",
      "javascript:alert(1)",
      "mailto:a@b.co",
      "#top",
      "/a b",
    ];
    for (const to of bad) expect(one("/old", to), JSON.stringify(to)).toEqual(["to"]);
  });
  it("rejects a second entry for the same path, whatever its case or trailing slash", () => {
    expect(
      issues([
        { from: "/old", to: "/a" },
        { from: "/OLD/", to: "/b" },
      ]),
    ).toEqual(["1.from"]);
  });
  it("rejects a redirect to itself and one that points at another redirect", () => {
    expect(issues([{ from: "/old", to: "/Old/?x=1" }])).toEqual(["0.to"]);
    expect(
      issues([
        { from: "/a", to: "/b#x" },
        { from: "/b", to: "/c" },
      ]),
    ).toEqual(["0.to"]);
    expect(issues([{ from: "/old", to: "https://example.com/old" }])).toEqual([]);
  });
});

describe("prefix rules", () => {
  it("accepts /…/* rules and refuses a * elsewhere", () => {
    expect(one("/Blog/*", "/news")).toEqual([]);
    expect(one("/a/*", "/b/*?x=1")).toEqual([]);
    for (const from of ["/*", "/a*b", "/a/*/b", "/_/*"])
      expect(one(from, "/x"), from).toEqual(["from"]);
    expect(one("/a", "/b/*")).toEqual(["to"]);
    expect(one("/a/*", "/b/*/*")).toEqual(["to"]);
  });
  it("refuses rules that loop, and allows rules that shorten paths", () => {
    expect(issues([{ from: "/a/*", to: "/a/b/*" }])).toEqual(["0.to"]);
    expect(issues([{ from: "/a/*", to: "/a/b" }])).toEqual(["0.to"]);
    expect(
      issues([
        { from: "/x", to: "/blog/post" },
        { from: "/blog/*", to: "/x" },
      ]),
    ).toEqual(["0.to", "1.to"]);
    expect(
      issues([
        { from: "/es/*", to: "/*" },
        { from: "/programmation", to: "/lineup" },
        { from: "/blog/*", to: "/news/*" },
        { from: "/old", to: "/news/recap" },
      ]),
    ).toEqual([]);
  });
  it("matches exact rules first, then the longest prefix, filling in the *", () => {
    const list = [
      { from: "/programmation/*", to: "/lineup" },
      { from: "/programmation/artiste/*", to: "/artists/*" },
      { from: "/programmation/artiste/old", to: "/news" },
      { from: "/es/*", to: "https://es.example.com/*" },
    ];
    expect(matchRedirect(list, "/programmation/artiste/old")?.to).toBe("/news");
    expect(matchRedirect(list, "/Programmation/artiste/F%C3%A9der/")?.to).toBe("/artists/Féder");
    expect(matchRedirect(list, "/programmation/artiste")?.to).toBe("/artists/");
    expect(matchRedirect(list, "/programmation/jour-1")?.to).toBe("/lineup");
    expect(matchRedirect(list, "/programmation")?.to).toBe("/lineup");
    expect(matchRedirect(list, "/es/a/b")?.to).toBe("https://es.example.com/a/b");
    expect(matchRedirect(list, "/programmations")).toBeNull();
  });
  it("reads /blog* as /blog/*", () => {
    expect(normalizeRedirectFrom("blog*")).toBe("/blog/*");
    expect(normalizeRedirectFrom("/blog/*")).toBe("/blog/*");
  });
});

describe("matchRedirect", () => {
  const list = [
    { from: "/programmation/feder/", to: "/artists/feder" },
    { from: "/Infos-Pratiques", to: "/info" },
    { from: "/artistes/féder", to: "/artists/feder" },
  ];
  it("normalises the request path the way the old path is compared", () => {
    expect(matchRedirect(list, "/programmation/feder")?.to).toBe("/artists/feder");
    expect(matchRedirect(list, "/programmation/feder//")?.to).toBe("/artists/feder");
    expect(matchRedirect(list, "/INFOS-pratiques/")?.to).toBe("/info");
  });
  it("matches a percent-encoded request against the path as typed", () => {
    expect(matchRedirect(list, "/artistes/f%C3%A9der")?.to).toBe("/artists/feder");
    expect(matchRedirect(list, "/artistes/%E0%A4%A")).toBeNull();
  });
  it("matches whole paths only, and never the home page or an internal path", () => {
    expect(matchRedirect(list, "/programmation")).toBeNull();
    expect(matchRedirect(list, "/programmation/feder/live")).toBeNull();
    expect(matchRedirect(list, "/")).toBeNull();
    expect(matchRedirect([], "/old")).toBeNull();
    expect(matchRedirect([{ from: "/_/assets/*", to: "/x" }], "/_/assets/site.js")).toBeNull();
  });
});

describe("normalizeRedirectFrom", () => {
  it("adds the leading slash", () => {
    expect(normalizeRedirectFrom(" programmation/feder ")).toBe("/programmation/feder");
    expect(normalizeRedirectFrom("/programmation")).toBe("/programmation");
  });
  it("keeps only the path of a pasted URL", () => {
    expect(normalizeRedirectFrom("https://old.example.com/programmation/")).toBe("/programmation/");
    expect(normalizeRedirectFrom("http://old.example.com/a?p=1#top")).toBe("/a?p=1#top");
    expect(normalizeRedirectFrom("www.old.example.com/billetterie")).toBe("/billetterie");
    expect(normalizeRedirectFrom("//old.example.com/infos")).toBe("/infos");
  });
  it("leaves an empty value empty", () => {
    expect(normalizeRedirectFrom("  ")).toBe("");
  });
});

describe("normalizeRedirectTo", () => {
  it("adds the leading slash to a site path", () => {
    expect(normalizeRedirectTo("lineup")).toBe("/lineup");
    expect(normalizeRedirectTo("news/recap.html")).toBe("/news/recap.html");
    expect(normalizeRedirectTo("index.html")).toBe("/index.html");
    expect(normalizeRedirectTo("/lineup?x=1")).toBe("/lineup?x=1");
  });
  it("makes URLs https", () => {
    expect(normalizeRedirectTo("https://example.com/a")).toBe("https://example.com/a");
    expect(normalizeRedirectTo("http://example.com/a")).toBe("https://example.com/a");
    expect(normalizeRedirectTo("tickets.example.com/fest")).toBe(
      "https://tickets.example.com/fest",
    );
  });
  it("leaves an empty value empty", () => {
    expect(normalizeRedirectTo(" ")).toBe("");
  });
});

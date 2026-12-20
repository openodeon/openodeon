// Organizer redirects. The rule's shape is checked by `redirectProblems`.
import { describe, expect, it } from "vitest";
import { matchRedirect, redirectProblems, type Redirect } from "../src/index.ts";

/** Indexed fields that carry a problem, each once. */
const issues = (list: Redirect[]) => [
  ...new Set(redirectProblems(list).map((p) => `${p.index}.${p.field}`)),
];
const one = (from: string, to: string) => issues([{ from, to }]).map((i) => i.slice(2));

describe("redirectProblems", () => {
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
});

describe("matchRedirect", () => {
  const list = [
    { from: "/programmation/feder/", to: "/artists/feder" },
    { from: "/Infos-Pratiques", to: "/info" },
    { from: "/artistes/féder", to: "/artists/feder" },
  ];
  it("matches whole paths only, and never the home page or an internal path", () => {
    expect(matchRedirect(list, "/programmation")).toBeNull();
    expect(matchRedirect(list, "/programmation/feder/live")).toBeNull();
    expect(matchRedirect(list, "/")).toBeNull();
    expect(matchRedirect([], "/old")).toBeNull();
    expect(matchRedirect([{ from: "/_/assets/*", to: "/x" }], "/_/assets/site.js")).toBeNull();
  });
});

// Logos of the sites web links lead to: only with the install's logo.dev key in the
// snapshot, beside item links, FAQ links, footer links and the lines of a link list.
import { linkListBlock, type BlockJson, type LayoutSnapshot } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { renderBlock } from "../src/index.ts";
import { fixtureContext, render } from "./harness.ts";

const TOKEN = "pk_test12345678";
const withKey = (s: LayoutSnapshot) => void (s.logoDevToken = TOKEN);
const participants = (s: LayoutSnapshot) =>
  void (s.site!.detailPages = { participants: s.pages![0]!.id });
const logo = (domain: string, theme = "dark") =>
  `<img class="link-logo" src="https://img.logo.dev/${domain}?token=${TOKEN}&amp;size=64&amp;format=png&amp;theme=${theme}&amp;fallback=404" alt="" width="20" height="20" loading="lazy" decoding="async" referrerpolicy="no-referrer"/>`;

const linkList = (variant?: string): BlockJson =>
  ({
    id: "l",
    type: linkListBlock.type,
    variant,
    props: {
      items: [
        {
          id: "a",
          link: { kind: "url", url: "https://www.instagram.com/fest", label: "Instagram" },
        },
        { id: "b", link: { kind: "email", email: "hello@festival.example" } },
      ],
    },
  }) as BlockJson;

describe("link logos", () => {
  it("asks logo.dev for nothing on a site whose install has no key", () => {
    const page = render("/practical-info/les-etoiles", { change: participants });
    expect(page.status).toBe(200);
    expect(page.html).not.toContain("logo.dev");
    expect(render("/").html).not.toContain("logo.dev");
    expect(renderBlock(fixtureContext(), linkList())).toContain(
      '<li><a href="https://www.instagram.com/fest" rel="noopener">Instagram</a></li>',
    );
  });

  it("puts the logo of its site before each of an item's links", () => {
    const page = render("/practical-info/les-etoiles", {
      change: (s) => (participants(s), withKey(s)),
    });
    expect(page.html).toContain(
      `<a href="https://les-etoiles.example" rel="noopener">${logo("les-etoiles.example")}Website</a>`,
    );
    expect(page.html).toContain(
      `<a href="https://music.example/les-etoiles" rel="noopener">${logo("music.example")}Listen</a>`,
    );
  });

  it("asks for the logo drawn for the page's background", () => {
    const light = render("/practical-info/les-etoiles", {
      change: (s) => {
        participants(s);
        withKey(s);
        s.theme = { ...s.theme!, colors: { ...s.theme!.colors, background: "#ffffff" } };
      },
    });
    expect(light.html).toContain(logo("les-etoiles.example", "light"));
  });

  it("starts a link list's line to a web address with the logo, and leaves buttons and other links as they are", () => {
    const lines = renderBlock(fixtureContext("en", { change: withKey }), linkList());
    expect(lines).toContain(
      `<li><a href="https://www.instagram.com/fest" rel="noopener"><span>${logo("instagram.com")}Instagram</span></a></li>`,
    );
    expect(lines).toContain(
      '<li><a href="mailto:hello@festival.example">hello@festival.example</a></li>',
    );
    const buttons = renderBlock(fixtureContext("en", { change: withKey }), linkList("buttons"));
    expect(buttons).not.toContain("logo.dev");
  });

  it("puts the logo before a footer link that leaves the site", () => {
    const page = render("/", {
      change: (s) => {
        withKey(s);
        s.navigation!.footer.links = [
          { id: "f1", link: { kind: "page", pageId: s.pages![1]!.id } },
          { id: "f2", link: { kind: "url", url: "https://youtu.be/abc", label: "Videos" } },
        ];
      },
    });
    const footer = page.html.slice(page.html.indexOf('<footer class="colophon"'));
    expect(footer).toContain(
      `<a href="https://youtu.be/abc" rel="noopener">${logo("youtube.com")}Videos</a>`,
    );
    expect(footer.match(/img\.logo\.dev/g)).toHaveLength(1);
  });
});

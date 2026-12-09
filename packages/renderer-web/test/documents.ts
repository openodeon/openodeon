/**
 * The documents the renderer's own tests and the client runtime's tests share: the paths with a
 * golden file (`test/golden/`), and the home page in the states the runtime acts on, which are
 * rendered when a test asks for one and have no file.
 */
import { addPage, fixtureData, pretty, render, withVideo, type RenderOptions } from "./harness.ts";

/** The documents with a golden file in every golden locale. */
export const PATHS = {
  page: "/legal",
  article: "/practical-info/lineup-announced",
  "not-found": "/nowhere",
  home: "/",
} as const;

/** Participants get detail pages: under an Artists page, the articles' being under the first. */
const withParticipantPages: RenderOptions["change"] = (snapshot) => {
  snapshot.site!.detailPages = {
    ...snapshot.site!.detailPages,
    participants: addPage(snapshot, "artists", "Artists"),
  };
};

/** The home page in the states the runtime acts on, in English. `path` names another page. */
export const STATES = {
  // Names of the lineup lead to pages, so the blocks carry the quick view; and one such page.
  "home-quick": { change: withParticipantPages },
  "participant-quick": { path: "/artists/les-etoiles", change: withParticipantPages },
  // The schema's only carousel fixture is empty: the grid of images as a carousel of four.
  "home-carousel": {
    change: (snapshot) => {
      const grid = snapshot.pages?.[0]?.blocks.find((b) => b.id === "fx-image-grid");
      if (!grid) return;
      const [first] = grid.props.items as { id: string; imageId: string; caption?: string }[];
      grid.variant = "carousel";
      grid.props.items = ["a", "b", "c", "d"].map((id) => ({ ...first, id }));
    },
  },
  // A site with trackers of every consent category, rendered by a caller that tracks (the site).
  "home-trackers": {
    assets: { trackers: "trackers.js" },
    change: (snapshot) => {
      snapshot.site!.trackers = [
        { id: "a", kind: "plausible", value: "festival.example" },
        { id: "b", kind: "ga4", value: "G-ABCD1234" },
        { id: "c", kind: "metaPixel", value: "123456789012345" },
      ];
      snapshot.site!.privacyLink = { kind: "page", pageId: snapshot.pages![1]!.id };
    },
  },
  // A site that measures, rendered by a caller that counts (the site): the insights module's page.
  "home-insights": { assets: { insights: "insights.js" } },
  // Months before the edition: the countdowns show.
  "home-before": { now: new Date("2027-02-01T12:00:00Z"), moment: "before" },
  // The same, with the video the hero's video fixture names in the library.
  "home-video": {
    now: new Date("2027-02-01T12:00:00Z"),
    moment: "before",
    data: withVideo(fixtureData("en", new Date("2027-02-01T12:00:00Z"))),
  },
  // Back from the form handler, refused and accepted.
  "home-error": { query: "error=contact&fields=email:email,_consent:consent" },
  "home-sent": { query: "sent=contact" },
} satisfies Record<string, RenderOptions & { path?: string }>;

export type StateName = keyof typeof STATES;

/** The stylesheet has its own tests; a golden with it would change with every rule. */
export const withoutCss = (html: string) =>
  html.replace(/<style>[\s\S]*?<\/style>/, "<style></style>");

const rendered = new Map<StateName, string>();

/** A state's document as a golden file holds one: without the stylesheet, one tag per line. */
export function stateDocument(name: StateName): string {
  let html = rendered.get(name);
  if (html === undefined) {
    const { path = "/", ...options }: RenderOptions & { path?: string } = STATES[name];
    const result = render(path, options);
    if (result.errors.length)
      throw new Error(`${name} renders with errors`, { cause: result.errors[0] });
    html = pretty(withoutCss(result.html));
    rendered.set(name, html);
  }
  return html;
}

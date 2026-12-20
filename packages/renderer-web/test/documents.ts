/**
 * The documents the renderer's own tests and the client runtime's tests share: pages of the
 * fixture site, the home page (which holds every block's fixtures) in the states the runtime acts
 * on among them. A document is rendered when a test asks for it.
 */
import { pretty, render, type RenderOptions } from "./harness.ts";

/** The documents, in English. Without a `path`, the home page. */
export const STATES = {
  home: {},
  // A detail page, whose shell holds one text block, and the 404 page.
  article: { path: "/practical-info/lineup-announced" },
  "not-found": { path: "/nowhere" },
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
  // Back from the form handler, refused and accepted.
  "home-error": { query: "error=contact&fields=email:email,_consent:consent" },
  "home-sent": { query: "sent=contact" },
} satisfies Record<string, RenderOptions & { path?: string }>;

export type StateName = keyof typeof STATES;

/** The runtime reads no rule of the stylesheet, which is most of a document's bytes. */
const withoutCss = (html: string) => html.replace(/<style>[\s\S]*?<\/style>/, "<style></style>");

const rendered = new Map<StateName, string>();

/** A document without the stylesheet, one tag per line. It throws when a block failed to render. */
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

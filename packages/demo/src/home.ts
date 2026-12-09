/**
 * A festival's home as its data set orders it (`Dataset.hero`, `Dataset.home`), with its texts in
 * the event's languages and its pictures in the library: what `website.ts` and `app.ts` make their
 * blocks of. The parts that list the festival's content (lineup, news, map) are each builder's
 * own; the parts written for one festival (a text, photographs, cards, ticket prices) are made
 * here, the same for both, but for where their links lead.
 */
import type { Doc } from "./build.ts";

type Translated = Record<string, string>;

/** The home's opening: `DHero` with its picture, its loop and its logo in the library. */
export interface Hero {
  style: "poster" | "photo" | "video";
  imageId: string;
  videoId?: string | undefined;
  logoId?: string | undefined;
  shade?: "light" | "medium" | "strong" | undefined;
  line: Translated;
  text?: Translated | undefined;
}

type Only = { on?: "web" | "app" | undefined };
type Band = "surface" | "accent";

export interface TextPart extends Only {
  part: "text";
  heading?: Translated | undefined;
  body: Translated;
  variant?: "prose" | "centered" | undefined;
  imageId?: string | undefined;
  caption?: Translated | undefined;
  band?: Band | undefined;
  button?: { label: Translated; to: string } | undefined;
}
export interface GalleryPart extends Only {
  part: "gallery";
  heading?: Translated | undefined;
  variant?: "grid" | "carousel" | undefined;
  pictures: { imageId: string; caption?: Translated | undefined }[];
}
export interface CardsPart extends Only {
  part: "cards";
  heading?: Translated | undefined;
  variant?: "grid" | "list" | undefined;
  items: {
    ref: string;
    imageId?: string | undefined;
    heading: Translated;
    body?: Translated | undefined;
    to?: string | undefined;
    label?: Translated | undefined;
  }[];
}
export interface TicketsPart extends Only {
  part: "tickets";
  heading?: Translated | undefined;
  text?: Translated | undefined;
  items?:
    | {
        name: Translated;
        description?: Translated | undefined;
        price?: number | undefined;
        priceNote?: Translated | undefined;
        highlight?: boolean | undefined;
      }[]
    | undefined;
}
export interface ColumnsPart extends Only {
  part: "columns";
  band?: Band | undefined;
  parts: HomePart[];
}

/** `DHomePart`, resolved. */
export type HomePart =
  | (Only & { part: "countdown"; variant?: "blocks" | "inline" | undefined })
  | (Only & { part: "now" | "programme" | "activities" | "whatsOn" | "promo" | "map" | "links" })
  | (Only & {
      part: "lineup";
      variant?: "grid" | "list" | "directory" | undefined;
      limit?: number | undefined;
    })
  | (Only & { part: "news"; variant?: "grid" | "list" | undefined })
  | (Only & { part: "partners"; variant?: "strip" | "tiers" | undefined })
  | TicketsPart
  | TextPart
  | GalleryPart
  | CardsPart
  | ColumnsPart;

/** The link to a `DTarget` on one of the two, or nothing when it has no such place. */
export type LinkTo = (to: string, label?: Translated) => Record<string, unknown> | undefined;

const opt = (k: string, v: unknown) => (v === undefined ? {} : { [k]: v });

/** A text's blocks: the text, its picture, its button. `id` is the part's, the blocks' prefix. */
export function textBlocks(x: TextPart, id: string, link: LinkTo): Doc[] {
  const to = x.button && link(x.button.to, x.button.label);
  return [
    {
      id,
      type: "richText@1",
      variant: x.variant ?? "prose",
      props: { ...opt("heading", x.heading), body: x.body },
    },
    ...(x.imageId
      ? [
          {
            id: `${id}-picture`,
            type: "image@1",
            variant: "single",
            props: { items: [{ id: "a", imageId: x.imageId, ...opt("caption", x.caption) }] },
          },
        ]
      : []),
    ...(to ? [{ id: `${id}-button`, type: "button@1", props: { link: to } }] : []),
  ];
}

export function galleryBlock(x: GalleryPart, id: string): Doc {
  return {
    id,
    type: "image@1",
    variant: x.variant ?? "grid",
    props: {
      ...opt("heading", x.heading),
      items: x.pictures.map((p, i) => ({
        id: `p${i + 1}`,
        imageId: p.imageId,
        ...opt("caption", p.caption),
      })),
    },
  };
}

export function cardsBlock(x: CardsPart, id: string, link: LinkTo): Doc {
  return {
    id,
    type: "cards@1",
    variant: x.variant ?? "grid",
    props: {
      ...opt("heading", x.heading),
      items: x.items.map((c) => ({
        id: c.ref,
        ...opt("imageId", c.imageId),
        heading: c.heading,
        ...opt("body", c.body),
        ...opt("link", c.to ? link(c.to, c.label) : undefined),
      })),
    },
  };
}

/**
 * The tickets: the prices as cards that lead to the edition's shop, else a button to it. Nothing
 * without a shop.
 */
export function ticketsBlock(
  x: TicketsPart,
  id: string,
  shop: string | undefined,
  currency: string | undefined,
): Doc | undefined {
  if (!shop) return undefined;
  return {
    id,
    type: "tickets@1",
    variant: x.items?.length ? "cards" : "button",
    props: {
      ...opt("heading", x.heading),
      ...opt("text", x.text),
      items: (x.items ?? []).map((t, i) => ({
        id: `t${i + 1}`,
        name: t.name,
        ...opt("description", t.description),
        ...opt("price", t.price),
        ...opt("priceNote", t.priceNote),
        ...opt("highlight", t.highlight),
      })),
      ...(x.items?.length && currency ? { currency } : {}),
      link: { kind: "url", url: shop },
    },
  };
}

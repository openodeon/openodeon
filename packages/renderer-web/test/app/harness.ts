/**
 * The app screen's test harness: the schema's app fixtures as an app snapshot, over the fixture
 * feeds of the web harness, with the apps' real catalog strings.
 *
 * `stage` is the setup of the iPhone app's golden images
 * (`apps/ios/OpenodeonSnapshotTests/BlockGoldenTests.swift`): one block fixture at phone width on
 * the theme's background, a week before the fixture edition, the content in English, the
 * interface in the configuration's locale, placeholder art for pictures and one favorite session.
 */
import { createI18n } from "@openodeon/i18n";
import {
  blockRegistry,
  fixtureLayoutSnapshot,
  type BlockFixture,
  type LayoutSnapshot,
  type StoredBlock,
} from "@openodeon/schema";
import {
  appContext,
  appDocument,
  renderAppBlock,
  type AppContext,
  type AppRenderInput,
} from "../../src/app/index.ts";
import type { Translate } from "../../src/index.ts";
import type { SiteData } from "../../src/types.ts";
import { chainOf, fixtureData, promoDrawer, URLS, venueEvent, wireBlock } from "../harness.ts";

/** The app's golden images are taken at this width, and at this instant. */
export const STAGE_WIDTH = 393;
export const STAGE_NOW = new Date("2027-07-02T10:00:00Z");
export const STAGE_FAVORITES = ["session:5e550000-0000-4000-8000-000000000004"];
/** The dark palette of the app's golden images. */
export const STAGE_DARK = {
  background: "#0a0a0a",
  surface: "#171717",
  border: "#2E2E36",
  text: "#fafafa",
  muted: "#a3a3a3",
  primary: "#ff3d8b",
  onPrimary: "#0a0a0a",
};

export interface StageConfig {
  locale: string;
  dark?: boolean;
  /** The fixture event as a venue, with its shows (a fixture marked `venue`). */
  venue?: boolean;
}
/** The configurations of the app's golden images, named as their files are. */
export const STAGE_CONFIGS: StageConfig[] = [
  { locale: "en" },
  { locale: "en", dark: true },
  { locale: "de" },
];
export const configName = (c: StageConfig) => `${c.locale}-${c.dark ? "dark" : "light"}`;

/** The apps' strings of a locale from the real catalog. */
export function appTranslator(locale: string, overrides?: Record<string, string>): Translate {
  const i18n = createI18n("app", locale, overrides);
  return (message, values) => i18n.t(message, values);
}

/**
 * App-surface types the apps do not draw yet, as their `ClientInfo` lists them: the app screen
 * draws none of them either.
 */
const NOT_RENDERED = new Set<string>([]);

/**
 * Every fixture of every app-surface block the apps draw, named as the app's golden images name
 * them.
 */
export function appFixtures(): { name: string; type: string; fixture: BlockFixture }[] {
  return blockRegistry
    .all()
    .filter((d) => d.surfaces.includes("app") && !NOT_RENDERED.has(d.type))
    .flatMap((d) =>
      d.fixtures.map((fixture) => ({
        name: `${d.type.replace("@", "-")}-${fixture.name}`,
        type: d.type,
        fixture,
      })),
    );
}

/** The fixture app as an English app snapshot whose one screen holds `blocks`. */
export function appSnapshot(
  blocks: StoredBlock[],
  config: StageConfig = { locale: "en" },
): LayoutSnapshot {
  const chain = chainOf(config.locale);
  const theme = fixtureLayoutSnapshot.app!.theme;
  const snapshot = structuredClone({
    ...fixtureLayoutSnapshot,
    locale: "en",
    killSwitches: [],
    strings: {},
    app: {
      ...fixtureLayoutSnapshot.app!,
      theme: config.dark ? { ...theme, colors: STAGE_DARK } : theme,
    },
    screens: [
      {
        id: "golden",
        title: "Golden",
        // Moments are the shell's: every fixture renders on the stage.
        blocks: blocks.map((b) => {
          const { moments: _moments, ...block } = wireBlock(b, chain);
          return block;
        }),
      },
    ],
  }) as LayoutSnapshot;
  if (config.venue) venueEvent(snapshot);
  if (sells(blocks)) {
    // The event sells its own tickets: `tickets@1`'s `sale` style draws its types.
    snapshot.event.ticketsUrl = "https://festival.example/tickets";
    snapshot.event.ticketsCurrency = "EUR";
  }
  return snapshot;
}

const sells = (blocks: StoredBlock[]) =>
  blocks.some((b) => b.type === "tickets@1" && b.variant === "sale");

/**
 * The fixture edition's sale as the `ticket-types` feed gives it, the types of the app's golden
 * images (`BlockGoldenTests.sale`): a pass, day tickets, a free kids' pass, one whose sale opens
 * later; a type that needs a code and one whose sale ended are left out.
 */
const SALE_TYPES = [
  {
    n: 1,
    name: "Full festival pass",
    scope: "edition",
    price: 12_000,
    description: "Every day of the festival, camping not included.",
  },
  { n: 2, name: "Friday", scope: "days", price: 4_550, days: ["2027-07-09"] },
  { n: 3, name: "Saturday", scope: "days", price: 4_550, days: ["2027-07-10"] },
  { n: 4, name: "Kids' pass", scope: "edition", price: 0, description: "Under 12, with an adult." },
  {
    n: 5,
    name: "Sunday",
    scope: "days",
    price: 4_550,
    days: ["2027-07-11"],
    saleFrom: "2027-07-05T08:00:00Z",
  },
  { n: 6, name: "Crew", scope: "edition", price: 0, requiresCode: true },
  { n: 7, name: "Early bird", scope: "edition", price: 9_000, saleUntil: "2027-05-01T00:00:00Z" },
].map(({ n, ...t }, position) => ({
  id: `71000000-0000-4000-8000-00000000000${n}`,
  kind: "admission",
  position,
  status: "published",
  schemaVersion: 1,
  ...t,
}));

/** `data` with the sale's ticket types. */
function withSale(data: SiteData): SiteData {
  return {
    ...data,
    query: data.query.bind(data),
    bySlug: data.bySlug.bind(data),
    get: data.get.bind(data),
    list: ((feed: string) =>
      feed === "ticket-types" ? SALE_TYPES : (data.list?.(feed as never) ?? [])) as NonNullable<
      SiteData["list"]
    >,
  };
}

/** The render input of the stage, for `renderAppScreen` or `appContext`. */
export function stageInput(
  blocks: StoredBlock[],
  config: StageConfig = { locale: "en" },
  more: Partial<AppRenderInput> = {},
): AppRenderInput {
  return {
    snapshot: appSnapshot(blocks, config),
    screenId: "golden",
    data: sells(blocks)
      ? withSale(fixtureData("en", STAGE_NOW, config.venue))
      : fixtureData("en", STAGE_NOW, config.venue),
    now: STAGE_NOW,
    moment: config.venue ? "open" : "before",
    urls: URLS,
    media: "placeholder",
    frames: "placeholder",
    locale: config.locale,
    t: appTranslator(config.locale),
    favorites: STAGE_FAVORITES,
    promos: promoDrawer(),
    ...more,
  };
}

/** A context over the stage, for rendering one block or calling a helper. Errors throw. */
export function stageContext(
  blocks: StoredBlock[] = [],
  config: StageConfig = { locale: "en" },
  more: Partial<AppRenderInput> = {},
): AppContext {
  return appContext(
    stageInput(blocks, config, {
      onError: (e) => {
        throw e.error;
      },
      ...more,
    }),
  );
}

/** One block fixture on the stage, as a document: the block with 16 points above and below. */
export function stageDocument(block: StoredBlock, config: StageConfig = { locale: "en" }): string {
  const ctx = stageContext([block], config);
  const html = renderAppBlock(ctx, ctx.screen!.blocks[0]!);
  return appDocument(
    ctx,
    `<main class="oa-screen" data-stage="" style="padding-block:16px">${html}</main>`,
  );
}

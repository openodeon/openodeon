/**
 * The writes that turn a website or an app on with the starting point chosen on
 * `product-start.tsx`, the ones an API client would send: pages, then the site document that names
 * the home page and the menu; one write of the app document. Loaded when one is turned on.
 *
 * A starting point holds no made-up content: its blocks list the event's own sessions, lineup,
 * news, places, questions and partners, so they fill in as the content is written. Page titles,
 * addresses and headings are written in each of the event's languages, from the admin's catalog,
 * and are the organizer's content from then on.
 */
import { newBlockId } from "@openodeon/document";
import { msg, type MessageDescriptor } from "@openodeon/i18n";
import type { EventResource } from "@openodeon/sdk";
import { api, errorCode } from "../api/client.ts";
import { slugify } from "../forms/patch.ts";
import { translatorFor, type T } from "../i18n/i18n.tsx";

/** The texts a starting website is written with. */
const W = {
  home: msg("admin.start.text.home", "Home"),
  program: msg("admin.start.text.program", "Program"),
  news: msg("admin.start.text.news", "News"),
  info: msg("admin.start.text.info", "Information"),
  seeProgram: msg("admin.start.text.see_program", "See the program"),
  lineup: msg("admin.start.text.lineup", "Lineup"),
  schedule: msg("admin.start.text.schedule", "Schedule"),
  places: msg("admin.start.text.places", "Places"),
  faq: msg("admin.start.text.faq", "Questions and answers"),
  partners: msg("admin.start.text.partners", "Partners"),
};

type Texts = Record<string, string>;
type Block = { id: string; type: string; variant?: string; props: Record<string, unknown> };

const block = (type: string, props: Record<string, unknown>, variant?: string): Block => ({
  id: newBlockId(),
  type,
  ...(variant ? { variant } : {}),
  props,
});

/** What the event is called in each of its languages, its slug where it has no name. */
function eventName(event: EventResource, locales: readonly string[]): Texts {
  const name = (event.name ?? {}) as Texts;
  const any = Object.values(name).find(Boolean) ?? event.slug;
  return Object.fromEntries(locales.map((l) => [l, name[l] || any]));
}

async function siteExists(eventId: string): Promise<boolean> {
  try {
    await api.site.get({ event: eventId });
    return true;
  } catch (err) {
    if (errorCode(err) === "site_not_found") return false;
    throw err;
  }
}

/** Turns the website on with a starting point. Throws what the API refused. */
export async function startSite(
  event: EventResource,
  locales: readonly string[],
  starter: string,
): Promise<void> {
  // Turned on meanwhile, from another window or by someone else: theirs stays as it is.
  if (await siteExists(event.id)) return;
  const ts: [string, T][] = await Promise.all(
    locales.map(async (l) => [l, await translatorFor(l)] as [string, T]),
  );
  const text = (m: MessageDescriptor): Texts => Object.fromEntries(ts.map(([l, t]) => [l, t(m)]));
  const english = await translatorFor("en");
  const title = eventName(event, locales);
  const at = { event: event.id };
  let position = 0;
  const page = async (name: MessageDescriptor, blocks: Block[]): Promise<string> => {
    const titles = text(name);
    const made = await api.pages.create(
      {
        title: titles,
        // A title without a letter an address takes (another script) gets the English address.
        slug: Object.fromEntries(
          Object.entries(titles).map(([l, v]) => [l, slugify(v) || slugify(english(name))]),
        ),
        // Part of the first publish, like a page made by hand before it.
        status: "published",
        position: position++,
        blocks,
      } as never,
      at,
    );
    return made.id;
  };
  const lineup = () =>
    block("lineup@1", { heading: text(W.lineup), query: { source: "participants", sort: "rank" } });
  const partners = () =>
    block("sponsors@1", {
      heading: text(W.partners),
      query: { source: "partners", sort: "position" },
    });
  const faq = () =>
    block("faq@1", { heading: text(W.faq), query: { source: "faqs", sort: "position" } });

  if (starter === "empty") {
    await api.site.update({ title } as never, at);
    return;
  }
  if (starter === "one-page") {
    const home = await page(W.home, [
      block("hero@1", { heading: title }, "minimal"),
      lineup(),
      block("schedule@1", {
        heading: text(W.schedule),
        query: { source: "sessions", sort: "start" },
        groupBy: "day",
      }),
      faq(),
      partners(),
    ]);
    await api.site.update({ title, homePageId: home } as never, at);
    return;
  }
  // The home page links to the program, so it is written after it and moved first.
  position = 1;
  const program = await page(W.program, [
    block("schedule@1", { query: { source: "sessions", sort: "start" }, groupBy: "day" }),
  ]);
  const news = await page(W.news, [
    block("news@1", { query: { source: "articles", sort: "published" } }, "grid"),
  ]);
  const info = await page(W.info, [
    block("places@1", { heading: text(W.places), query: { source: "places", sort: "position" } }),
    faq(),
  ]);
  position = 0;
  const home = await page(W.home, [
    block(
      "hero@1",
      {
        heading: title,
        link: { kind: "page", pageId: program, label: text(W.seeProgram) },
      },
      "minimal",
    ),
    lineup(),
    block("news@1", {
      heading: text(W.news),
      query: { source: "articles", sort: "published", limit: 3 },
    }),
    partners(),
  ]);
  await api.site.update(
    {
      title,
      homePageId: home,
      navigation: [program, news, info].map((pageId) => ({
        id: newBlockId(),
        link: { kind: "page", pageId },
        children: [],
      })),
    } as never,
    at,
  );
}

/** The screens of the Essentials app, among the festival pack's default ones. */
const ESSENTIAL_SCREENS = ["home", "schedule", "info"];

/**
 * Turns the app on with a starting point: the first write of its document stores it. The full app
 * is the festival pack's default document, which that write starts from; Essentials keeps three of
 * its screens, each a tab.
 */
export async function startApp(event: EventResource, starter: string): Promise<void> {
  const at = { event: event.id };
  const doc = await api.app.get(at);
  // Turned on meanwhile, from another window or by someone else: theirs stays as it is.
  if (doc.id !== null) return;
  if (starter !== "essentials") {
    await api.app.update({} as never, at);
    return;
  }
  const kept = <X extends { screenId: string }>(entries: readonly X[]) =>
    entries.filter((e) => ESSENTIAL_SCREENS.includes(e.screenId));
  const tabs = [...kept(doc.tabs), ...kept(doc.more)];
  await api.app.update(
    {
      screens: doc.screens.filter((s) => ESSENTIAL_SCREENS.includes(s.id)),
      tabs,
      more: [],
    } as never,
    at,
  );
}

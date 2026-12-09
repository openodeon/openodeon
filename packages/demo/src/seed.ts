/**
 * Writes the demo's events into a running install through the management API, signed in as
 * the organization's owner: every row goes through the normal write path (validation, audit,
 * translation state, feed positions), and images are stored files. Seeding again updates the same
 * items.
 */
import { readFileSync } from "node:fs";
import type { Api } from "./api.ts";
import { DEFAULT_SIZES, generateFestival } from "./generated.ts";
import { demoId, website, type AppDoc, type Built, type BuiltMedia, type Doc } from "./build.ts";
import { measure, pool, rasterize } from "./media.ts";
import { insightsSql } from "./insights.ts";
import { ORG_SLUG } from "./stack.ts";
import { addDemoForms, demoSubmissions, submissionsSql } from "./submissions.ts";
import { addDemoTickets, seedTickets } from "./tickets.ts";
import { firstDay, type When } from "./time.ts";

const BULK = 500;

/** An event to seed: its slug, and what the seed writes for it. */
export interface Source {
  slug: string;
  build: () => Built | Promise<Built>;
}

export interface SeededEvent {
  key: string;
  slug: string;
  /** The current edition's dates. */
  startsOn: string;
  endsOn: string;
  counts: Record<string, number>;
}

/**
 * Bulk upsert by id. An item deleted in the admin since the last seed is restored first. The docs
 * of a resource made in an event carry its `eventId`, which goes in `?event=`.
 */
async function bulk(api: Api, resource: string, docs: Doc[]): Promise<void> {
  const event = docs[0]?.eventId;
  const path = `/v1/${resource}/bulk${typeof event === "string" ? `?event=${event}` : ""}`;
  for (let i = 0; i < docs.length; i += BULK) {
    const items = docs.slice(i, i + BULK).map(({ eventId: _, ...d }) => d);
    for (let attempt = 0; ; attempt++) {
      const res = await api.request("POST", path, { json: { items } });
      if (res.ok) break;
      const text = await res.text();
      const error = (
        JSON.parse(text || "{}") as { error?: { code?: string; details?: { index?: number } } }
      ).error;
      const at = error?.details?.index;
      if (error?.code === "deleted" && at !== undefined && attempt < items.length) {
        await api.json("POST", `/v1/${resource}/${items[at]!.id}/restore`);
        continue;
      }
      const which = at === undefined ? "" : ` (item ${JSON.stringify(items[at]).slice(0, 300)})`;
      throw new Error(`POST /v1/${resource}/bulk: ${res.status} ${text.slice(0, 500)}${which}`);
    }
  }
}

/**
 * Stores each image once: the file through `/v1/files`, then the media item with its own id. An
 * image that is already in the library is left as it is. An image is drawn for the demo (`art`,
 * an SVG, or the PNG of it) or a file on disk, measured as the server measures it, since the item
 * must state the size the server reads.
 */
async function uploadMedia(api: Api, media: BuiltMedia[]): Promise<void> {
  const docs: Doc[] = [];
  await pool(media, 8, async (m) => {
    const existing = await api.request("GET", `/v1/media/${m.id}`);
    await existing.body?.cancel();
    if (existing.ok) return;
    let bytes: Uint8Array;
    let described: { contentType: string; width?: number; height?: number };
    if (m.art && m.png) {
      bytes = await rasterize(m.art.svg);
      described = { contentType: "image/png", width: m.art.width, height: m.art.height };
    } else if (m.art) {
      bytes = new TextEncoder().encode(m.art.svg);
      described = { contentType: "image/svg+xml", width: m.art.width, height: m.art.height };
    } else if (m.file) {
      bytes = new Uint8Array(readFileSync(m.file.path));
      const measured = await measure(bytes);
      if (!measured) throw new Error(`${m.file.url}: not an image the library takes`);
      described = measured;
    } else throw new Error(`media ${m.id} has neither art nor a file`);
    const file = await api.request("POST", "/v1/files", {
      body: bytes,
      headers: { "content-type": described.contentType },
    });
    if (!file.ok) throw new Error(`POST /v1/files: ${file.status} ${await file.text()}`);
    docs.push({
      id: m.id,
      fileId: ((await file.json()) as { id: string }).id,
      size: bytes.byteLength,
      ...described,
      ...(m.alt ? { alt: m.alt } : {}),
      ...(m.credit ? { credit: m.credit } : {}),
    });
  });
  if (docs.length) await bulk(api, "media", docs);
}

/** The site document, then a publish, which does nothing when nothing changed. */
async function publishSite(api: Api, eventId: string, site: Record<string, unknown>) {
  await api.json("PATCH", `/v1/site?event=${eventId}`, site);
  await api.json("POST", `/v1/site/publish?event=${eventId}`, {});
}

/**
 * The festival pack's default app, named after the site, with `change` made to it (its screens and
 * tabs, and its theme and icon when it gives them), then a publish, which does nothing when
 * nothing changed.
 */
async function publishApp(
  api: Api,
  eventId: string,
  site: Record<string, unknown>,
  change?: Built["app"],
) {
  const patch: Record<string, unknown> = site.title ? { name: site.title } : {};
  if (change) {
    const changed = change(await api.json<AppDoc>("GET", `/v1/app?event=${eventId}`));
    patch.screens = changed.screens;
    patch.tabs = changed.tabs;
    patch.more = changed.more;
    if (changed.theme) patch.theme = changed.theme;
    if (changed.iconId) patch.iconId = changed.iconId;
    if (changed.splashId) patch.splashId = changed.splashId;
    if (changed.splashColor) patch.splashColor = changed.splashColor;
  }
  if (Object.keys(patch).length) await api.json("PATCH", `/v1/app?event=${eventId}`, patch);
  await api.json("POST", `/v1/app/publish?event=${eventId}`, {});
}

async function write(api: Api, b: Built): Promise<SeededEvent> {
  await uploadMedia(api, b.media);
  const counts: Record<string, number> = { media: b.media.length };
  for (const step of b.steps) {
    await bulk(api, step.resource, step.docs);
    counts[step.resource] = (counts[step.resource] ?? 0) + step.docs.length;
  }
  await publishSite(api, b.eventId, b.site);
  await publishApp(api, b.eventId, b.site, b.app);
  return { key: b.key, slug: b.eventSlug, startsOn: b.startsOn, endsOn: b.endsOn, counts };
}

/**
 * An event with the generated edition (750 sessions, 750 participants, 120
 * activities, text of made-up words): for lists, search and sync at festival size.
 */
async function writeLarge(api: Api, when: When, mediaIds: string[]): Promise<SeededEvent> {
  const startsOn = firstDay(when, DEFAULT_SIZES.days, "Europe/Paris");
  const f = generateFestival({
    sizes: DEFAULT_SIZES,
    locales: ["en", "fr", "de"],
    mediaIds,
    // Any fixed number: the generator's ids depend on it, so seeding again updates.
    seed: 20_261_111,
    startsOn,
  });
  const eventId = f.event.id;
  const web = website({
    id: (ref) => demoId("large", "page", ref),
    eventId,
    name: f.edition.name as Record<string, string>,
  });
  const steps: [string, Doc[]][] = [
    ["events", [f.event]],
    ["editions", [f.edition]],
    ["tags", f.tags],
    ["categories", f.categories],
    ...f.places.map((level): [string, Doc[]] => ["places", level]),
    ["place-entries", f.placeEntries],
    ["participants", f.participants],
    ["lineup-entries", f.lineup],
    ["activity-types", f.activityTypes],
    ["activities", f.activities],
    ["activity-entries", f.activityEntries],
    ["sessions", f.sessions],
    ["partners", f.partners],
    ["partner-entries", f.partnerEntries],
    ["faqs", f.faqs],
    ["articles", f.articles],
    ["pages", f.pages],
    ["pages", [...web.pages.slice(1), web.pages[0]!]],
  ];
  const counts: Record<string, number> = {};
  for (const [resource, docs] of steps) {
    await bulk(api, resource, docs);
    counts[resource] = (counts[resource] ?? 0) + docs.length;
  }
  await publishSite(api, eventId, web.site);
  await publishApp(api, eventId, web.site);
  return {
    key: "large",
    slug: f.event.slug as string,
    startsOn,
    endsOn: f.edition.endsOn as string,
    counts,
  };
}

/**
 * Sends a request again when its connection was reset before an answer, twice at most: the
 * server closes a connection left idle while an event is built, and a request sent on it as it
 * closes fails without having been read. Every write of the seed is by id, so one sent twice
 * writes the same thing.
 */
function retryResets(api: Api) {
  const request = api.request.bind(api);
  api.request = async (...args) => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await request(...args);
      } catch (e) {
        const code = ((e as Error).cause as { code?: string } | undefined)?.code;
        if (
          attempt >= 2 ||
          !(e instanceof TypeError) ||
          !/ECONNRESET|EPIPE|UND_ERR_SOCKET/.test(code ?? "")
        )
          throw e;
      }
    }
  };
}

export async function seed(
  api: Api,
  o: {
    sources: Source[];
    /** When the generated event is. */
    when: When;
    large: boolean;
    log: (s: string) => void;
    /**
     * Runs SQL as the database's owner: each event's insights counters (`insights.ts`), its
     * forms' submissions (`submissions.ts`) and its ticket sales' opening (`tickets.ts`).
     */
    sql?: (text: string) => void;
  },
): Promise<SeededEvent[]> {
  retryResets(api);
  const out: SeededEvent[] = [];
  let media: string[] = [];
  for (const source of o.sources) {
    const slug = source.slug;
    o.log(`seed: ${slug}`);
    const b = await source.build();
    // What an event asks for (`extras`): the volunteer form, native ticket sales.
    addDemoForms(b);
    addDemoTickets(b);
    const started = Date.now();
    out.push(await write(api, b));
    await seedTickets(api, b, o.sql, o.log);
    if (!media.length) media = b.media.map((m) => m.id);
    if (o.sql) {
      const submissions = demoSubmissions(b);
      if (submissions.length) {
        o.log(`seed: ${slug} form submissions`);
        o.sql(submissionsSql(b, submissions, ORG_SLUG));
      }
      o.log(`seed: ${slug} insights (installs, notifications, counters)`);
      o.sql(insightsSql(b, ORG_SLUG));
    }
    o.log(`seed: ${slug} written in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  }
  if (o.large) {
    o.log("seed: load-fest (750 sessions, 750 participants, 120 activities)");
    // Its pictures are the first event's.
    out.push(await writeLarge(api, o.when, media));
  }
  return out;
}

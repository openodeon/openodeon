/**
 * A festival-sized edition, generated from a seed: made-up names and text, no customer data. The
 * shapes are the management API's create bodies (apps/server/openapi/v1.json), so the seeder sends
 * them through `POST /v1/<resource>/bulk` and the normal write path.
 *
 * Text sizes follow what festival apps carry: artist biographies of 0.5 to 2.5 KB per locale,
 * activity descriptions of 0.3 to 1.5 KB, article bodies of 1 to 4 KB, FAQ answers of 0.2 to 0.8 KB. French and German run about 15% and
 * 25% longer than English, as translations do.
 */
import { createHash } from "node:crypto";

export interface Sizes {
  participants: number;
  /** Films, shows and talks, most of them on in more than one session. */
  activities: number;
  sessions: number;
  places: number;
  categories: number;
  tags: number;
  partners: number;
  faqs: number;
  articles: number;
  pages: number;
  media: number;
  days: number;
}

export const DEFAULT_SIZES: Sizes = {
  participants: 750,
  activities: 120,
  sessions: 750,
  places: 150,
  categories: 20,
  tags: 300,
  partners: 200,
  faqs: 50,
  articles: 200,
  pages: 10,
  media: 200,
  days: 3,
};

export type Doc = Record<string, unknown> & { id: string };

export interface Festival {
  event: Doc;
  edition: Doc;
  tags: Doc[];
  categories: Doc[];
  /** Venues first: stages and rooms name them as `parentId`. Places belong to the event. */
  places: Doc[][];
  /** One per place: what puts it in the edition, with its order there. */
  placeEntries: Doc[];
  participants: Doc[];
  lineup: Doc[];
  /** Belong to the event: what its activities are (films, shows, talks), with fields and roles. */
  activityTypes: Doc[];
  /** Belong to the event; each is in the edition through its entry. */
  activities: Doc[];
  activityEntries: Doc[];
  /**
   * Occurrences: a performer billed as headliner (sometimes with a support act), one or more
   * activities (sometimes with a guest), or a label of their own ("Doors open").
   */
  sessions: Doc[];
  /** Partners belong to the event. */
  partners: Doc[];
  /** One per partner: what puts it in the edition, with its order and its tier there. */
  partnerEntries: Doc[];
  faqs: Doc[];
  articles: Doc[];
  pages: Doc[];
  /** Translations for the uploaded media (alt text and credit), by media id. */
  mediaText: Doc[];
}

/** mulberry32: small, fast, and the same sequence on every machine. */
export function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]!,
    chance: (p: number) => next() < p,
    uuid: () => {
      const h = Array.from({ length: 32 }, () => Math.floor(next() * 16).toString(16));
      h[12] = "4";
      h[16] = "89ab"[Math.floor(next() * 4)]!;
      const s = h.join("");
      return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
    },
  };
}
type Rng = ReturnType<typeof rng>;

// Syllables per locale, so each language's text looks different and compresses like text.
const SYLLABLES: Record<string, string[]> = {
  en: "the an or ing er ly ble ment sound light night wave stone river field song dark bright fire ear th ock ow ight ay".split(
    " ",
  ),
  fr: "le la des ent ion eau ière que mon son nuit lu mière fleuve champ chan son ombre clair feu ou é è ai".split(
    " ",
  ),
  de: "der die und ung keit lich sch acht nacht licht welle stein fluss feld lied dunkel hell feuer ei au ie ch".split(
    " ",
  ),
};
const STRETCH: Record<string, number> = { en: 1, fr: 1.15, de: 1.25 };

function word(r: Rng, locale: string): string {
  const syl = SYLLABLES[locale] ?? SYLLABLES.en!;
  let w = "";
  for (let i = r.int(1, 3); i > 0; i--) w += r.pick(syl);
  return w;
}

/** Sentences of made-up words, about `bytes` long. */
function prose(r: Rng, locale: string, bytes: number): string {
  const target = Math.round(bytes * (STRETCH[locale] ?? 1));
  const parts: string[] = [];
  let len = 0;
  while (len < target) {
    const n = r.int(6, 16);
    const words = Array.from({ length: n }, () => word(r, locale));
    words[0] = words[0]!.charAt(0).toUpperCase() + words[0]!.slice(1);
    const s = words.join(" ") + ".";
    parts.push(s);
    len += s.length + 1;
    if (r.chance(0.12)) {
      parts.push("\n\n");
      len += 2;
    }
  }
  return parts
    .join(" ")
    .replace(/ \n\n /g, "\n\n")
    .trim();
}

const CONS = "bdfgklmnprstvz";
const VOW = "aeiou";
function name(r: Rng, parts = 2): string {
  const one = () => {
    let s = "";
    for (let i = r.int(2, 3); i > 0; i--) s += r.pick([...CONS]) + r.pick([...VOW]);
    if (r.chance(0.4)) s += r.pick([...CONS]);
    return s.charAt(0).toUpperCase() + s.slice(1);
  };
  return Array.from({ length: parts }, one).join(" ");
}

const each = (locales: string[], f: (l: string) => string) =>
  Object.fromEntries(locales.map((l) => [l, f(l)]));

const ymd = (d: Date) => d.toISOString().slice(0, 10);

export interface FestivalOptions {
  sizes: Sizes;
  locales: string[];
  mediaIds: string[];
  seed: number;
  /** First day of the edition (UTC date). */
  startsOn: string;
  /**
   * Mixed into every id, so two festivals of one seed have the same content under different ids:
   * what a run on an install that keeps earlier runs' data needs.
   */
  idSalt?: string;
}

/** A v4-shaped id from `id` and `salt`. */
function salted(id: string, salt: string): string {
  const h = createHash("sha256").update(`${salt}:${id}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export function generateFestival(o: FestivalOptions): Festival {
  const plain = rng(o.seed);
  const salt = o.idSalt;
  const r = salt ? { ...plain, uuid: () => salted(plain.uuid(), salt) } : plain;
  const L = o.locales;
  const s = o.sizes;
  const media = o.mediaIds;
  const img = () => (media.length && r.chance(0.8) ? r.pick(media) : undefined);
  const pub = { status: "published" };

  const event: Doc = {
    id: r.uuid(),
    name: { [L[0]!]: "Load Fest" },
    slug: "load-fest",
    perpetual: false,
    locales: { defaultLocale: L[0], enabledLocales: L },
  };
  const first = new Date(`${o.startsOn}T00:00:00Z`);
  const last = new Date(first.getTime() + (s.days - 1) * 86_400_000);
  const edition: Doc = {
    id: r.uuid(),
    eventId: event.id,
    name: each(L, (l) => `Load Fest ${first.getUTCFullYear()}${l === L[0] ? "" : ` (${l})`}`),
    startsOn: ymd(first),
    endsOn: ymd(last),
    timeZone: "Europe/Paris",
    dayStartsAt: "06:00",
  };
  const ev = { eventId: event.id };
  const ed = { editionId: edition.id };

  // Tags in groups, as organizers use them.
  const groups = ["genre", "mood", "faq-category", "partner-tier", "place-type", "access"];
  const tags: Doc[] = Array.from({ length: s.tags }, (_, i) => ({
    id: r.uuid(),
    ...ev,
    kind: groups[i % groups.length],
    name: each(L, (l) => word(r, l) + (i > 20 ? ` ${word(r, l)}` : "")),
    position: i,
  }));
  const tagsOf = (kind: string) => tags.filter((t) => t.kind === kind).map((t) => t.id);
  const genres = tagsOf("genre");
  const someTags = (pool: string[], max: number) =>
    pool.length ? [...new Set(Array.from({ length: r.int(0, max) }, () => r.pick(pool)))] : [];

  const categories: Doc[] = Array.from({ length: s.categories }, (_, i) => ({
    id: r.uuid(),
    ...ev,
    name: each(L, (l) => `${word(r, l)} ${word(r, l)}`),
    color: `#${r.int(0, 0xffffff).toString(16).padStart(6, "0")}`,
    position: i,
  }));

  // Places: a few venues, stages inside them, and points of interest.
  const venues = Math.max(1, Math.round(s.places / 50));
  const stages = Math.min(Math.max(1, Math.round(s.places / 6)), Math.max(1, s.places - venues));
  const lat = 48.85;
  const lon = 2.35;
  const place = (kind: string, parentId?: string): Doc => ({
    id: r.uuid(),
    ...ev,
    kind,
    ...(parentId ? { parentId } : {}),
    name: each(L, (l) => `${word(r, l)} ${kind === "poi" ? word(r, l) : name(r, 1)}`),
    ...(r.chance(0.6) ? { description: each(L, (l) => prose(r, l, r.int(150, 600))) } : {}),
    latitude: lat + (r.next() - 0.5) / 100,
    longitude: lon + (r.next() - 0.5) / 100,
    tagIds: someTags(tagsOf("place-type"), 2),
  });
  const venueDocs = Array.from({ length: venues }, () => place("venue"));
  const others: Doc[] = [];
  for (let i = 0; i < s.places - venues; i++) {
    const kind = i < stages ? "stage" : r.pick(["poi", "poi", "room"]);
    others.push(place(kind, kind === "poi" ? undefined : r.pick(venueDocs).id));
  }
  const stageIds = others.filter((p) => p.kind === "stage").map((p) => p.id);

  const participants: Doc[] = Array.from({ length: s.participants }, () => {
    const group = r.chance(0.7);
    return {
      id: r.uuid(),
      ...ev,
      kind: group ? "group" : "person",
      name: { [L[0]!]: group ? `The ${name(r, 1)} ${name(r, 1)}` : name(r, 2) },
      bio: each(L, (l) => prose(r, l, r.int(500, 2500))),
      ...(img() ? { imageId: img() } : {}),
      links: {
        [L[0]!]: Array.from({ length: r.int(1, 4) }, (_, k) => ({
          kind: ["website", "music", "social", "video"][k]!,
          url: `https://example.org/artist/${r.uuid().slice(0, 8)}`,
        })),
      },
      tagIds: someTags(genres, 3),
    };
  });
  const lineup: Doc[] = participants.map((p, i) => ({
    id: r.uuid(),
    ...ed,
    participantId: p.id,
    position: i,
    rank: i < 10 ? 1 : i < 50 ? 2 : 3,
    ...pub,
  }));

  // Activity types: what the event's activities are. A film has fields, two of them
  // translatable or chosen, and roles; a talk has roles; a show has neither.
  const label = (en: string, fr: string, de: string) =>
    Object.fromEntries(L.map((l) => [l, l === "fr" ? fr : l === "de" ? de : en]));
  const activityTypes: Doc[] = [
    {
      id: r.uuid(),
      ...ev,
      name: label("Film", "Film", "Film"),
      namePlural: label("Films", "Films", "Filme"),
      sessionsName: label("Screenings", "Séances", "Vorführungen"),
      jsonSchema: {
        type: "object",
        properties: {
          country: { type: "string", title: "Country", "x-odeon-translatable": true },
          year: { type: "integer", title: "Year", minimum: 1890, maximum: 2100 },
          genres: {
            type: "array",
            title: "Genres",
            items: { type: "string", enum: ["drama", "comedy", "documentary", "animation"] },
            uniqueItems: true,
          },
        },
        "x-odeon-order": ["year", "country", "genres"],
      },
      roles: [
        { key: "director", label: label("Director", "Réalisation", "Regie") },
        { key: "cast", label: label("Cast", "Interprètes", "Besetzung") },
      ],
      position: 0,
    },
    {
      id: r.uuid(),
      ...ev,
      name: label("Talk", "Conférence", "Vortrag"),
      namePlural: label("Talks", "Conférences", "Vorträge"),
      roles: [
        { key: "speaker", label: label("Speaker", "Intervenant", "Vortragende") },
        { key: "moderator", label: label("Moderator", "Modération", "Moderation") },
      ],
      position: 1,
    },
    {
      id: r.uuid(),
      ...ev,
      name: label("Show", "Spectacle", "Show"),
      namePlural: label("Shows", "Spectacles", "Shows"),
      position: 2,
    },
  ];
  const [filmType, talkType, showType] = activityTypes as [Doc, Doc, Doc];
  const GENRES = ["drama", "comedy", "documentary", "animation"];
  const activities: Doc[] = Array.from({ length: s.activities }, () => {
    const type = r.pick([filmType, filmType, filmType, talkType, talkType, showType]);
    const doc: Doc = {
      id: r.uuid(),
      ...ev,
      activityTypeId: type.id,
      title: each(L, (l) => prose(r, l, r.int(12, 40)).replace(/\.$/, "")),
      description: each(L, (l) => prose(r, l, r.int(300, 1500))),
      ...(img() ? { imageId: img() } : {}),
      durationMinutes: type === filmType ? r.int(8, 140) : r.pick([30, 45, 60, 90]),
      ...(r.chance(0.15) ? { minimumAge: r.pick([12, 16, 18]) } : {}),
      tagIds: someTags(genres, 2),
    };
    const people = (role: string, max: number) =>
      participants.length
        ? [...new Set(Array.from({ length: r.int(0, max) }, () => r.pick(participants).id))].map(
            (participantId) => ({ participantId, role }),
          )
        : [];
    if (type === filmType) {
      doc.data = {
        country: each(L, (l) => word(r, l)),
        year: r.int(1960, 2026),
        genres: [...new Set(Array.from({ length: r.int(1, 2) }, () => r.pick(GENRES)))],
      };
      doc.participants = [...people("director", 1), ...people("cast", 2)];
    } else if (type === talkType) {
      doc.participants = [...people("speaker", 3), ...people("moderator", 1)];
    }
    if (!(doc.participants as unknown[] | undefined)?.length) delete doc.participants;
    return doc;
  });

  // Sessions over the days, 10:00Z to 01:00Z the next day (12:00 to 03:00 local in July). Most
  // name one performer, billed as headliner, some with a support act; about four in ten name an
  // activity, which is on two or three times, sometimes after a short or with a guest; a few
  // are a label of their own.
  const sessions: Doc[] = [];
  let performerAt = 0;
  let activityAt = 0;
  for (let i = 0; i < s.sessions; i++) {
    const day = i % s.days;
    const startMin = 10 * 60 + r.int(0, 15 * 4) * 15;
    const start = new Date(first.getTime() + day * 86_400_000 + startMin * 60_000);
    const untimed = r.chance(0.04);
    const what = r.next();
    const on: Record<string, unknown> = {};
    let minutes = r.pick([30, 45, 60, 75, 90]);
    if (what < 0.05 || (!activities.length && !participants.length)) {
      on.label = each(L, (l) => prose(r, l, r.int(10, 30)).replace(/\.$/, ""));
    } else if ((what < 0.45 && activities.length) || !participants.length) {
      // Each activity in turn, so each is on about sessions × 0.4 / activities times.
      const main = activities[activityAt++ % activities.length]!;
      const short = r.chance(0.1) ? r.pick(activities) : null;
      on.activityIds = short && short.id !== main.id ? [short.id, main.id] : [main.id];
      if (participants.length && r.chance(0.15)) {
        on.participants = [{ participantId: r.pick(participants).id, billing: "support" }];
      }
      minutes = (main.durationMinutes as number) + (short ? 15 : 0);
    } else {
      const headliner = participants[performerAt++ % participants.length]!;
      const support = r.chance(0.3) ? r.pick(participants) : null;
      on.participants = [
        ...(support && support.id !== headliner.id
          ? [{ participantId: support.id, billing: "support" }]
          : []),
        { participantId: headliner.id, billing: "headliner" },
      ];
    }
    sessions.push({
      id: r.uuid(),
      ...ed,
      ...on,
      ...(untimed
        ? { day: ymd(new Date(first.getTime() + day * 86_400_000)) }
        : {
            startsAt: start.toISOString(),
            endsAt: new Date(start.getTime() + minutes * 60_000).toISOString(),
          }),
      ...(stageIds.length ? { placeId: r.pick(stageIds) } : {}),
      ...(categories.length && r.chance(0.5) ? { categoryId: r.pick(categories).id } : {}),
      // A session's own tags are what applies to that occurrence only (a relaxed performance).
      tagIds: r.chance(0.1) ? someTags(tagsOf("access"), 1) : [],
      position: i,
      ...pub,
    });
  }

  // A partner's tier is that year's: a tag of its entry in the edition, drawn here in the
  // partner's turn.
  const tiers = tagsOf("partner-tier");
  const tierOf = new Map<string, string[]>();
  const partners: Doc[] = Array.from({ length: s.partners }, (_, i) => {
    const doc: Doc = {
      id: r.uuid(),
      ...ev,
      name: { [L[0]!]: `${name(r, 1)} ${r.pick(["Group", "Labs", "& Co", "Records", "Drinks"])}` },
      ...(img() ? { logoId: img() } : {}),
      links: { [L[0]!]: [{ kind: "website", url: `https://example.org/partner/${i}` }] },
    };
    tierOf.set(doc.id, someTags(tiers, 1));
    return doc;
  });

  const faqCats = tagsOf("faq-category");
  const faqs: Doc[] = Array.from({ length: s.faqs }, (_, i) => ({
    id: r.uuid(),
    ...ev,
    question: each(L, (l) => prose(r, l, r.int(30, 90)).replace(/\.$/, "?")),
    answer: each(L, (l) => prose(r, l, r.int(200, 800))),
    tagIds: someTags(faqCats, 1),
    position: i,
    ...pub,
  }));

  const now = Date.now();
  const articles: Doc[] = Array.from({ length: s.articles }, (_, i) => ({
    id: r.uuid(),
    ...ev,
    ...(r.chance(0.85) ? ed : {}),
    slug: each(L, (l) => `news-${i + 1}${l === L[0] ? "" : `-${l.toLowerCase()}`}`),
    title: each(L, (l) => prose(r, l, r.int(30, 80)).replace(/\.$/, "")),
    body: each(L, (l) => prose(r, l, r.int(1000, 4000))),
    ...(img() ? { coverId: img() } : {}),
    ...(i < 3 ? { pinned: true } : {}),
    tagIds: someTags(tagsOf("mood"), 2),
    ...pub,
    publishedAt: new Date(now - (s.articles - i) * 3_600_000).toISOString(),
  }));

  const pages: Doc[] = Array.from({ length: s.pages }, (_, i) => ({
    id: r.uuid(),
    ...ev,
    slug: each(L, (l) => `page-${i + 1}${l === L[0] ? "" : `-${l.toLowerCase()}`}`),
    title: each(L, (l) => prose(r, l, r.int(10, 30)).replace(/\.$/, "")),
    position: i,
    ...pub,
  }));

  const mediaText: Doc[] = media.map((id) => ({
    id,
    alt: each(L, (l) => prose(r, l, r.int(30, 120))),
    credit: { [L[0]!]: name(r, 2) },
  }));

  // Made last, so every other id is what it was before the entries drew theirs.
  const placeEntries: Doc[] = [...venueDocs, ...others].map((p, i) => ({
    id: r.uuid(),
    ...ed,
    placeId: p.id,
    position: i,
    ...pub,
  }));
  const activityEntries: Doc[] = activities.map((a, i) => ({
    id: r.uuid(),
    ...ed,
    activityId: a.id,
    position: i,
    ...pub,
  }));
  const partnerEntries: Doc[] = partners.map((p, i) => ({
    id: r.uuid(),
    ...ed,
    partnerId: p.id,
    position: i,
    tagIds: tierOf.get(p.id) ?? [],
    ...pub,
  }));

  return {
    event,
    edition,
    tags,
    categories,
    places: [venueDocs, others],
    placeEntries,
    participants,
    lineup,
    activityTypes,
    activities,
    activityEntries,
    sessions,
    partners,
    partnerEntries,
    faqs,
    articles,
    pages,
    mediaText,
  };
}

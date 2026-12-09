/**
 * What a new import proposes before the organizer adjusts it: the columns of the file with sample
 * values, and a mapping guessed from column names (in English, French, German and Spanish) and
 * from the values themselves. ICS files get a fixed mapping onto sessions, with `UID` as the key
 * and `SUMMARY` as the session's label.
 */
import { parseTime } from "./time.ts";
import { slugify } from "./convert.ts";
import {
  targetFields,
  type FieldSource,
  type ImportMapping,
  type ImportTarget,
} from "./mapping.ts";
import { cellText, type Table } from "./table.ts";

export interface ColumnInfo {
  name: string;
  /** Up to five distinct non-empty values, each cut to 100 characters. */
  samples: string[];
  /** Rows with a value in this column. */
  filled: number;
}

export function columnInfo(table: Table): ColumnInfo[] {
  return table.columns.map((name) => {
    const samples: string[] = [];
    let filled = 0;
    for (const r of table.rows) {
      const v = cellText(r.cells[name]);
      if (!v) continue;
      filled++;
      const cut = v.length > 100 ? `${v.slice(0, 99)}…` : v;
      if (samples.length < 5 && !samples.includes(cut)) samples.push(cut);
    }
    return { name, samples, filled };
  });
}

/** Lowercase, no accents, words separated by single spaces. */
const normal = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const KEY = ["id", "uid", "ref", "reference", "external id", "externalid", "key", "code"];

/** Column names that suggest a field, by field. Order matters: a column is used once. */
const SYNONYMS: Record<string, string[]> = {
  title: ["title", "titre", "titel", "titulo", "summary", "talk", "show", "spectacle", "film"],
  label: ["label", "libelle", "session", "summary"],
  name: [
    "name",
    "nom",
    "nombre",
    "artist",
    "artiste",
    "kunstler",
    "artist name",
    "speaker",
    "performer",
    "band",
    "groupe",
    "participant",
    "partner",
    "partenaire",
    "sponsor",
    "stage",
    "scene",
    "place",
    "lieu",
    "venue",
    "category",
    "tag",
    "label",
  ],
  question: ["question", "frage", "pregunta", "q"],
  answer: ["answer", "reponse", "antwort", "respuesta", "a"],
  slug: ["slug"],
  sortName: ["sort name", "sort as", "sortname", "tri"],
  bio: ["bio", "biography", "biographie", "about", "presentation", "description", "text", "texte"],
  description: ["description", "desc", "details", "about", "beschreibung", "descripcion", "texte"],
  body: ["body", "content", "contenu", "text", "texte", "article"],
  date: ["date", "day", "jour", "datum", "fecha", "dia"],
  startsAt: [
    "start",
    "starts at",
    "start time",
    "begin",
    "debut",
    "heure debut",
    "heure",
    "time",
    "beginn",
    "inicio",
    "dtstart",
  ],
  endsAt: ["end", "ends at", "end time", "fin", "heure fin", "ende", "dtend"],
  doorsAt: ["doors", "doors open", "portes", "ouverture des portes", "einlass", "puertas"],
  priceMin: ["price", "prix", "preis", "precio", "prezzo", "prijs", "from price", "price from"],
  priceMax: ["max price", "price max", "prix max", "highest price"],
  currency: ["currency", "devise", "wahrung", "moneda", "valuta"],
  availability: ["availability", "disponibilite", "verfugbarkeit", "disponibilidad"],
  onSaleAt: ["on sale", "on sale from", "sale date", "mise en vente", "vorverkauf"],
  minimumAge: ["age", "minimum age", "min age", "age minimum", "mindestalter", "edad minima"],
  placeId: [
    "stage",
    "scene",
    "place",
    "venue",
    "location",
    "room",
    "salle",
    "lieu",
    "buhne",
    "sala",
  ],
  categoryId: [
    "category",
    "categorie",
    "kategorie",
    "categoria",
    "track",
    "theme",
    "parcours",
    "thema",
  ],
  activityIds: ["activity", "activities", "activite", "activites", "films", "shows", "works"],
  durationMinutes: ["duration", "length", "runtime", "duree", "dauer", "duracion", "minutes"],
  participants: [
    "artists",
    "artist",
    "artistes",
    "participants",
    "speakers",
    "speaker",
    "performers",
    "lineup",
    "intervenants",
    "bands",
  ],
  parentId: ["parent", "inside", "in", "dans"],
  kind: ["kind", "type", "group", "groupe"],
  latitude: ["latitude", "lat"],
  longitude: ["longitude", "lng", "lon", "long"],
  color: ["color", "colour", "couleur", "farbe"],
  rank: ["rank", "billing", "headliner", "rang"],
  pinned: ["pinned", "epingle"],
};

const TAG_WORDS = [
  "tags",
  "tag",
  "genre",
  "genres",
  "category",
  "categories",
  "categorie",
  "style",
  "styles",
];

const LINK_WORDS: Record<string, FieldSource["linkKind"]> = {
  website: "website",
  "web site": "website",
  site: "website",
  "site web": "website",
  web: "website",
  url: "website",
  link: "website",
  lien: "website",
  tickets: "tickets",
  ticket: "tickets",
  billetterie: "tickets",
  instagram: "social",
  facebook: "social",
  twitter: "social",
  tiktok: "social",
  x: "social",
  spotify: "music",
  soundcloud: "music",
  bandcamp: "music",
  deezer: "music",
  youtube: "video",
  video: "video",
  vimeo: "video",
};

/** `Title (fr)`, `title_fr`, `Nom FR`: the base name and the locale, when it is one of the event's. */
function splitLocale(name: string, locales: readonly string[]): { base: string; locale?: string } {
  const m = /^(.*?)[\s_\-([]+([A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{2,4})?)[)\]]?\s*$/.exec(name.trim());
  if (m) {
    const tag = m[2]!.replace("_", "-").toLowerCase();
    const hit = locales.find((l) => l.toLowerCase() === tag);
    if (hit) return { base: m[1]!, locale: hit };
  }
  return { base: name };
}

/**
 * The mapping proposed for `target`: the key column, the fields whose column names match, enum
 * fields an item needs set to a constant, and dates read in the order the samples suggest.
 */
export function suggestMapping(
  target: ImportTarget,
  table: Table,
  event: { defaultLocale: string; enabledLocales: readonly string[] },
): ImportMapping {
  const base = {
    version: 1 as const,
    status: "draft" as const,
    festivalDay: false,
  };
  if (table.kind === "ics" && target === "sessions") return icsMapping();
  const fields: Record<string, FieldSource | FieldSource[]> = {};
  const used = new Set<string>();
  const cols = table.columns.map((name) => ({ name, ...splitLocale(name, event.enabledLocales) }));
  const samples = (col: string) =>
    table.rows
      .slice(0, 50)
      .map((r) => cellText(r.cells[col]))
      .filter(Boolean);
  const allowed = new Map(targetFields(target).map((f) => [f.name, f]));
  const add = (field: string, s: FieldSource) => {
    const cur = fields[field];
    fields[field] = cur === undefined ? s : [...(Array.isArray(cur) ? cur : [cur]), s];
  };

  const keyCol = cols.find((c) => KEY.includes(normal(c.name)));
  if (keyCol) used.add(keyCol.name);

  // Session times: a column of times goes with a date column, one of date-times stands alone.
  const SESSION_TIMES: Record<string, string> = {
    startsAt: "startTime",
    endsAt: "endTime",
    doorsAt: "doorsTime",
  };
  const isTimes = (col: string) => {
    const v = samples(col);
    return v.length > 0 && v.every((x) => parseTime(x) !== null);
  };

  for (const [field, words] of Object.entries(SYNONYMS)) {
    let name = field;
    if (target === "sessions" && field in SESSION_TIMES) {
      // decided below, per column
    } else if (!allowed.has(field)) continue;
    for (const c of cols) {
      if (used.has(c.name) || !words.includes(normal(c.base))) continue;
      const f = allowed.get(field);
      if (target === "sessions" && field in SESSION_TIMES) {
        name = isTimes(c.name) ? SESSION_TIMES[field]! : field;
        if (!allowed.has(name)) continue;
      }
      const translatable = f?.field.type === "text" && f.field.translatable;
      if (c.locale && !translatable) continue;
      if (fields[name] !== undefined && !translatable) continue;
      // One column per locale of a translatable field.
      const locales = [fields[name] ?? []].flat().map((x) => x.locale ?? event.defaultLocale);
      if (locales.includes(c.locale ?? event.defaultLocale)) continue;
      used.add(c.name);
      const s: FieldSource = { column: c.name, ...(c.locale ? { locale: c.locale } : {}) };
      const rel = allowed.get(name)?.field;
      if (rel?.type === "relation") {
        if (rel.many) s.separator = ",";
        // A session names activities by the keys their import recorded.
        if (rel.target === "activity") s.match = "key";
        else s.create = true;
        if (name === "placeId") s.kind = "stage";
        if (name === "participants") s.kind = "person";
      }
      add(name, s);
    }
  }

  if (allowed.has("tagIds")) {
    for (const c of cols) {
      if (used.has(c.name) || !TAG_WORDS.includes(normal(c.base))) continue;
      used.add(c.name);
      const kind = normal(c.base).startsWith("tag") ? "tag" : slugify(c.base).replace(/s$/, "");
      add("tagIds", { column: c.name, kind, separator: ",", create: true });
    }
  }
  if (allowed.has("links")) {
    for (const c of cols) {
      const kind = LINK_WORDS[normal(c.base)];
      if (used.has(c.name) || !kind) continue;
      used.add(c.name);
      add("links", { column: c.name, linkKind: kind, ...(c.locale ? { locale: c.locale } : {}) });
    }
  }

  // An article's slug from its title, in the default locale.
  if (target === "articles" && fields.slug === undefined) {
    const title = [fields.title ?? []]
      .flat()
      .find((s) => !s.locale || s.locale === event.defaultLocale);
    if (title?.column) fields.slug = { column: title.column, slugify: true };
  }
  // Enum and slug fields an item needs, set to a constant.
  const DEFAULTS: Partial<Record<ImportTarget, Record<string, string>>> = {
    participants: { kind: "person" },
    places: { kind: "stage" },
    tags: { kind: "category" },
  };
  for (const [field, value] of Object.entries(DEFAULTS[target] ?? {})) {
    if (fields[field] === undefined) fields[field] = { constant: value };
  }

  return {
    ...base,
    target,
    ...(keyCol ? { key: { column: keyCol.name } } : {}),
    dateFormat: dateOrder(table, fields),
    fields,
  };
}

/** `dmy` or `mdy` when a date sample can only be read that way; `dmy` for `dd/mm` ambiguity. */
function dateOrder(table: Table, fields: Record<string, FieldSource | FieldSource[]>) {
  const columns = ["date", "startsAt", "endsAt", "doorsAt", "day", "onSaleAt"]
    .flatMap((f) => [fields[f] ?? []].flat())
    .map((s) => s.column)
    .filter((c): c is string => !!c);
  let order: ImportMapping["dateFormat"] = "ymd";
  for (const col of columns) {
    for (const r of table.rows.slice(0, 200)) {
      const v = cellText(r.cells[col]);
      const m = /^(\d{1,2})[/.-](\d{1,2})[/.-]\d{2,4}/.exec(v);
      if (!m) continue;
      if (+m[1]! > 12) return "dmy";
      if (+m[2]! > 12) return "mdy";
      order = "dmy";
    }
  }
  return order;
}

/**
 * ICS onto sessions: UID is the key and SUMMARY the label; LOCATION a place and CATEGORIES tags,
 * created if missing. A session has no description: DESCRIPTION is not read.
 */
export function icsMapping(): ImportMapping {
  return {
    version: 1,
    target: "sessions",
    key: { column: "UID" },
    status: "draft",
    dateFormat: "ymd",
    festivalDay: false,
    fields: {
      label: { column: "SUMMARY" },
      startsAt: { column: "DTSTART" },
      endsAt: { column: "DTEND" },
      placeId: { column: "LOCATION", create: true, kind: "venue" },
      tagIds: { column: "CATEGORIES", kind: "category", create: true },
      links: { column: "URL", linkKind: "website" },
    },
  };
}

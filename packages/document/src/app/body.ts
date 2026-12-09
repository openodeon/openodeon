/**
 * The app document and its version bodies: reading a stored one, what a publish freezes,
 * the ids it names and the diff between two bodies. Pure.
 */
import {
  App,
  APP_VERSION_BODY_SCHEMA_VERSION,
  appContrastIssues,
  blockRegistry,
  canonicalJson,
  type ThemeContrastIssue,
  type AppVersionBody,
  type BlockRegistry,
  type OverridesByLocale,
} from "@openodeon/schema";
import { ZodError } from "zod";
import { ServiceError } from "../errors.ts";
import {
  diffBlocks,
  stringChanges,
  titleOf,
  type BlockChanges,
  type StringChange,
} from "../site/diff.ts";
import { blockRefs, refsOf, type Ref } from "../site/paths.ts";
import { appLeaves } from "./paths.ts";

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * A stored app document, checked against `App`. A block that does not decode is
 * `422 invalid_blocks` with its screen and id.
 */
export function parseApp(raw: unknown): App {
  if (!isObject(raw)) throw new Error("App: document is not an object");
  try {
    return App.schema.parse(raw);
  } catch (err) {
    if (!(err instanceof ZodError)) throw err;
    const screens = Array.isArray(raw.screens) ? (raw.screens as Json[]) : [];
    const badScreens: string[] = [];
    const badBlocks: string[] = [];
    for (const issue of err.issues) {
      const [first, i, third, j] = issue.path;
      if (first === "screens" && typeof i === "number") {
        badScreens.push(String(screens[i]?.id ?? i));
        if (third === "blocks" && typeof j === "number") {
          const blocks = screens[i]?.blocks as { id?: unknown }[] | undefined;
          badBlocks.push(String(blocks?.[j]?.id ?? ""));
        }
      }
    }
    if (!badScreens.length) throw err;
    throw new ServiceError("invalid_blocks", 422, {
      screens: [...new Set(badScreens)].slice(0, 20),
      blocks: [...new Set(badBlocks.filter(Boolean))].slice(0, 20),
    });
  }
}

/** The body a publish freezes: the document and the `app` catalog's overrides. */
export function buildAppVersionBody(doc: App, strings: OverridesByLocale): AppVersionBody {
  return { schemaVersion: APP_VERSION_BODY_SCHEMA_VERSION, app: doc, strings };
}

/** A stored body, checked. Throws when it does not decode. */
export function parseAppVersionBody(raw: unknown): AppVersionBody {
  if (!isObject(raw)) throw new Error("AppVersionBody: not an object");
  if (raw.schemaVersion !== APP_VERSION_BODY_SCHEMA_VERSION) {
    throw new Error(`AppVersionBody: invalid schemaVersion ${String(raw.schemaVersion)}`);
  }
  return buildAppVersionBody(parseApp(raw.app), (raw.strings ?? {}) as OverridesByLocale);
}

const pointer = (...parts: (string | number)[]) =>
  parts.map((p) => `/${String(p).replace(/~/g, "~0").replace(/\//g, "~1")}`).join("");

/** The ids an app document names: its media fields and what its screens' blocks name. */
export function appRefs(app: App, registry: BlockRegistry = blockRegistry): Ref[] {
  const { screens: _screens, ...rest } = app;
  return [
    ...refsOf(App.schema, rest),
    ...app.screens.flatMap((s, i) =>
      blockRefs(s.blocks, registry, pointer("screens", i, "blocks")),
    ),
  ];
}

export interface AppDiffScreen {
  id: string;
  /** The screen's title in the default locale, else in the first locale it has. */
  title: string | null;
}

export interface AppDiff {
  screens: {
    added: AppDiffScreen[];
    removed: AppDiffScreen[];
    changed: (AppDiffScreen & { fields: string[]; blocks: BlockChanges })[];
  };
  /** The parts of the document besides its screens that changed: `tabs`, `theme`, ... */
  app: string[];
  strings: StringChange[];
  /** Why a publish would fail. Always empty: a stored document is always valid. */
  blockers: string[];
  warnings: {
    contrast: ThemeContrastIssue[];
    /** Per enabled locale besides the default: texts the default locale has and this one lacks. */
    translations: { locale: string; missing: number }[];
  };
}

export interface AppDiffContext {
  defaultLocale: string;
  enabledLocales: readonly string[];
  registry?: BlockRegistry;
}

const same = (a: unknown, b: unknown) => canonicalJson(a ?? null) === canonicalJson(b ?? null);

/** The diff from `from` (null: nothing was published) to `to`. */
export function appDiff(
  from: AppVersionBody | null,
  to: AppVersionBody,
  ctx: AppDiffContext,
): AppDiff {
  const registry = ctx.registry ?? blockRegistry;
  const ref = (s: App["screens"][number]): AppDiffScreen => ({
    id: s.id,
    title: titleOf(s.title, ctx.defaultLocale),
  });
  const before = new Map((from?.app.screens ?? []).map((s) => [s.id, s]));
  const after = new Set(to.app.screens.map((s) => s.id));
  const screens: AppDiff["screens"] = { added: [], removed: [], changed: [] };
  for (const s of from?.app.screens ?? []) if (!after.has(s.id)) screens.removed.push(ref(s));
  for (const s of to.app.screens) {
    const old = before.get(s.id);
    if (!old) {
      screens.added.push(ref(s));
      continue;
    }
    const fields = same(old.title, s.title) ? [] : ["title"];
    const blocks = diffBlocks(old.blocks, s.blocks);
    if (fields.length || Object.values(blocks).some((l) => l.length)) {
      screens.changed.push({ ...ref(s), fields, blocks });
    }
  }
  const keys = new Set([...Object.keys(from?.app ?? {}), ...Object.keys(to.app)]);
  for (const k of ["schemaVersion", "screens"]) keys.delete(k);
  const prev = (from?.app ?? {}) as Json;
  const next = to.app as unknown as Json;
  const leaves = appLeaves(to.app, registry);
  const missing = (locale: string) =>
    Object.values(leaves).filter(
      (l) => l?.[ctx.defaultLocale] !== undefined && l[locale] === undefined,
    ).length;
  return {
    screens,
    app: [...keys].filter((k) => !same(prev[k], next[k])).toSorted(),
    strings: stringChanges("app", from?.strings, to.strings),
    blockers: [],
    warnings: {
      contrast: appContrastIssues(to.app.theme),
      translations: ctx.enabledLocales
        .filter((l) => l !== ctx.defaultLocale)
        .map((locale) => ({ locale, missing: missing(locale) })),
    },
  };
}

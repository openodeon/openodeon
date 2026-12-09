/**
 * The translatable leaves of the app document and of the app controls. Pure.
 *
 * A leaf is named by a path of object keys and item ids, as on the site: `name`,
 * `screens:<screen id>:title`, `screens:<screen id>:blocks:<block id>:heading`, `tabs:<id>:label`,
 * `more:<id>:label`, and for the controls `maintenance:message`. The path is the `field` of the
 * leaf's `translation_state` rows; with `app:<app id>:` or `app_controls:<app id>:` in front it is
 * the translation unit id.
 */
import {
  App,
  AppControls,
  blockRegistry,
  canonicalJson,
  translatablePaths,
  type BlockRegistry,
  type StoredBlock,
} from "@openodeon/schema";
import {
  blockLeaves,
  itemId,
  leafInfosAt,
  leavesAt,
  setLeafAt,
  sourceOnly,
  type LeafInfo,
  type Leaves,
} from "../site/paths.ts";

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const same = (a: unknown, b: unknown) => canonicalJson(a ?? null) === canonicalJson(b ?? null);

/** The document's own translatable values besides its screens' blocks. */
const NAVIGATION = ["tabs.*.label", "more.*.label"] as const;
const SCREEN_TITLE = "screens.*.title";

const screensOf = (app: Json): Json[] =>
  Array.isArray(app.screens) ? (app.screens as unknown[]).filter(isObject) : [];
const blocksOf = (screen: Json): StoredBlock[] =>
  Array.isArray(screen.blocks) ? (screen.blocks as StoredBlock[]) : [];

/**
 * The translatable leaves of an app document, by path, in the order the translation view lists
 * them: the name, each screen's title then its blocks, the tab bar, the More tab.
 */
export function appLeaves(app: Json, registry: BlockRegistry = blockRegistry): Leaves {
  const out: Leaves = { ...leavesAt(app, ["name"]) };
  for (const s of screensOf(app)) {
    if (typeof s.id !== "string") continue;
    Object.assign(out, leavesAt({ screens: [s] }, [SCREEN_TITLE]));
    for (const [path, value] of Object.entries(blockLeaves(blocksOf(s), registry))) {
      out[`screens:${s.id}:${path}`] = value;
    }
  }
  return { ...out, ...leavesAt(app, NAVIGATION) };
}

/** The leaves of an app document with their unit context, in `appLeaves`' order. */
export function appLeafInfos(app: Json, registry: BlockRegistry = blockRegistry): LeafInfo[] {
  const out = leafInfosAt(app, App.schema, ["name"], []);
  for (const s of screensOf(app)) {
    if (typeof s.id !== "string") continue;
    out.push(...leafInfosAt({ screens: [s] }, App.schema, [SCREEN_TITLE], []));
    for (const b of blocksOf(s)) {
      const def = registry.get(b.type);
      if (def) {
        out.push(
          ...leafInfosAt(b.props, def.props, def.translatable, ["screens", s.id, "blocks", b.id]),
        );
      }
    }
  }
  out.push(...leafInfosAt(app, App.schema, NAVIGATION, []));
  return out;
}

/** Writes one locale of an app document's leaf, in place. False when it has no such leaf. */
export function setAppLeaf(
  app: Json,
  path: string,
  locale: string,
  text: string | undefined,
  registry: BlockRegistry = blockRegistry,
): boolean {
  if (setLeafAt(app, ["name", SCREEN_TITLE, ...NAVIGATION], [], itemId, path, locale, text)) {
    return true;
  }
  for (const s of screensOf(app)) {
    if (typeof s.id !== "string") continue;
    for (const b of blocksOf(s)) {
      const paths = registry.get(b.type)?.translatable ?? [];
      const prefix = ["screens", s.id, "blocks", b.id];
      if (setLeafAt(b.props, paths, prefix, itemId, path, locale, text)) return true;
    }
  }
  return false;
}

/**
 * Whether two app documents differ only in translatable leaves of locales other than `source`:
 * what a caller with `translations:write` alone may change.
 */
export function appOnlyTranslations(
  prev: Json,
  next: Json,
  source: string,
  registry: BlockRegistry = blockRegistry,
): boolean {
  const strip = (app: Json) => {
    const copy = sourceOnly(app, ["name", SCREEN_TITLE, ...NAVIGATION], source);
    copy.screens = screensOf(copy).map((s) => ({
      ...s,
      blocks: blocksOf(s).map((b) => ({
        ...b,
        props: sourceOnly(b.props, registry.get(b.type)?.translatable ?? [], source),
      })),
    }));
    return copy;
  };
  return same(strip(prev), strip(next));
}

/** Where the controls' translatable values are: the maintenance message. */
const CONTROLS_TRANSLATABLE = translatablePaths(AppControls);

/** The longest maintenance message, in characters (`AppMaintenance.message`). */
const MAINTENANCE_MESSAGE_MAX = 2000;

/** The translatable leaves of the app controls: `maintenance:message`. */
export function controlsLeaves(controls: Json): Leaves {
  return leavesAt(controls, CONTROLS_TRANSLATABLE);
}

export function controlsLeafInfos(controls: Json): LeafInfo[] {
  return leafInfosAt(controls, AppControls, CONTROLS_TRANSLATABLE, []).map((l) => ({
    ...l,
    maxLength: l.maxLength ?? MAINTENANCE_MESSAGE_MAX,
  }));
}

export function setControlsLeaf(
  controls: Json,
  path: string,
  locale: string,
  text: string | undefined,
): boolean {
  return setLeafAt(controls, CONTROLS_TRANSLATABLE, [], itemId, path, locale, text);
}

/** Whether two controls differ only in the maintenance message's locales other than `source`. */
export function controlsOnlyTranslations(prev: Json, next: Json, source: string): boolean {
  return same(
    sourceOnly(prev, CONTROLS_TRANSLATABLE, source),
    sourceOnly(next, CONTROLS_TRANSLATABLE, source),
  );
}

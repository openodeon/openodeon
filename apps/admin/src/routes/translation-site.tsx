/**
 * The translation view over the website's and the app's units: a page's blocks, the site document,
 * forms, the app document and the app controls hold translatable values below the top level, each a
 * unit named by its path
 * (`blocks:<block id>:items:<item id>:caption`, `screens:<screen id>:title`). This names such a
 * unit for a person, "Hero › Images, item 2 › Caption", from the documents it lives in, groups the
 * app's units by screen, and links each to the screen that edits it: the page or screen editor at
 * that block and language, the menu, a form, the app's navigation, its operations.
 */
import { msg, type MessageDescriptor } from "@openodeon/i18n";
import { blockRegistry, Form, Site, type StoredBlock } from "@openodeon/schema";
import type { TranslationUnit } from "@openodeon/sdk";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ExternalLink } from "lucide-react";
import { useMemo } from "react";
import { useOrg } from "../auth/session.tsx";
import { pickText, useEventCtx } from "../content/context.tsx";
import {
  appDocQuery,
  formsDocsQuery,
  siteDocQuery,
  sitePagesDocsQuery,
} from "../translations/queries.ts";
import { describeEntity, type FieldDesc } from "../forms/describe.ts";
import { useLabel } from "../forms/widget.ts";
import { useT, type T } from "../i18n/i18n.tsx";

const TS = {
  item: msg("admin.translations.site.item", "{list}, item {n}"),
  itemOnly: msg("admin.translations.site.item_only", "Item {n}"),
  field: msg("admin.translations.site.field", "Field “{label}”"),
  option: msg("admin.translations.site.option", "Choice “{label}”"),
  missingBlock: msg("admin.translations.site.missing_block", "A block removed since"),
  open: msg("admin.translations.site.open", "Open in the editor"),
  openLabel: msg("admin.translations.site.open_label", "Open {what} in the editor"),
  website: msg("admin.translations.site.website", "Website"),
  app: msg("admin.translations.app.app", "App"),
  appControls: msg("admin.translations.app.controls", "App operations"),
  appName: msg("admin.translations.app.name", "App name"),
  screen: msg("admin.translations.app.screen", "Screen “{name}”"),
  navigation: msg("admin.translations.app.navigation", "Navigation"),
  tab: msg("admin.translations.app.tab", "Tab “{name}”"),
  moreEntry: msg("admin.translations.app.more_entry", "More tab, “{name}”"),
  maintenance: msg("admin.translations.app.maintenance", "Maintenance message"),
  missingScreen: msg("admin.translations.app.missing_screen", "A screen removed since"),
};

/** The entity types whose units are named by a path. */
export const SITE_UNIT_TYPES = new Set(["page", "site", "form", "app", "app_controls"]);

/** Names of the app's entity types, which the audit log's list leaves out. */
export const APP_UNIT_TYPE_NAMES: Record<string, MessageDescriptor> = {
  app: TS.app,
  app_controls: TS.appControls,
};

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export interface SiteDocs {
  pages: Map<string, Json>;
  forms: Map<string, Json>;
  site: Json | null;
  /** The app document, when the list shows its units. */
  app?: Json | null;
}

/**
 * Every page, form, the site document and the app document of the event, read when the list shows
 * their units.
 */
export function useSiteDocs(units: readonly TranslationUnit[]): SiteDocs {
  const { org } = useOrg();
  const ctx = useEventCtx();
  const types = new Set(units.map((u) => u.entityType));
  const pages = useQuery({
    ...sitePagesDocsQuery(org.id, ctx.event.id),
    enabled: types.has("page"),
  });
  const forms = useQuery({
    ...formsDocsQuery(org.id, ctx.event.id),
    enabled: types.has("form"),
  });
  const site = useQuery({ ...siteDocQuery(org.id, ctx.event.id), enabled: types.has("site") });
  const app = useQuery({ ...appDocQuery(org.id, ctx.event.id), enabled: types.has("app") });
  return useMemo(
    () => ({
      pages: new Map((pages.data ?? []).map((p) => [String(p.id), p])),
      forms: new Map((forms.data ?? []).map((f) => [String(f.id), f])),
      site: site.data ?? null,
      app: app.data ?? null,
    }),
    [pages.data, forms.data, site.data, app.data],
  );
}

function findBlock(blocks: unknown, id: string): StoredBlock | null {
  if (!Array.isArray(blocks)) return null;
  for (const b of blocks as StoredBlock[]) {
    if (b.id === id) return b;
    const inner = findBlock(b.children, id);
    if (inner) return inner;
  }
  return null;
}

const byId = (list: unknown, id: string): Json | undefined =>
  Array.isArray(list)
    ? (list as unknown[]).find((x): x is Json => isObject(x) && x.id === id)
    : undefined;

const SITE_FIELDS = describeEntity(Site.schema);
const FORM_FIELDS = describeEntity(Form.schema);
const blockFields = new Map<string, FieldDesc[]>();
function fieldsOfBlock(type: string): FieldDesc[] {
  let f = blockFields.get(type);
  if (!f) {
    const def = blockRegistry.get(type);
    f = def ? describeEntity(def.props) : [];
    blockFields.set(type, f);
  }
  return f;
}

/**
 * The steps of a path under a value described by `fields`, for a person: a list's item by its
 * position, a nested object by its field's label. The last part (the leaf) is left to the caller,
 * who has its label from the unit.
 */
function walkPath(
  t: T,
  label: (l: FieldDesc["label"]) => string,
  fields: FieldDesc[] | undefined,
  value: unknown,
  parts: string[],
): string[] {
  const out: string[] = [];
  let descs = fields;
  let cur = value;
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i]!;
    const desc = descs?.find((d) => d.name === key);
    const next = isObject(cur) ? cur[key] : undefined;
    if (Array.isArray(next) && i + 1 < parts.length - 1) {
      // A list, then the id of one of its items.
      const itemId = parts[i + 1]!;
      const index = next.findIndex((x) => isObject(x) && x.id === itemId);
      const n = index >= 0 ? index + 1 : "?";
      out.push(desc ? t(TS.item, { list: label(desc.label), n }) : t(TS.itemOnly, { n }));
      cur = index >= 0 ? next[index] : undefined;
      descs = desc?.item?.fields ?? desc?.fields;
      i++;
    } else {
      if (desc && i < parts.length - 1) out.push(label(desc.label));
      cur = next;
      descs = desc?.fields ?? desc?.item?.fields;
    }
  }
  return out;
}

export interface SiteUnitInfo {
  /** Steps between the entity and the leaf: the block, the list item, the form field. */
  steps: string[];
  /** Where the value is edited. */
  to: string;
  search?: Record<string, string>;
}

/** Names a unit of the app document or the app controls, and where it is edited. */
function appUnitInfo(
  t: T,
  label: (l: FieldDesc["label"]) => string,
  unit: TranslationUnit,
  docs: SiteDocs,
  editionBase: string,
  locales: readonly string[],
): SiteUnitInfo {
  const app = `${editionBase}/app`;
  if (unit.entityType === "app_controls") return { steps: [], to: `${app}/operations` };
  const parts = unit.field.split(":");
  const [head, id] = parts;
  if (head === "screens" && id) {
    const screen = byId(docs.app?.screens, id);
    const blockId = parts[2] === "blocks" ? parts[3] : undefined;
    if (!blockId)
      return { steps: [], to: `${app}/screens`, search: { screen: id, locale: unit.locale } };
    const block = findBlock(screen?.blocks, blockId);
    const def = block ? blockRegistry.get(block.type) : undefined;
    const name = def ? t(def.label) : docs.app ? t(TS.missingBlock) : blockId;
    return {
      steps: [
        name,
        ...(block
          ? walkPath(t, label, fieldsOfBlock(block.type), block.props, parts.slice(4))
          : []),
      ],
      to: `${app}/screens`,
      search: { screen: id, block: blockId, locale: unit.locale },
    };
  }
  if ((head === "tabs" || head === "more") && id) {
    const entry = byId(docs.app?.[head], id);
    const screen = entry ? byId(docs.app?.screens, String(entry.screenId)) : undefined;
    const name = pickText(entry?.label, locales) ?? pickText(screen?.title, locales) ?? id;
    return {
      steps: [t(head === "tabs" ? TS.tab : TS.moreEntry, { name })],
      to: `${app}/navigation`,
    };
  }
  // The app's name is edited with its look.
  return { steps: [], to: `${app}/theme` };
}

/**
 * The group of an app unit inside its entity: the app's name, a screen (its title and blocks), the
 * navigation. Null for every other unit.
 */
export function appUnitGroup(
  t: T,
  unit: TranslationUnit,
  docs: SiteDocs,
  locales: readonly string[],
): { key: string; label: string } | null {
  if (unit.entityType !== "app") return null;
  const [head, id] = unit.field.split(":");
  if (head === "screens" && id) {
    const screen = byId(docs.app?.screens, id);
    const name = pickText(screen?.title, locales);
    return {
      key: `screen:${id}`,
      label: name ? t(TS.screen, { name }) : docs.app ? t(TS.missingScreen) : id,
    };
  }
  if (head === "tabs" || head === "more") return { key: "navigation", label: t(TS.navigation) };
  return { key: head ?? "", label: t(TS.appName) };
}

/** Names a page, site or form unit, and where it is edited. */
export function siteUnitInfo(
  t: T,
  label: (l: FieldDesc["label"]) => string,
  unit: TranslationUnit,
  docs: SiteDocs,
  editionBase: string,
  locales: readonly string[],
): SiteUnitInfo {
  if (unit.entityType === "app" || unit.entityType === "app_controls") {
    return appUnitInfo(t, label, unit, docs, editionBase, locales);
  }
  const parts = unit.field.split(":");
  const site = `${editionBase}/site`;
  if (unit.entityType === "page") {
    const page = docs.pages.get(unit.entityId);
    const to = `${site}/pages/${unit.entityId}`;
    if (parts[0] === "blocks" && parts[1]) {
      const blockId = parts[1];
      const block = findBlock(page?.blocks, blockId);
      const def = block ? blockRegistry.get(block.type) : undefined;
      const name = def ? t(def.label) : page ? t(TS.missingBlock) : blockId;
      const steps = [
        name,
        ...(block
          ? walkPath(t, label, fieldsOfBlock(block.type), block.props, parts.slice(2))
          : []),
      ];
      return { steps, to, search: { block: blockId, locale: unit.locale } };
    }
    return {
      steps: walkPath(t, label, undefined, page, parts),
      to,
      search: { locale: unit.locale },
    };
  }
  if (unit.entityType === "form") {
    const form = docs.forms.get(unit.entityId);
    const to = `${editionBase}/forms/${unit.entityId}`;
    if (parts[0] === "fields" && parts[1]) {
      const fields = Array.isArray(form?.fields) ? (form.fields as Json[]) : [];
      const field = fields.find((f) => f.key === parts[1]);
      const steps = [t(TS.field, { label: pickText(field?.label, locales) ?? parts[1] })];
      if (parts[2] === "options" && parts[3]) {
        const options = Array.isArray(field?.options) ? (field.options as Json[]) : [];
        const option = options.find((o) => o.value === parts[3]);
        steps.push(t(TS.option, { label: pickText(option?.label, locales) ?? parts[3] }));
      }
      return { steps, to };
    }
    return { steps: walkPath(t, label, FORM_FIELDS, form, parts), to };
  }
  // The site document: the menu, the footer and the header button are on the navigation screen.
  const navigation = ["navigation", "footer", "headerButton"].includes(parts[0] ?? "");
  return {
    steps: walkPath(t, label, SITE_FIELDS, docs.site, parts),
    to: navigation ? `${site}/navigation` : `${site}/settings`,
  };
}

/** The path of a site unit, with a link to edit it. */
export function SiteUnitPath({
  unit,
  docs,
  editionBase,
  field,
}: {
  unit: TranslationUnit;
  docs: SiteDocs;
  editionBase: string;
  /** The leaf's label, as the view names a field. */
  field: string;
}) {
  const t = useT();
  const label = useLabel();
  const ctx = useEventCtx();
  const info = siteUnitInfo(t, label, unit, docs, editionBase, ctx.locales);
  const path = [...info.steps, field].join(" › ");
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <bdi className="font-semibold text-foreground" data-testid="unit-path">
        {path}
      </bdi>
      <Link
        to={info.to}
        search={info.search as never}
        className="inline-flex items-center gap-1 ui-link"
        aria-label={t(TS.openLabel, { what: path })}
      >
        <ExternalLink className="size-3" aria-hidden="true" />
        {t(TS.open)}
      </Link>
    </span>
  );
}

/** Where an entity of the website or the app is edited, for the group heading of its units. */
export function siteEntityPath(type: string, id: string, editionBase: string): string {
  if (type === "page") return `${editionBase}/site/pages/${id}`;
  if (type === "form") return `${editionBase}/forms/${id}`;
  if (type === "app") return `${editionBase}/app/screens`;
  if (type === "app_controls") return `${editionBase}/app/operations`;
  return `${editionBase}/site/settings`;
}

/**
 * The heading of the site document's, the app's and the app controls' groups: they have no title of
 * their own to show, or (the app) only when it was given a name.
 */
export function useSiteEntityLabel() {
  const t = useT();
  return (unit: TranslationUnit) => {
    if (unit.entityType === "site") return unit.context.entityLabel ?? t(TS.website);
    if (unit.entityType === "app") return unit.context.entityLabel ?? t(TS.app);
    if (unit.entityType === "app_controls") return t(TS.maintenance);
    return null;
  };
}

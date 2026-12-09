/**
 * The block picker: a dialog over the block catalog, grouped (content, program,
 * engagement, layout), searchable by name and description, with the chosen block's variants as a
 * radio group. `section` is not offered inside a section. A form block asks for its form first, a
 * collection block for one of the event's custom collections (the first by default; with none it
 * says so and adds nothing), a video or an embed for its address, a button for the address it leads to where there is no page
 * to lead to (an app screen). The new block starts from the definition's defaults
 * (`newBlockOf`), its texts generic placeholders in the content locale.
 */
import { msg } from "@openodeon/i18n";
import type { BlockDefinition, StoredBlock, Surface } from "@openodeon/schema";
import { Alert, Button, Dialog, Field, Input, Select, cn } from "@openodeon/ui";
import { useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { useOrg } from "../auth/session.tsx";
import { editorFormsQuery } from "./queries.ts";
import { pickText, useEventCtx, useLookup } from "../content/context.tsx";
import { useT } from "../i18n/i18n.tsx";
import { useContentLocale } from "./state.tsx";
import { StylePicker } from "./style-picker.tsx";
import {
  blockInfo,
  catalogBlocks,
  GROUPS,
  neededLink,
  needsChoice,
  newBlockOf,
  STARTER_TEXTS,
  starterKey,
  type Starter,
} from "./catalog.ts";

export const PK = {
  title: msg("admin.site.editor.picker.title", "Add a block"),
  titleInside: msg("admin.site.editor.picker.title_inside", "Add a block to the section"),
  search: msg("admin.site.editor.picker.search", "Search the blocks"),
  blocks: msg("admin.site.editor.picker.blocks", "Blocks"),
  noMatch: msg("admin.site.editor.picker.no_match", "No block matches “{query}”."),
  variant: msg("admin.site.editor.picker.variant", "Style"),
  add: msg("admin.site.editor.picker.add", "Add"),
  cancel: msg("admin.site.editor.picker.cancel", "Cancel"),
  webOnly: msg("admin.site.editor.picker.web_only", "Website only"),
  form: msg("admin.site.editor.picker.form", "Form"),
  chooseForm: msg("admin.site.editor.picker.choose_form", "Choose a form…"),
  noForms: msg(
    "admin.site.editor.picker.no_forms",
    "The event has no forms yet. Create one under Forms first.",
  ),
  collection: msg("admin.site.editor.picker.collection", "Collection"),
  noCollections: msg(
    "admin.site.editor.picker.no_collections",
    "The event has no custom collections yet. Create one under Custom collections first.",
  ),
  failed: msg("admin.site.editor.picker.failed", "This block could not be made: {reason}"),
  url: msg("admin.site.editor.picker.url", "Address"),
  urlHelp: msg(
    "admin.site.editor.picker.url_help",
    "The https:// address of what the block shows.",
  ),
  linkHelp: msg(
    "admin.site.editor.picker.link_help",
    "The https:// address the block leads to. It can lead elsewhere once added.",
  ),
  badUrl: msg(
    "admin.site.editor.picker.bad_url",
    "This address does not work for this block: check that it starts with https://.",
  ),
};

/**
 * The starter of a new block: placeholders in the content locale (or `inLocale`), the links it
 * needs to `pageId`, or to `screenId` in the app.
 */
export function useStarter(
  pageId: string | undefined,
  inLocale?: string,
  screenId?: string,
): Starter {
  const t = useT();
  const [content] = useContentLocale();
  const locale = inLocale ?? content;
  return useMemo(
    () => ({
      locale,
      pageId,
      screenId,
      text: (field: string) => {
        const key = starterKey(field);
        return key ? t(STARTER_TEXTS[key]!) : null;
      },
    }),
    [t, locale, pageId, screenId],
  );
}

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();

export function BlockPicker({
  pageId,
  screenId,
  surface,
  open,
  onOpenChange,
  inside,
  onPick,
}: {
  /** The page the block goes on: a link the block needs leads there until it is changed. */
  pageId?: string;
  /** The app screen the block goes on, which such a link leads to instead. */
  screenId?: string;
  /** Only the blocks of this surface (`app` for an app screen); every block by default. */
  surface?: Surface;
  open: boolean;
  onOpenChange(open: boolean): void;
  /** Adding into a section: no section offered. */
  inside: boolean;
  onPick(block: StoredBlock): void;
}) {
  const t = useT();
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={t(inside ? PK.titleInside : PK.title)}
    >
      {open ? (
        <PickerBody
          pageId={pageId}
          screenId={screenId}
          surface={surface}
          inside={inside}
          onPick={onPick}
          onCancel={() => onOpenChange(false)}
        />
      ) : null}
    </Dialog>
  );
}

function PickerBody({
  pageId,
  screenId,
  surface,
  inside,
  onPick,
  onCancel,
}: {
  pageId: string | undefined;
  screenId: string | undefined;
  surface: Surface | undefined;
  inside: boolean;
  onPick(block: StoredBlock): void;
  onCancel(): void;
}) {
  const t = useT();
  const [query, setQuery] = useState("");
  const [type, setType] = useState<string | null>(null);
  const [variant, setVariant] = useState<string | null>(null);
  const [formId, setFormId] = useState("");
  const [collection, setCollection] = useState("");
  const collections = useLookup("collection");
  // The first collection until another is chosen.
  const collectionKey = collection || String(collections.items[0]?.key ?? "");
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const starter = useStarter(pageId, undefined, screenId);
  const all = useMemo(
    () =>
      catalogBlocks().filter(
        (d) => !(inside && d.children) && (!surface || d.surfaces.includes(surface)),
      ),
    [inside, surface],
  );
  const text = (d: BlockDefinition) => `${t(d.label)} ${t(blockInfo(d.type).description)}`;
  const q = fold(query.trim());
  const shown = q ? all.filter((d) => fold(text(d)).includes(q)) : all;
  const chosen = all.find((d) => d.type === type) ?? null;
  const choice = chosen ? needsChoice(chosen.type, pageId ?? screenId) : null;
  const ready =
    !!chosen &&
    (choice === "form"
      ? !!formId
      : choice === "collection"
        ? !!collectionKey
        : choice
          ? url.trim() !== ""
          : true);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!chosen || !ready) return;
    const address = url.trim();
    const chosenProps: Record<string, unknown> =
      choice === "form"
        ? { formId }
        : choice === "collection"
          ? {
              query: {
                source: "custom",
                collection: collectionKey,
                sort: "position",
              },
            }
          : choice === "url"
            ? { url: address }
            : choice === "link"
              ? { [neededLink(chosen.type)!]: { kind: "url", url: address } }
              : {};
    if (choice === "url" || choice === "link") {
      const [name, value] = Object.entries(chosenProps)[0]!;
      if (!chosen.props.shape[name]?.safeParse(value).success) {
        setError(t(PK.badUrl));
        return;
      }
    }
    try {
      onPick(newBlockOf(chosen.type, variant ?? chosen.defaultVariant, chosenProps, starter));
    } catch (err) {
      setError(t(PK.failed, { reason: String((err as Error).message) }));
    }
  };

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-col gap-4">
      <label className="relative">
        <span className="sr-only">{t(PK.search)}</span>
        <Search
          className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          type="search"
          autoFocus
          value={query}
          placeholder={t(PK.search)}
          className="ps-8"
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      <fieldset className="flex max-h-[45vh] min-h-0 flex-col gap-4 overflow-y-auto pe-1">
        <legend className="sr-only">{t(PK.blocks)}</legend>
        {shown.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t(PK.noMatch, { query })}</p>
        ) : null}
        {GROUPS.map((g) => {
          const items = shown.filter((d) => blockInfo(d.type).group === g.id);
          if (!items.length) return null;
          return (
            <div key={g.id} className="flex flex-col gap-1.5" role="group" aria-label={t(g.label)}>
              <p
                className="text-xs font-medium uppercase tracking-wide text-muted-foreground"
                aria-hidden="true"
              >
                {t(g.label)}
              </p>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {items.map((d) => {
                  const info = blockInfo(d.type);
                  const Icon = info.icon;
                  const checked = type === d.type;
                  return (
                    <label
                      key={d.type}
                      className={cn(
                        // `relative` keeps the hidden radio inside the scrolling list: positioned
                        // against the dialog instead, it would give the dialog a scroll of its own.
                        "relative flex cursor-pointer items-start gap-2.5 rounded-md border p-2.5 text-sm hover:bg-muted has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                        checked &&
                          "border-primary bg-accent text-accent-foreground hover:bg-accent",
                      )}
                      onDoubleClick={() => {
                        if (!needsChoice(d.type, pageId ?? screenId))
                          onPick(newBlockOf(d.type, d.defaultVariant, {}, starter));
                      }}
                    >
                      <input
                        type="radio"
                        name="block-type"
                        value={d.type}
                        checked={checked}
                        onChange={() => {
                          setType(d.type);
                          setVariant(d.defaultVariant);
                          setError(null);
                        }}
                        className="sr-only"
                      />
                      <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground [&_svg]:size-4">
                        <Icon aria-hidden="true" />
                      </span>
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span className="font-medium">{t(d.label)}</span>
                        <span className="text-xs text-muted-foreground">{t(info.description)}</span>
                        {!surface && d.surfaces.length === 1 && d.surfaces[0] === "web" ? (
                          <span className="text-[11px] text-muted-foreground">{t(PK.webOnly)}</span>
                        ) : null}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          );
        })}
      </fieldset>
      {chosen && chosen.variants.length > 1 ? (
        <StylePicker
          def={chosen}
          value={variant ?? chosen.defaultVariant}
          onChange={setVariant}
          label={t(PK.variant)}
          className="max-w-md"
        />
      ) : null}
      {choice === "form" ? <FormChoice value={formId} onChange={setFormId} /> : null}
      {choice === "collection" ? (
        <CollectionChoice
          value={collectionKey}
          items={collections.items}
          loaded={!collections.isLoading}
          onChange={setCollection}
        />
      ) : null}
      {choice === "url" || choice === "link" ? (
        <Field label={t(PK.url)} help={t(choice === "link" ? PK.linkHelp : PK.urlHelp)}>
          <Input
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              setError(null);
            }}
          />
        </Field>
      ) : null}
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" onClick={onCancel}>
          {t(PK.cancel)}
        </Button>
        <Button type="submit" disabled={!ready}>
          {t(PK.add)}
        </Button>
      </div>
    </form>
  );
}

/** The event's forms, for a form block. */
export function useEventForms() {
  const { org } = useOrg();
  const { event } = useEventCtx();
  return useQuery(editorFormsQuery(org.id, event.id));
}

function FormChoice({ value, onChange }: { value: string; onChange(v: string): void }) {
  const t = useT();
  const { locales } = useEventCtx();
  const forms = useEventForms();
  const items = (forms.data?.items ?? []) as unknown as {
    id: string;
    title?: unknown;
    name?: unknown;
  }[];
  if (forms.isSuccess && items.length === 0) return <Alert tone="info">{t(PK.noForms)}</Alert>;
  return (
    <Field label={t(PK.form)}>
      <Select value={value} className="max-w-sm" onChange={(e) => onChange(e.target.value)}>
        <option value="">{t(PK.chooseForm)}</option>
        {items.map((f) => (
          <option key={f.id} value={f.id}>
            {pickText(f.title ?? f.name, locales) ?? f.id}
          </option>
        ))}
      </Select>
    </Field>
  );
}

/** The event's custom collections, for a collection block: the first is chosen until another is. */
function CollectionChoice({
  value,
  items,
  loaded,
  onChange,
}: {
  value: string;
  items: readonly { id: string; key?: unknown; name?: unknown }[];
  loaded: boolean;
  onChange(key: string): void;
}) {
  const t = useT();
  const { locales } = useEventCtx();
  if (loaded && items.length === 0) return <Alert tone="info">{t(PK.noCollections)}</Alert>;
  return (
    <Field label={t(PK.collection)}>
      <Select value={value} className="max-w-sm" onChange={(e) => onChange(e.target.value)}>
        {items.map((c) => (
          <option key={c.id} value={String(c.key)}>
            {pickText(c.name, locales) ?? String(c.key)}
          </option>
        ))}
      </Select>
    </Field>
  );
}

import { fieldMeta, Participant, Place, type EnumOption } from "@openodeon/schema";
import {
  Button,
  Combobox,
  type ComboboxOption,
  Dialog,
  OptionList,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SortableList,
  useFieldControl,
  Skeleton,
} from "@openodeon/ui";
import { Check, Plus, X } from "lucide-react";
import { useContext, useId, useMemo, useState } from "react";
import {
  editionFirst,
  itemLabel,
  pickText,
  useInEdition,
  useItemLabel,
  useLookup,
  useLookupSearch,
  useOptionalEventCtx,
  type LookupTarget,
} from "../../content/context.tsx";
import { useDebounced } from "../../lists/debounce.ts";
import type { Resource } from "../../content/resources.ts";
import { useOrg } from "../../auth/session.tsx";
import { useFormat } from "../../i18n/format.ts";
import { MD, MediaThumb, MediaUploader, typeNames, useImageSizeText } from "../../media/parts.tsx";
import { useMedia } from "../../media/by-id.ts";
import { MediaPicker } from "../../media/picker.tsx";
import { errorMessage } from "../../i18n/errors.ts";
import { languageName, useI18n, useT } from "../../i18n/i18n.tsx";
import { useTagsInUse } from "../../content/tag-usage.ts";
import { FormEntity, useLabel, W, type WidgetProps } from "../widget.ts";
import { Loading } from "../../shell/page.tsx";

/** No ids: the one empty list, so what depends on a field's ids sees the same one. */
const NONE: string[] = [];
const NO_OPTIONS: ComboboxOption[] = [];

function useLocales(): string[] {
  const ctx = useOptionalEventCtx();
  return ctx?.locales ?? [];
}

const KIND_OPTIONS: Record<string, readonly EnumOption[] | undefined> = {
  participant: fieldMeta(Participant.schema.shape.kind)?.options,
  place: fieldMeta(Place.schema.shape.kind)?.options,
};

/**
 * The second line of an option: a participant's or place's kind, translated. One the edition does
 * not hold yet says so instead: a session that names it puts it in the edition.
 */
function useHint(outside?: (id: string) => boolean) {
  const t = useT();
  const f = useFormat();
  return (target: string, r: Resource): string | undefined => {
    if (outside?.(r.id)) return t(W.otherEditions);
    const option = KIND_OPTIONS[target]?.find((o) => o.value === r.kind);
    if (option) return t(option.label);
    if (target === "edition" && typeof r.startsOn === "string") return f.date(r.startsOn);
    return undefined;
  };
}

/** Entities of an edition: their pickers offer what the edition holds before the event's rest. */
const EDITION_ENTITIES = new Set(["Session", "EventMap", "PromoEntry"]);

/**
 * The options of a relation picker: the target's loaded items, or while the person types, the
 * items the server finds for the text (`q`): every locale, accents and case ignored. Nothing is
 * loaded until they are `wanted`.
 */
function useRelationOptions(target: LookupTarget, wanted = true) {
  const lookup = useLookup(target, wanted);
  const [query, setQuery] = useState("");
  const search = useLookupSearch(target, useDebounced(query));
  const pending = query.trim() !== "" && (search.items === null || search.isFetching);
  const locales = useLocales();
  // In the form of something of an edition, what the edition holds comes first: the event's
  // participants and places of every year are many, and this year's are the likely ones.
  const ofEdition = EDITION_ENTITIES.has(useContext(FormEntity) ?? "");
  const held = useInEdition(ofEdition ? target : undefined, wanted);
  // Participants and partners have no order of their own: by name, so one is found by eye. Search
  // results keep the server's order, best match first.
  const listed = useMemo(() => {
    const byName = ["participant", "place", "partner"].includes(target);
    const name = (r: (typeof lookup.items)[number]) => itemLabel(target, r, locales, r.id);
    const sorted = byName
      ? [...lookup.items].sort((a, b) => name(a).localeCompare(name(b), locales[0]))
      : lookup.items;
    if (!held.order) return sorted;
    // A lineup's order is its billing: by name here too. Places keep the edition's order.
    const order =
      target === "participant"
        ? new Map(sorted.filter((r) => held.order!.has(r.id)).map((r, i) => [r.id, i]))
        : held.order;
    return editionFirst(sorted, order);
  }, [target, lookup.items, locales, held.order]);
  const order = held.order;
  const outside = useMemo(() => (order ? (id: string) => !order.has(id) : undefined), [order]);
  return {
    ...lookup,
    items: search.items ?? listed,
    // Options without their names yet would list ids.
    isLoading:
      lookup.isLoading || lookup.isNaming || held.isLoading || (pending && search.items === null),
    setQuery,
    /** Whether an item is one the edition does not hold; absent when that says nothing here. */
    outside,
  };
}

/** A relation: one id through a searchable picker, or an ordered list of ids. */
export function RelationWidget(props: WidgetProps) {
  return props.field.multiple ? <OrderedRelation {...props} /> : <SingleRelation {...props} />;
}

/** One id. The options load when the picker first opens; until then the chosen item is read alone. */
function SingleRelation({ field, value, onChange, disabled }: WidgetProps) {
  const t = useT();
  const label = useLabel();
  const locales = useLocales();
  const target = field.ref as LookupTarget;
  const [opened, setOpened] = useState(false);
  const { items, isLoading, setQuery, outside } = useRelationOptions(target, opened);
  const chosen = typeof value === "string" ? value : null;
  const chosenLabel = useItemLabel(target, chosen);
  const hintOf = useHint(outside);
  const options = useMemo(
    () =>
      items.map((r) => ({
        value: r.id,
        label: itemLabel(target, r, locales, r.id),
        hint: hintOf(target, r),
      })),
    [items, target, locales, hintOf],
  );
  return (
    <Combobox
      // While they load, what is chosen keeps the name read by its id.
      options={opened && !isLoading ? options : NO_OPTIONS}
      value={chosen}
      onChange={(v) => onChange(v ?? undefined)}
      onOpenChange={(open) => {
        if (open) setOpened(true);
      }}
      placeholder={
        field.required ? t(W.choose) : field.emptyLabel ? label(field.emptyLabel) : t(W.none)
      }
      searchPlaceholder={t(W.search)}
      clearLabel={field.required ? undefined : t(W.clear)}
      disabled={disabled}
      loading={isLoading}
      onQueryChange={setQuery}
      selectedLabel={chosen ? (chosenLabel ?? "…") : undefined}
    />
  );
}

/** What a relation picker narrows: the items it offers, and a note under a chosen item. */
export interface Narrowing {
  offers(id: string): boolean;
  note(id: string): string | undefined;
}

/**
 * An ordered list of ids: add with a picker, reorder by dragging, keyboard or buttons. `narrowing`
 * offers fewer items and says why a chosen one would not be offered.
 */
export function OrderedRelation({
  field,
  value,
  onChange,
  disabled,
  narrowing,
  addLabel,
}: WidgetProps & { narrowing?: Narrowing; addLabel?: string }) {
  const t = useT();
  const locales = useLocales();
  const control = useFieldControl();
  const target = field.ref as LookupTarget;
  const { items, byId, isLoading, setQuery, outside } = useRelationOptions(target);
  const hintOf = useHint(outside);
  const [open, setOpen] = useState(false);
  const ids = Array.isArray(value) ? (value as string[]) : NONE;
  const label = (id: string) =>
    itemLabel(target, byId.get(id), locales, t(W.missingItem, { id: id.slice(0, 8) }));
  const options = useMemo(
    () =>
      items
        .filter((r) => narrowing?.offers(r.id) ?? true)
        .map((r) => ({
          value: r.id,
          label: itemLabel(target, r, locales, r.id),
          hint: hintOf(target, r),
          disabled: ids.includes(r.id),
        })),
    [items, target, locales, ids, hintOf, narrowing],
  );
  return (
    <div className="flex flex-col gap-2" aria-describedby={control["aria-describedby"]}>
      {ids.length ? (
        <SortableList
          items={ids}
          getId={(id) => id}
          itemLabel={label}
          disabled={disabled}
          onReorder={(next) => onChange(next)}
          renderItem={({ item, handle, moveButtons }) => (
            <div className="flex items-center gap-2 rounded-md border bg-surface px-2 py-1.5 text-sm">
              {handle}
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate">{label(item)}</span>
                {narrowing?.note(item) ? (
                  <span className="text-xs text-warning">{narrowing.note(item)}</span>
                ) : null}
              </span>
              {moveButtons}
              <button
                type="button"
                disabled={disabled}
                onClick={() => onChange(ids.filter((x) => x !== item))}
                className="rounded-sm p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                aria-label={`${t(W.remove)}: ${label(item)}`}
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>
          )}
        />
      ) : null}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild disabled={disabled}>
          <Button variant="outline" size="sm" className="self-start" id={control.id}>
            <Plus aria-hidden="true" />
            {addLabel ?? t(W.addRelation)}
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-80 p-1">
          <OptionList
            options={options}
            selected={ids}
            loading={isLoading}
            searchPlaceholder={t(W.search)}
            onQueryChange={setQuery}
            onPick={(id) => {
              if (!ids.includes(id)) onChange([...ids, id]);
              setOpen(false);
            }}
          />
        </PopoverContent>
      </Popover>
    </div>
  );
}

/** The event's tags, grouped by their kind, as checkboxes. */
export function TagsWidget({ value, onChange, disabled }: WidgetProps) {
  const t = useT();
  const locales = useLocales();
  const control = useFieldControl();
  const { items, isLoading } = useLookup("tag");
  const ids = Array.isArray(value) ? (value as string[]) : NONE;
  const groups = useMemo(() => {
    const m = new Map<string, Resource[]>();
    for (const tag of items) {
      const k = String(tag.kind ?? "");
      m.set(k, [...(m.get(k) ?? []), tag]);
    }
    return [...m.entries()];
  }, [items]);
  // The groups this kind of item is already tagged with come first; the others fold away. What
  // was ticked when the form opened counts, not what is ticked since, so a group does not jump.
  const inUse = useTagsInUse(useContext(FormEntity));
  const [opened] = useState(ids);
  const [near, far] = useMemo(() => {
    const used = new Set([...(inUse ?? []), ...opened]);
    const a = groups.filter(([, tags]) => tags.some((x) => used.has(x.id)));
    // Nothing tagged yet (a new event), or every group in use: nothing to fold.
    return a.length === 0 || a.length === groups.length
      ? [groups, []]
      : [a, groups.filter((g) => !a.includes(g))];
  }, [groups, inUse, opened]);
  if (isLoading) return <Loading shape="text" count={2} />;
  if (!items.length) return <p className="text-sm text-muted-foreground">{t(W.noTags)}</p>;
  const group = ([kind, tags]: [string, Resource[]]) => (
    <div key={kind} className="flex flex-col gap-1.5">
      {/* The group is a slug (`faq-category`): read as words, it is a heading. */}
      <p className="text-xs font-medium text-muted-foreground">
        {kind.charAt(0).toUpperCase() + kind.slice(1).replaceAll("-", " ")}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {tags.map((tag) => (
          // A chip that is a checkbox: its box is the chip's own mark, drawn when ticked.
          <label
            key={tag.id}
            className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border border-input bg-surface px-2.5 text-[0.8125rem] transition-[background-color,border-color,color] duration-150 select-none hover:bg-muted has-[:checked]:border-primary has-[:checked]:bg-accent has-[:checked]:font-medium has-[:checked]:text-accent-foreground has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring"
          >
            <input
              type="checkbox"
              className="peer sr-only"
              checked={ids.includes(tag.id)}
              disabled={disabled}
              onChange={(e) =>
                onChange(e.target.checked ? [...ids, tag.id] : ids.filter((x) => x !== tag.id))
              }
            />
            <Check className="-ms-0.5 hidden size-3.5 peer-checked:block" aria-hidden="true" />
            {pickText(tag.name, locales) ?? tag.id}
          </label>
        ))}
      </div>
    </div>
  );
  return (
    <div className="flex flex-col gap-3" id={control.id}>
      {near.map(group)}
      {far.length ? (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">
            {t(W.otherTagGroups, { count: far.length })}
          </summary>
          <div className="mt-3 flex flex-col gap-3">{far.map(group)}</div>
        </details>
      ) : null}
    </div>
  );
}

/**
 * Picks an item of the organization's media library, or uploads one in place. In a locale of a
 * translatable media field that has no image of its own, the default locale's shows, faded and
 * named as such: it is the one visitors of this language see. The size the field's image is best
 * given shows under the field and again in the dialog, where the file is chosen.
 */
export function MediaWidget({ value, onChange, disabled, field, fallback }: WidgetProps) {
  const t = useT();
  const f = useFormat();
  const locales = useLocales();
  const { locale: ui } = useI18n();
  const { can } = useOrg();
  const control = useFieldControl();
  const [open, setOpen] = useState(false);
  const sizeText = useImageSizeText();
  const size = field.image ? sizeText(field.image) : undefined;
  const sizeId = useId();
  const own = typeof value === "string" ? value : null;
  const inherited = !own && typeof fallback?.value === "string" ? fallback.value : null;
  const id = own ?? inherited;
  // The chosen item is read by its id; the dialog's list loads its own pages, newest first.
  const { media: current, isLoading, error } = useMedia(id);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3">
        {id ? (
          <>
            <span className={inherited ? "opacity-60" : undefined}>
              <MediaThumb media={current} />
            </span>
            {/* Wide enough to read before the buttons wrap under it, in a narrow column. */}
            <span className="min-w-32 flex-1 text-sm">
              {current ? (
                <>
                  <span className="line-clamp-2 break-words">
                    {itemLabel("media", current, locales)}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {String(current.contentType)} · {f.bytes(Number(current.size ?? 0))}
                  </span>
                  {/* An item chosen before the field took only some types. */}
                  {field.accept && !field.accept.includes(String(current.contentType)) ? (
                    <span className="block text-xs font-medium text-destructive" role="alert">
                      {t(MD.onlyTypes, { types: typeNames(field.accept) })}
                    </span>
                  ) : null}
                </>
              ) : isLoading ? (
                <Skeleton className="h-4 w-32" />
              ) : error ? (
                <span className="text-destructive">{errorMessage(t, error)}</span>
              ) : (
                <span className="text-destructive">{t(W.mediaMissing)}</span>
              )}
            </span>
          </>
        ) : null}
        <div className="flex items-center gap-2">
          <Dialog
            open={open}
            onOpenChange={setOpen}
            size="lg"
            title={t(W.mediaTitle)}
            description={size}
            trigger={
              <Button
                variant="outline"
                size="sm"
                disabled={disabled}
                id={control.id}
                aria-describedby={
                  [size ? sizeId : "", control["aria-describedby"]].filter(Boolean).join(" ") ||
                  undefined
                }
              >
                {own ? t(W.changeMedia) : inherited ? t(W.ownMedia) : t(W.chooseMedia)}
              </Button>
            }
          >
            {can("media:write") ? (
              <MediaUploader
                multiple={false}
                compact
                {...(field.accept ? { accept: field.accept } : {})}
                onUploaded={(m) => {
                  onChange(m.id);
                  setOpen(false);
                }}
              />
            ) : null}
            <MediaPicker
              selectedId={own}
              locales={locales}
              {...(field.accept ? { accept: field.accept } : {})}
              onPick={(m) => {
                onChange(m.id);
                setOpen(false);
              }}
            />
          </Dialog>
          {/* A translatable field's locale goes back to the default one's; a plain one is cleared
              when it may be empty. */}
          {own && (!field.required || fallback) ? (
            <Button
              variant="ghost"
              size="sm"
              disabled={disabled}
              onClick={() => onChange(undefined)}
            >
              {fallback
                ? t(W.useFallback, { language: languageName(fallback.locale, ui) })
                : t(W.clear)}
            </Button>
          ) : null}
        </div>
      </div>
      {size ? (
        <p id={sizeId} className="text-xs text-muted-foreground" data-testid="media-size">
          {size}
        </p>
      ) : null}
      {inherited ? (
        <p className="text-xs text-muted-foreground" data-testid="media-fallback">
          {t(W.mediaFallback, { language: languageName(fallback!.locale, ui) })}
        </p>
      ) : null}
    </div>
  );
}

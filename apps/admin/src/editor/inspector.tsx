/**
 * The block inspector of the block editor: a block's style first, as tiles,
 * then its form, generated from its stored props schema through `forms/describe.ts` and the widget
 * registry and laid out by `block-forms.ts` (the fields the style draws, in sections), then its
 * placement (moments as three checkboxes, none meaning always). The page editor and the app's
 * screens editor put it in their inspectors; the app offers the placement on the home screen only,
 * and neither offers it for a venue, whose moment never changes.
 *
 * Every value is checked against the block's schema before it reaches the draft: one that
 * fails stays here with its error, and neither the preview nor the server sees it.
 */
import { msg } from "@openodeon/i18n";
import {
  blockRegistry,
  parseTicketShop,
  TICKET_SHOP_NAMES,
  ticketShopProvider,
  type BlockDefinition,
  type Moment,
  tagKindLabel,
  type StoredBlock,
} from "@openodeon/schema";
import { newBlockId } from "@openodeon/document";
import { Badge, Checkbox, Field, Select, Textarea, cn, useFieldControl } from "@openodeon/ui";
import { useEffect, useMemo, useState, type RefObject } from "react";
import { Check } from "lucide-react";
import { isVenue, pickText, useLookup, useOptionalEventCtx } from "../content/context.tsx";
import type { FieldDesc } from "../forms/describe.ts";
import { fromZonedInput } from "../forms/time.ts";
import { validateEntity, type FieldError } from "../forms/validate.ts";
import type { WidgetProps } from "../forms/widget.ts";
import { useLabel, W } from "../forms/widget.ts";
import { useT } from "../i18n/i18n.tsx";
import { Segmented } from "../lists/segmented.tsx";
import { blockForm, changedTogether } from "./block-forms.ts";
import { useBlockActions } from "./blocks.tsx";
import { blockFields, blockInfo } from "./catalog.ts";
import { useEventForms } from "./picker.tsx";
import { DATED_MOMENTS, missingTranslations, type DatedMoment } from "./status.ts";
import { StylePicker } from "./style-picker.tsx";
import { NestedFieldProvider, useEditorField, type EditAccess } from "./widgets/context.ts";
import { EditorFieldRow } from "./widgets/field-row.tsx";
import { PathPart } from "./widgets/translation-path.tsx";

/** The small heading of a part of an inspector. */
export const SECTION_TITLE = "text-xs font-semibold uppercase tracking-wide text-muted-foreground";

export const IN = {
  region: msg("admin.site.editor.inspector", "Selected block"),
  missingBlock: msg(
    "admin.site.editor.inspector.missing_block",
    "This block is not on the page any more.",
  ),
  unknown: msg(
    "admin.site.editor.inspector.unknown",
    "This version of the admin does not know this block ({type}). Reload to edit it.",
  ),
  variant: msg("admin.site.editor.inspector.variant", "Style"),
  shopFound: msg("admin.site.editor.inspector.shop_found", "{provider} ticket shop"),
  placement: msg("admin.site.editor.inspector.placement", "Where and when it shows"),
  moments: msg("admin.site.editor.inspector.moments", "Shows"),
  momentsHelp: msg(
    "admin.site.editor.inspector.moments_help",
    "Nothing ticked: always. The moments follow the edition's dates.",
  ),
  before: msg("admin.site.editor.inspector.before", "Before the edition"),
  during: msg("admin.site.editor.inspector.during", "During the edition"),
  after: msg("admin.site.editor.inspector.after", "After the edition"),
  readOnly: msg(
    "admin.site.editor.inspector.read_only",
    "Your role can read the site but not change it.",
  ),
  translatorDefault: msg(
    "admin.site.editor.inspector.translator_default",
    "Your role translates: choose another language in the preview's language menu to edit texts.",
  ),
  toTranslate: msg(
    "admin.site.editor.inspector.to_translate",
    "{count, plural, one {# text to translate} other {# texts to translate}}",
  ),
};

const MOMENT_LABEL: Record<DatedMoment, keyof typeof IN> = {
  before: "before",
  during: "during",
  after: "after",
};

/** A choice among a few names: the width the generated form gives one, the panel's when narrower. */
const CHOICE = "max-w-sm";

/** The form block's form, picked from the event's forms. */
function FormIdWidget({ value, onChange, disabled }: WidgetProps) {
  const t = useT();
  const ctx = useEditorField();
  const forms = useEventForms();
  const items = (forms.data?.items ?? []) as unknown as { id: string; name?: unknown }[];
  const id = typeof value === "string" ? value : "";
  return (
    <Select
      value={id}
      disabled={disabled}
      className={CHOICE}
      onChange={(e) => onChange(e.target.value || undefined)}
    >
      {!id ? <option value="">{t(W.choose)}</option> : null}
      {id && !items.some((f) => f.id === id) ? <option value={id}>{id.slice(0, 8)}</option> : null}
      {items.map((f) => (
        <option key={f.id} value={f.id}>
          {pickText(f.name, [ctx.locale, ...ctx.locales]) ?? f.id}
        </option>
      ))}
    </Select>
  );
}

/**
 * The tickets block's shop. The organizer pastes what the ticketing gives, a snippet or an
 * address, and the field keeps the one address of it that `parseTicketShop` recognizes. Anything
 * else stays as typed and fails the block's schema, which says so under the field.
 */
function TicketShopWidget({ value, onChange, disabled }: WidgetProps) {
  const t = useT();
  const control = useFieldControl();
  const text = typeof value === "string" ? value : "";
  const provider = ticketShopProvider(text);
  return (
    <div className="flex flex-col gap-1">
      <Textarea
        {...control}
        value={text}
        rows={3}
        disabled={disabled}
        spellCheck={false}
        className="font-mono text-xs"
        onChange={(e) => {
          const raw = e.target.value;
          onChange(raw.trim() ? (parseTicketShop(raw) ?? raw) : undefined);
        }}
      />
      {provider ? (
        <p className="text-xs text-muted-foreground">
          {t(IN.shopFound, { provider: TICKET_SHOP_NAMES[provider] })}
        </p>
      ) : null}
    </div>
  );
}

/**
 * A hero's photo shade: its four levels side by side, from none to strong. One that is not set
 * shows as medium, which is what the hero then draws.
 */
function ShadeWidget({ field, value, onChange, disabled }: WidgetProps) {
  const label = useLabel();
  const options = (field.options ?? []).map((o) => ({ value: o.value, label: label(o.label) }));
  return (
    <Segmented
      label={label(field.label)}
      value={typeof value === "string" ? value : "medium"}
      options={options}
      disabled={disabled}
      onChange={onChange}
    />
  );
}

/** The fields that name a group of tags, in any block. */
const TAG_GROUP_FIELDS = new Set(["groupByTagKind", "filterByTagKind", "tierKind"]);

/**
 * A group of the event's tags, picked among those the tags are in. A group the block names that
 * no tag is in any more stays offered, so opening the form does not lose it.
 */
function TagGroupWidget({ value, onChange, disabled }: WidgetProps) {
  const t = useT();
  const control = useFieldControl();
  const { items } = useLookup("tag");
  const kind = typeof value === "string" ? value : "";
  const kinds = useMemo(() => {
    const all = new Set(items.map((tag) => String(tag.kind ?? "")).filter(Boolean));
    if (kind) all.add(kind);
    return [...all];
  }, [items, kind]);
  return (
    <Select
      {...control}
      value={kind}
      disabled={disabled}
      className={CHOICE}
      onChange={(e) => onChange(e.target.value || undefined)}
    >
      <option value="">{t(W.none)}</option>
      {kinds.map((k) => (
        <option key={k} value={k}>
          {tagKindLabel(k)}
        </option>
      ))}
    </Select>
  );
}

/** A filter of an activities block: the tag group it filters by and the name visitors see. */
type TagFilterItem = Record<string, unknown> & { id: string; tagKind: string };

/**
 * An activities block's tag filters (at most `field.maxItems`): the groups of the event's tags as
 * chips, ticked in the order they were picked, each a filter of its own; under them, the name
 * visitors see on each filter, translated in place. An empty name shows the group's name.
 */
function TagFiltersWidget({ field, value, onChange, disabled }: WidgetProps) {
  const control = useFieldControl();
  const { items } = useLookup("tag");
  const chosen = useMemo(() => (Array.isArray(value) ? (value as TagFilterItem[]) : []), [value]);
  const kinds = useMemo(() => {
    const all = new Set(items.map((tag) => String(tag.kind ?? "")).filter(Boolean));
    for (const f of chosen) all.add(f.tagKind);
    return [...all];
  }, [items, chosen]);
  const labelField = field.item?.fields?.find((f) => f.name === "label");
  const full = field.maxItems !== undefined && chosen.length >= field.maxItems;
  const set = (next: TagFilterItem[]) => onChange(next.length ? next : undefined);
  return (
    <div className="flex flex-col gap-3">
      <div role="group" id={control.id} className="flex flex-wrap gap-1.5">
        {kinds.map((k) => {
          const on = chosen.some((f) => f.tagKind === k);
          return (
            <label
              key={k}
              className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border border-input bg-surface px-2.5 text-[0.8125rem] select-none hover:bg-muted has-[:checked]:border-primary has-[:checked]:bg-accent has-[:checked]:font-medium has-[:checked]:text-accent-foreground has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring"
            >
              <input
                type="checkbox"
                className="peer sr-only"
                checked={on}
                disabled={disabled || (!on && full)}
                onChange={(e) =>
                  set(
                    e.target.checked
                      ? [...chosen, { id: newBlockId(), tagKind: k }]
                      : chosen.filter((f) => f.tagKind !== k),
                  )
                }
              />
              <Check className="-ms-0.5 hidden size-3.5 peer-checked:block" aria-hidden="true" />
              {tagKindLabel(k)}
            </label>
          );
        })}
      </div>
      {labelField
        ? chosen.map((f) => (
            <div key={f.id} className="flex flex-col gap-1 border-s-2 ps-3">
              <span className="text-xs font-medium text-muted-foreground">
                {tagKindLabel(f.tagKind)}
              </span>
              <NestedFieldProvider value={true}>
                <PathPart part={f.id}>
                  <EditorFieldRow
                    field={labelField}
                    value={f.label}
                    disabled={disabled}
                    onChange={(v) =>
                      set(
                        chosen.map((x) => {
                          if (x.id !== f.id) return x;
                          const next = { ...x };
                          if (v === undefined) delete next.label;
                          else next.label = v;
                          return next;
                        }),
                      )
                    }
                  />
                </PathPart>
              </NestedFieldProvider>
            </div>
          ))
        : null}
    </div>
  );
}

/** The widget of a block's field that has one of its own, in place of its kind's. */
function ownWidget(def: BlockDefinition, f: FieldDesc) {
  if (def.name === "form" && f.name === "formId") return FormIdWidget;
  if (def.name === "tickets" && f.name === "shop") return TicketShopWidget;
  if (def.name === "hero" && f.name === "shade") return ShadeWidget;
  if (TAG_GROUP_FIELDS.has(f.name) && f.kind === "slug") return TagGroupWidget;
  if (f.name === "filterByTagKinds") return TagFiltersWidget;
  return undefined;
}

/**
 * The instant a countdown to a date starts at: the edition's first day, else (a venue's edition has
 * none) the next hour.
 */
function useStartInstant(): string {
  const ctx = useOptionalEventCtx();
  const day = ctx?.edition?.startsOn;
  const zone = ctx?.timeZone;
  const [nextHour] = useState(() => {
    const hour = 3_600_000;
    return new Date(Math.ceil(Date.now() / hour) * hour).toISOString().replace(".000Z", "Z");
  });
  return (
    useMemo(
      () => (typeof day === "string" && zone ? fromZonedInput(`${day}T00:00`, zone) : null),
      [day, zone],
    ) ?? nextHour
  );
}

/** The form of a block of a document (a page, an app screen). */
export function BlockInspector({
  docId,
  block,
  access,
  headingRef,
  readOnlyNote,
  placement = true,
}: {
  docId: string;
  block: StoredBlock;
  access: EditAccess;
  headingRef: RefObject<HTMLHeadingElement | null>;
  /** Whether the block's moments are offered ("Where and when it shows"). */
  placement?: boolean;
  /** What a role that can only read is told; the site's words by default. */
  readOnlyNote?: string;
}) {
  const t = useT();
  const ctx = useEditorField();
  const actions = useBlockActions();
  const def = blockRegistry.get(block.type);
  // Values that failed the block's schema, kept here with their error.
  const [invalid, setInvalid] = useState<Record<string, { value: unknown; error: FieldError }>>({});
  useEffect(() => setInvalid({}), [ctx.locale]);
  const instant = useStartInstant();
  const venue = isVenue(useOptionalEventCtx()?.event);
  if (!def) {
    return (
      <div className="flex flex-col gap-2">
        <h2 ref={headingRef} tabIndex={-1} className="text-base font-semibold outline-none">
          {block.type}
        </h2>
        <p className="text-sm text-muted-foreground">{t(IN.unknown, { type: block.type })}</p>
      </div>
    );
  }
  const fields = blockFields(def);
  const info = blockInfo(def.type);
  const Icon = info.icon;
  const edit = access === "edit";
  const missing = missingTranslations(block, ctx.locale, ctx.defaultLocale);
  const variant = block.variant ?? def.defaultVariant;
  const sections = blockForm(def, variant, block.props, venue);

  const change = (f: FieldDesc, value: unknown) => {
    const more = changedTogether(def, f.name, value, block.props, { instant });
    const props = { ...block.props, [f.name]: value, ...more };
    for (const k of Object.keys(props)) if (props[k] === undefined) delete props[k];
    const errors = validateEntity(def.props, def.type, fields, props);
    const error = errors[f.name];
    if (error) {
      setInvalid((s) => ({ ...s, [f.name]: { value, error } }));
      return;
    }
    setInvalid((s) => {
      if (!(f.name in s)) return s;
      const { [f.name]: _gone, ...rest } = s;
      return rest;
    });
    actions.setBlockProps(docId, block.id, { [f.name]: value, ...more });
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground [&_svg]:size-4">
            <Icon aria-hidden="true" />
          </span>
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="min-w-0 flex-1 truncate text-base font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {t(def.label)}
          </h2>
          {missing ? <Badge tone="warning">{t(IN.toTranslate, { count: missing })}</Badge> : null}
        </div>
        <p className="text-xs text-muted-foreground">{t(info.description)}</p>
        {access === "read" ? (
          <p className="text-xs text-muted-foreground">{readOnlyNote ?? t(IN.readOnly)}</p>
        ) : access === "translate" && ctx.locale === ctx.defaultLocale ? (
          <p className="text-xs text-muted-foreground">{t(IN.translatorDefault)}</p>
        ) : null}
      </div>
      {def.variants.length > 1 ? (
        <StylePicker
          def={def}
          value={variant}
          label={t(IN.variant)}
          disabled={!edit}
          onChange={(v) =>
            actions.applyBlockEdit(docId, block.id, {
              variant: v === def.defaultVariant ? null : v,
            })
          }
        />
      ) : null}
      {sections.map((section, i) => (
        <section
          key={i}
          className={cn("flex min-w-0 flex-col gap-5", section.title && "border-t pt-4")}
          aria-label={section.title ? t(section.title) : undefined}
        >
          {section.title ? (
            <h3 className={SECTION_TITLE} aria-hidden="true">
              {t(section.title)}
            </h3>
          ) : null}
          {section.fields.map((f) => {
            const widget = ownWidget(def, f);
            return (
              <EditorFieldRow
                key={f.name}
                field={f}
                value={f.name in invalid ? invalid[f.name]!.value : block.props[f.name]}
                error={invalid[f.name]?.error}
                onChange={(v) => change(f, v)}
                {...(widget ? { widget } : {})}
              />
            );
          })}
        </section>
      ))}
      {placement && !venue ? <Placement block={block} docId={docId} disabled={!edit} /> : null}
    </div>
  );
}

function Placement({
  block,
  docId,
  disabled,
}: {
  block: StoredBlock;
  docId: string;
  disabled: boolean;
}) {
  const t = useT();
  const actions = useBlockActions();
  const moments = block.moments ?? [];
  const setMoments = (next: Moment[]) =>
    actions.applyBlockEdit(docId, block.id, {
      // None, or all three, is always: stored as no moments.
      moments:
        next.length === 0 || DATED_MOMENTS.every((m) => next.includes(m))
          ? null
          : DATED_MOMENTS.filter((m) => next.includes(m)),
    });
  return (
    <fieldset className="flex min-w-0 flex-col gap-4 border-t pt-4">
      <legend className="sr-only">{t(IN.placement)}</legend>
      <p className={SECTION_TITLE} aria-hidden="true">
        {t(IN.placement)}
      </p>
      <Field group label={t(IN.moments)} help={t(IN.momentsHelp)}>
        <div className="flex flex-wrap gap-x-4 gap-y-1.5">
          {DATED_MOMENTS.map((m) => (
            <label key={m} className="inline-flex items-center gap-2 text-sm">
              <Checkbox
                checked={moments.includes(m)}
                disabled={disabled}
                onChange={(e) =>
                  setMoments(e.target.checked ? [...moments, m] : moments.filter((x) => x !== m))
                }
              />
              {t(IN[MOMENT_LABEL[m]])}
            </label>
          ))}
        </div>
      </Field>
    </fieldset>
  );
}

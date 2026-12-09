import { LINK_KINDS, linkSchema } from "@openodeon/schema";
import { msg } from "@openodeon/i18n";
import { Button, cn, Field, Input, Select, useFieldControl } from "@openodeon/ui";
import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useT } from "../../i18n/i18n.tsx";
import type { FieldDesc } from "../describe.ts";
import {
  fieldSize,
  fieldSizeClass,
  HALF,
  useLabel,
  W,
  type Widget,
  type WidgetProps,
} from "../widget.ts";

const LINK_KIND_LABELS = {
  website: msg("enum.LinkKind.website", "Website"),
  tickets: msg("enum.LinkKind.tickets", "Tickets"),
  social: msg("enum.LinkKind.social", "Social network"),
  video: msg("enum.LinkKind.video", "Video"),
  music: msg("enum.LinkKind.music", "Music"),
  other: msg("enum.LinkKind.other", "Other"),
};

/** Rows with move and remove buttons, and an add button. Used by links, details and lists. */
function Rows<T>({
  items,
  onChange,
  disabled,
  addLabel,
  make,
  render,
  rowLabel,
  controlClassName,
}: {
  items: T[];
  onChange: (items: T[] | undefined) => void;
  disabled: boolean;
  addLabel: string;
  make: () => T;
  render: (item: T, set: (item: T) => void, index: number) => ReactNode;
  rowLabel: (index: number) => string;
  /** The width of a row's controls, for a list of short values; its buttons follow them. */
  controlClassName?: string;
}) {
  const t = useT();
  const control = useFieldControl();
  const set = (next: T[]) => onChange(next.length ? next : undefined);
  const move = (i: number, j: number) => {
    const next = [...items];
    [next[i], next[j]] = [next[j]!, next[i]!];
    set(next);
  };
  return (
    <div className="flex flex-col gap-2" aria-describedby={control["aria-describedby"]}>
      {/* The add button says the list is empty; without it (read-only), a line does. */}
      {items.length === 0 && disabled ? (
        <p className="text-sm text-muted-foreground">{t(W.noItems)}</p>
      ) : null}
      {items.length ? (
        <ol className="flex flex-col gap-2">
          {items.map((item, i) => (
            <li key={i} className="flex flex-wrap items-center gap-1" aria-label={rowLabel(i)}>
              <div className={cn("flex min-w-0 flex-1 flex-wrap gap-2", controlClassName)}>
                {render(item, (v) => set(items.map((x, k) => (k === i ? v : x))), i)}
              </div>
              <div className="flex text-muted-foreground">
                {/* One row has no order to change. */}
                {items.length > 1 ? (
                  <>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      disabled={disabled || i === 0}
                      onClick={() => move(i, i - 1)}
                      aria-label={`${t(W.moveUp)}: ${rowLabel(i)}`}
                    >
                      <ArrowUp aria-hidden="true" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      disabled={disabled || i === items.length - 1}
                      onClick={() => move(i, i + 1)}
                      aria-label={`${t(W.moveDown)}: ${rowLabel(i)}`}
                    >
                      <ArrowDown aria-hidden="true" />
                    </Button>
                  </>
                ) : null}
                <Button
                  variant="ghost"
                  size="icon-sm"
                  disabled={disabled}
                  onClick={() => set(items.filter((_, k) => k !== i))}
                  aria-label={`${t(W.remove)}: ${rowLabel(i)}`}
                >
                  <X aria-hidden="true" />
                </Button>
              </div>
            </li>
          ))}
        </ol>
      ) : null}
      {disabled && items.length === 0 ? null : (
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          disabled={disabled}
          id={control.id}
          onClick={() => onChange([...items, make()])}
        >
          <Plus aria-hidden="true" />
          {addLabel}
        </Button>
      )}
    </div>
  );
}

interface Link {
  kind: string;
  url: string;
  label?: string;
}

/** Typed links of one locale. */
export function LinksWidget({ value, onChange, disabled }: WidgetProps) {
  const t = useT();
  const items = Array.isArray(value) ? (value as Link[]) : [];
  // The field's error is about an address: it marks the addresses that are wrong, not every
  // control of every row.
  const fieldInvalid = useFieldControl()["aria-invalid"];
  const badUrl = (url: string) =>
    (fieldInvalid && !linkSchema.shape.url.safeParse(url).success) || undefined;
  return (
    <Rows<Link>
      items={items}
      onChange={onChange}
      disabled={disabled}
      addLabel={t(W.addLink)}
      make={() => ({ kind: "website", url: "" })}
      rowLabel={(i) => t(W.itemN, { n: i + 1 })}
      render={(link, set) => (
        <>
          <Select
            aria-label={t(W.linkKind)}
            aria-invalid={undefined}
            value={link.kind}
            disabled={disabled}
            onChange={(e) => set({ ...link, kind: e.target.value })}
            className="w-auto"
          >
            {LINK_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(LINK_KIND_LABELS[k])}
              </option>
            ))}
          </Select>
          <Input
            aria-label={t(W.linkUrl)}
            placeholder={t(W.linkUrl)}
            aria-invalid={badUrl(link.url)}
            type="url"
            value={link.url}
            disabled={disabled}
            onChange={(e) => set({ ...link, url: e.target.value.trim() })}
            className="min-w-48 flex-[2]"
          />
          <Input
            aria-label={t(W.linkLabel)}
            placeholder={t(W.linkLabel)}
            aria-invalid={undefined}
            value={link.label ?? ""}
            disabled={disabled}
            onChange={(e) => {
              const { label: _l, ...rest } = link;
              set(e.target.value ? { ...rest, label: e.target.value } : rest);
            }}
            className="min-w-32 flex-1"
          />
        </>
      )}
    />
  );
}

interface Detail {
  label: string;
  value: string;
}

/** Label and value pairs of one locale. */
export function DetailsWidget({ value, onChange, disabled }: WidgetProps) {
  const t = useT();
  const items = Array.isArray(value) ? (value as Detail[]) : [];
  return (
    <Rows<Detail>
      items={items}
      onChange={onChange}
      disabled={disabled}
      addLabel={t(W.addDetail)}
      make={() => ({ label: "", value: "" })}
      rowLabel={(i) => t(W.itemN, { n: i + 1 })}
      render={(d, set) => (
        <>
          <Input
            aria-label={t(W.detailLabel)}
            placeholder={t(W.detailLabel)}
            value={d.label}
            disabled={disabled}
            onChange={(e) => set({ ...d, label: e.target.value })}
            className="min-w-32 flex-1"
          />
          <Input
            aria-label={t(W.detailValue)}
            placeholder={t(W.detailValue)}
            value={d.value}
            disabled={disabled}
            onChange={(e) => set({ ...d, value: e.target.value })}
            className="min-w-48 flex-[2]"
          />
        </>
      )}
    />
  );
}

interface Credit {
  role: string;
  names: string[];
}

const splitNames = (text: string) =>
  text
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

/**
 * The names of one credit, typed as one line separated by commas. What is typed stays as it is
 * (a comma not followed by a name yet) while it reads as the same names.
 */
function NamesInput({
  names,
  onChange,
  disabled,
}: {
  names: string[];
  onChange: (names: string[]) => void;
  disabled: boolean;
}) {
  const t = useT();
  const [text, setText] = useState(() => names.join(", "));
  const shown = splitNames(text).join("\n") === names.join("\n") ? text : names.join(", ");
  return (
    <Input
      aria-label={t(W.creditNames)}
      placeholder={t(W.creditNames)}
      value={shown}
      disabled={disabled}
      onChange={(e) => {
        setText(e.target.value);
        onChange(splitNames(e.target.value));
      }}
      className="min-w-48 flex-[2]"
    />
  );
}

/** Credits: roles, each with the names credited for it ("Director": "Agnès Varda"). */
export function CreditsWidget({ value, onChange, disabled }: WidgetProps) {
  const t = useT();
  const items = Array.isArray(value) ? (value as Credit[]) : [];
  return (
    <Rows<Credit>
      items={items}
      onChange={onChange}
      disabled={disabled}
      addLabel={t(W.addCredit)}
      make={() => ({ role: "", names: [] })}
      rowLabel={(i) => items[i]?.role || t(W.itemN, { n: i + 1 })}
      render={(c, set) => (
        <>
          <Input
            aria-label={t(W.creditRole)}
            placeholder={t(W.creditRole)}
            value={c.role}
            disabled={disabled}
            onChange={(e) => set({ ...c, role: e.target.value })}
            className="min-w-32 flex-1"
          />
          <NamesInput
            names={c.names ?? []}
            onChange={(names) => set({ ...c, names })}
            disabled={disabled}
          />
        </>
      )}
    />
  );
}

/** A list of plain values (strings, numbers, language tags). */
export function ListWidget({ value, onChange, disabled, field, locale }: WidgetProps) {
  const t = useT();
  const items = Array.isArray(value) ? (value as unknown[]) : [];
  const item: FieldDesc = field.item ?? {
    name: field.name,
    kind: "text",
    label: field.label,
    translatable: false,
    required: true,
    multiple: false,
  };
  const ItemWidget = widgetFor(item);
  // A list of languages names its rows and its add button after what they hold.
  const languages = item.kind === "locale";
  const rowLabel = (i: number) => t(languages ? W.languageN : W.itemN, { n: i + 1 });
  return (
    <Rows<unknown>
      items={items}
      onChange={onChange}
      disabled={disabled}
      addLabel={t(languages ? W.addLanguage : W.addItem)}
      make={() => (item.kind === "number" ? 0 : "")}
      rowLabel={rowLabel}
      // Languages, numbers, dates: as wide as a short field of the form, not as the form.
      controlClassName={fieldSize(item) === "full" ? undefined : HALF}
      render={(v, set, i) => (
        <Field label={<span className="sr-only">{rowLabel(i)}</span>} className="min-w-48 flex-1">
          <ItemWidget field={item} value={v} onChange={set} disabled={disabled} locale={locale} />
        </Field>
      )}
    />
  );
}

/** Nested fields of an object value (the event's languages). */
export function ObjectWidget({ value, onChange, disabled, field, locale }: WidgetProps) {
  const label = useLabel();
  const obj = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  return (
    // A group inside the form's surface: set in, on the page's ground.
    <div className="flex flex-col gap-5 rounded-md border bg-background p-4">
      {(field.fields ?? []).map((f) => {
        const Sub = widgetFor(f);
        return (
          <Field
            key={f.name}
            label={label(f.label)}
            help={f.help ? label(f.help) : undefined}
            group={["list", "links", "details", "tags", "object"].includes(f.kind)}
            inline={f.kind === "boolean"}
            className={fieldSizeClass(fieldSize(f))}
          >
            <Sub
              field={f}
              value={obj[f.name]}
              disabled={disabled}
              locale={locale}
              onChange={(v) => {
                const next = { ...obj };
                if (v === undefined) delete next[f.name];
                else next[f.name] = v;
                onChange(Object.keys(next).length ? next : undefined);
              }}
            />
          </Field>
        );
      })}
    </div>
  );
}

let registry: (f: FieldDesc) => Widget = () => {
  throw new Error("widget registry not set");
};

/** Set by `widgets/index.ts`, so nested widgets find the registry without an import cycle. */
export function setWidgetRegistry(fn: (f: FieldDesc) => Widget) {
  registry = fn;
}

function widgetFor(f: FieldDesc): Widget {
  return registry(f);
}

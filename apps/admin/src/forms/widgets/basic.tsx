import {
  Combobox,
  Input,
  Select,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  useFieldControl,
} from "@openodeon/ui";
import { Check } from "lucide-react";
import { micromark } from "micromark";
import { useMemo, useRef, useState } from "react";
import { useOptionalEventCtx } from "../../content/context.tsx";
import { intlLocale, useI18n, useT } from "../../i18n/i18n.tsx";
import { languageLabel, languageOptions, searchLanguages } from "../languages.ts";
import { browserTimeZone, fromZonedInput, timeZones, toZonedInput } from "../time.ts";
import { useLabel, W, type WidgetProps } from "../widget.ts";
import { InsertMarkdownLink } from "./markdown-link.tsx";

const str = (v: unknown) => (typeof v === "string" ? v : "");

export function TextWidget({ value, onChange, disabled, field }: WidgetProps) {
  const control = useFieldControl();
  return (
    <Input
      {...control}
      value={str(value)}
      disabled={disabled}
      maxLength={field.maxLength}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

/**
 * A sentence or two kept as one line of text (a page's description for search engines): a field
 * that wraps and grows with it, where a one-line input would scroll sideways. Line breaks become
 * spaces.
 */
export function ParagraphWidget({ value, onChange, disabled, field }: WidgetProps) {
  const control = useFieldControl();
  return (
    <Textarea
      {...control}
      value={str(value)}
      disabled={disabled}
      rows={2}
      maxLength={field.maxLength}
      className="field-sizing-content min-h-16"
      onChange={(e) => onChange(e.target.value.replace(/\s*\n\s*/g, " "))}
    />
  );
}

export function SlugWidget({ value, onChange, disabled }: WidgetProps) {
  const control = useFieldControl();
  return (
    <Input
      {...control}
      value={str(value)}
      disabled={disabled}
      autoCapitalize="off"
      spellCheck={false}
      className="font-mono"
      onChange={(e) => onChange(e.target.value.toLowerCase().replace(/\s+/g, "-"))}
    />
  );
}

/**
 * CommonMark with a preview. micromark renders without raw HTML and drops dangerous link
 * protocols, so the preview cannot run script.
 */
export function MarkdownWidget({ value, onChange, disabled }: WidgetProps) {
  const t = useT();
  const control = useFieldControl();
  const [tab, setTab] = useState("write");
  const textarea = useRef<HTMLTextAreaElement | null>(null);
  const text = str(value);
  const html = useMemo(() => (tab === "preview" && text ? micromark(text) : ""), [tab, text]);
  return (
    // One box: the bar that switches between writing and reading, and the text under it.
    <Tabs
      value={tab}
      onValueChange={setTab}
      className="overflow-hidden rounded-md border border-input bg-surface transition-[border-color,box-shadow] duration-150 focus-within:border-ring focus-within:shadow-[0_0_0_3px_color-mix(in_oklab,var(--ring)_20%,transparent)] has-[[aria-invalid=true]]:border-destructive"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/50 px-1.5 py-1">
        <TabsList className="w-auto gap-0.5 border-b-0">
          <TabsTrigger value="write" className={MARKDOWN_TAB}>
            {t(W.write)}
          </TabsTrigger>
          <TabsTrigger value="preview" className={MARKDOWN_TAB}>
            {t(W.preview)}
          </TabsTrigger>
        </TabsList>
        {tab === "write" && !disabled ? (
          <InsertMarkdownLink
            textarea={textarea}
            value={text}
            onChange={onChange}
            disabled={disabled}
          />
        ) : null}
      </div>
      <TabsContent value="write" className="pt-0">
        <Textarea
          ref={textarea}
          {...control}
          value={text}
          disabled={disabled}
          rows={8}
          // Grows with the text, where the browser can size a field by its content. The box around
          // the widget is the field's: the text area draws none of its own.
          className="field-sizing-content block max-h-[32rem] min-h-44 rounded-none border-0 shadow-none focus-visible:shadow-none focus-visible:outline-none"
          onChange={(e) => onChange(e.target.value)}
        />
        <p className="border-t px-3 py-1.5 text-xs text-muted-foreground">{t(W.markdownHelp)}</p>
      </TabsContent>
      <TabsContent value="preview" className="pt-0">
        {html ? (
          <div
            className="prose-admin min-h-44 px-3 py-2 text-sm"
            // micromark's output is safe by default (no HTML, no javascript: links).
            dangerouslySetInnerHTML={{ __html: html }}
          />
        ) : (
          <p className="min-h-44 px-3 py-2 text-sm text-muted-foreground">{t(W.previewEmpty)}</p>
        )}
      </TabsContent>
    </Tabs>
  );
}

/** A tab of the markdown box's bar: a small raised chip when chosen, not an underlined page tab. */
const MARKDOWN_TAB =
  "mb-0 h-7 rounded-full border-b-0 px-3 text-[0.8125rem] hover:border-transparent data-[state=active]:bg-surface data-[state=active]:shadow-[0_0_0_1px_var(--border-strong)]";

export function DateWidget({ value, onChange, disabled }: WidgetProps) {
  const control = useFieldControl();
  return (
    <Input
      {...control}
      type="date"
      value={str(value)}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      className="min-w-40"
    />
  );
}

export function TimeWidget({ value, onChange, disabled }: WidgetProps) {
  const control = useFieldControl();
  return (
    <Input
      {...control}
      type="time"
      value={str(value)}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      className="min-w-32"
    />
  );
}

/** A UTC instant edited as wall-clock time in the edition's time zone (the browser's outside an event). */
export function DateTimeWidget({ value, onChange, disabled }: WidgetProps) {
  const t = useT();
  const control = useFieldControl();
  const ctx = useOptionalEventCtx();
  const zone = ctx?.timeZone ?? browserTimeZone();
  const local = typeof value === "string" ? toZonedInput(value, zone) : "";
  return (
    <div className="flex flex-col gap-1.5">
      <Input
        {...control}
        type="datetime-local"
        value={local}
        disabled={disabled}
        onChange={(e) =>
          onChange(
            e.target.value ? (fromZonedInput(e.target.value, zone) ?? e.target.value) : undefined,
          )
        }
      />
      <span className="text-[0.8125rem] text-muted-foreground">
        {t(W.timeZoneNote, { zone: zone.replaceAll("_", " ") })}
      </span>
    </div>
  );
}

export function TimezoneWidget({ value, onChange, disabled }: WidgetProps) {
  const t = useT();
  const options = useMemo(
    () => timeZones().map((z) => ({ value: z, label: z.replaceAll("_", " ") })),
    [],
  );
  return (
    <Combobox
      options={options}
      value={str(value) || null}
      onChange={(v) => onChange(v ?? undefined)}
      placeholder={t(W.choose)}
      searchPlaceholder={t(W.search)}
      disabled={disabled}
    />
  );
}

/**
 * A language, chosen by name or code among the ones the browser can name; the value is the
 * canonical BCP 47 tag. A stored tag that is not in the list still shows, as itself.
 */
export function LocaleWidget({ value, onChange, disabled, field }: WidgetProps) {
  const t = useT();
  const { locale } = useI18n();
  const names = intlLocale(locale);
  const [query, setQuery] = useState("");
  const v = str(value);
  // Searched here rather than by the combobox: a tag typed in full is offered too (`fr-BE`).
  const options = useMemo(
    () =>
      searchLanguages(languageOptions(names), query, names).map((o) => ({
        value: o.value,
        label: o.label,
        hint: o.value,
      })),
    [names, query],
  );
  return (
    <Combobox
      options={options}
      value={v || null}
      onChange={(next) => onChange(next ?? undefined)}
      onQueryChange={setQuery}
      selectedLabel={v ? languageLabel(v, names) : undefined}
      // The tag, inside the box after the name: it tells two English apart (en, en-GB).
      selectedHint={v || undefined}
      placeholder={t(W.chooseLanguage)}
      searchPlaceholder={t(W.searchLanguage)}
      clearLabel={field.required ? undefined : t(W.clear)}
      disabled={disabled}
      className="min-w-48 flex-1"
    />
  );
}

export function NumberWidget({ value, onChange, disabled, field }: WidgetProps) {
  const control = useFieldControl();
  const [raw, setRaw] = useState<string | null>(null);
  const shown = raw ?? (typeof value === "number" ? String(value) : "");
  return (
    <Input
      {...control}
      type="number"
      inputMode={field.integer ? "numeric" : "decimal"}
      step={field.integer ? 1 : "any"}
      min={field.min}
      max={field.max}
      value={shown}
      disabled={disabled}
      className="w-40"
      onChange={(e) => {
        setRaw(e.target.value);
        const s = e.target.value.trim();
        if (s === "") return onChange(undefined);
        const n = Number(s);
        onChange(Number.isFinite(n) ? n : s);
      }}
      onBlur={() => setRaw(null)}
    />
  );
}

export function BooleanWidget({ value, onChange, disabled }: WidgetProps) {
  const control = useFieldControl();
  return (
    <Switch
      id={control.id}
      aria-describedby={control["aria-describedby"]}
      checked={value === true}
      disabled={disabled}
      onCheckedChange={(c) => onChange(c ? true : undefined)}
    />
  );
}

export function ColorWidget({ value, onChange, disabled }: WidgetProps) {
  const t = useT();
  const control = useFieldControl();
  const v = str(value);
  return (
    <div className="flex items-center gap-2">
      <input
        type="color"
        aria-describedby={control["aria-describedby"]}
        id={control.id}
        value={/^#[0-9a-fA-F]{6}$/.test(v) ? v : "#000000"}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value.toUpperCase())}
        className="h-9 w-12 cursor-pointer rounded-md border border-input bg-surface p-1"
      />
      <Input
        id={control.id ? `${control.id}-hex` : undefined}
        aria-invalid={control["aria-invalid"]}
        value={v}
        aria-label={t(W.colorValue)}
        disabled={disabled}
        className="w-32 font-mono"
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

export function EnumWidget({ value, onChange, disabled, field }: WidgetProps) {
  const t = useT();
  const label = useLabel();
  const control = useFieldControl();
  return (
    <Select
      {...control}
      value={str(value)}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value || undefined)}
    >
      {!field.required || !value ? (
        <option value="">
          {field.required ? t(W.choose) : field.emptyLabel ? label(field.emptyLabel) : t(W.none)}
        </option>
      ) : null}
      {(field.options ?? []).map((o) => (
        <option key={o.value} value={o.value}>
          {label(o.label)}
        </option>
      ))}
    </Select>
  );
}

/**
 * Several values of a fixed list, as chips that are checkboxes: the value is the chosen ones in the
 * order they were chosen.
 */
export function ChoicesWidget({ value, onChange, disabled, field }: WidgetProps) {
  const label = useLabel();
  const control = useFieldControl();
  const chosen = Array.isArray(value) ? (value as string[]) : [];
  return (
    <div
      role="group"
      id={control.id}
      aria-describedby={control["aria-describedby"]}
      className="flex flex-wrap gap-1.5"
    >
      {(field.options ?? []).map((o) => (
        <label
          key={o.value}
          className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border border-input bg-surface px-2.5 text-[0.8125rem] transition-[background-color,border-color,color] duration-150 select-none hover:bg-muted has-[:checked]:border-primary has-[:checked]:bg-accent has-[:checked]:font-medium has-[:checked]:text-accent-foreground has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring"
        >
          <input
            type="checkbox"
            className="peer sr-only"
            checked={chosen.includes(o.value)}
            disabled={disabled}
            onChange={(e) =>
              onChange(
                e.target.checked ? [...chosen, o.value] : chosen.filter((x) => x !== o.value),
              )
            }
          />
          <Check className="-ms-0.5 hidden size-3.5 peer-checked:block" aria-hidden="true" />
          {label(o.label)}
        </label>
      ))}
    </div>
  );
}

/** Free JSON, kept as text until it parses. */
export function JsonWidget({ value, onChange, disabled }: WidgetProps) {
  const control = useFieldControl();
  const [text, setText] = useState(() =>
    value === undefined ? "" : JSON.stringify(value, null, 2),
  );
  return (
    <Textarea
      {...control}
      value={text}
      disabled={disabled}
      rows={8}
      spellCheck={false}
      className="font-mono text-xs"
      onChange={(e) => {
        setText(e.target.value);
        if (!e.target.value.trim()) return onChange(undefined);
        try {
          onChange(JSON.parse(e.target.value));
        } catch {
          onChange(new InvalidJson(e.target.value));
        }
      }}
    />
  );
}

/** A JSON field's text that does not parse; validation reports it. */
export class InvalidJson {
  readonly text: string;
  constructor(text: string) {
    this.text = text;
  }
}

/** An opaque id: shown, never edited. */
export function IdWidget({ value }: WidgetProps) {
  const control = useFieldControl();
  return <Input {...control} value={str(value)} readOnly className="font-mono text-xs" />;
}

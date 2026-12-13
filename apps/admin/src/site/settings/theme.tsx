/**
 * The theme: the ten colour tokens, the fonts, corners, motion and
 * the design's settings, with the home page (or any page) previewed beside the form. Every valid
 * change goes to the draft at once, so the frame follows it before it is saved. Contrast is
 * checked in the browser on every change and shown as text beside the pair: a warning, never a
 * block, because an organizer's brand colours are theirs to choose.
 */
import { msg, type MessageDescriptor } from "@openodeon/i18n";
import siteAssets from "virtual:odeon-site-assets";
import { FONTS } from "@openodeon/renderer-web";
import {
  defaultTheme,
  DESIGN_COLORS,
  DESIGN_ID,
  DESIGN_SETTINGS,
  designSettingsProblems,
  HEX_COLOR,
  MIN_TEXT_CONTRAST,
  themeSchema,
  THEME_FONT_FILE_TYPES,
  THEME_FONTS,
  THEME_RADII,
  type Theme,
  type ThemeColorKey,
  type ThemeContrastIssue,
  type ThemeFont,
} from "@openodeon/schema";
import { Button, Input, Switch, cn } from "@openodeon/ui";
import { AlertTriangle, Check, RotateCcw } from "lucide-react";
import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { useLookup } from "../../content/context.tsx";
import { EditorFieldRow } from "../../editor/widgets/field-row.tsx";
import { describeZodField, type FieldDesc } from "../../forms/describe.ts";
import { M } from "../../forms/validate.ts";
import { useLabel } from "../../forms/widget.ts";
import { useFormat } from "../../i18n/format.ts";
import { useT } from "../../i18n/i18n.tsx";
import { ownUrl } from "../../media/variants.ts";
import {
  useDraftActions,
  useDraftStore,
  useOpenDocument,
  useSiteDraft,
} from "../draft/context.tsx";
import { contrastWarnings, ratioValue } from "./contrast.ts";
import {
  PreviewColumn,
  useWithPreview,
  WITH_PREVIEW,
  WITH_PREVIEW_FORM,
} from "./preview-column.tsx";
import {
  SiteDocHistory,
  ScreenTitle,
  Section,
  SiteGate,
  SS,
  useSitePermissions,
} from "./shared.tsx";

const TITLE = msg("admin.site.settings.theme.title", "Theme");

export const TH = {
  colors: msg("admin.site.settings.theme.colors", "Colors"),
  colorsHelp: msg(
    "admin.site.settings.theme.colors_help",
    "An empty color keeps the design's own, shown faded.",
  ),
  groupBackgrounds: msg("admin.site.settings.theme.group.backgrounds", "Backgrounds"),
  groupText: msg("admin.site.settings.theme.group.text", "Text colors"),
  groupBrand: msg("admin.site.settings.theme.group.brand", "Brand"),
  pick: msg("admin.site.settings.theme.pick", "Pick {color}"),
  hex: msg("admin.site.settings.theme.hex", "{color}, hex value"),
  reset: msg("admin.site.settings.theme.reset", "Use the design's {color}"),
  designValue: msg("admin.site.settings.theme.design_value", "Design's own: {value}"),
  contrastTitle: msg(
    "admin.site.settings.theme.contrast.title",
    "{count, plural, one {# text color is hard to read} other {# text colors are hard to read}}",
  ),
  contrastBody: msg(
    "admin.site.settings.theme.contrast.body",
    "Text should reach {min}:1 against its background for most visitors to read it. You can still save and publish.",
  ),
  contrastOk: msg(
    "admin.site.settings.theme.contrast.ok",
    "Every text color reaches {min}:1 against its background.",
  ),
  pair: msg("admin.site.settings.theme.contrast.pair", "{text} on {on}: {ratio}:1, below {min}:1"),
  sample: msg("admin.site.settings.theme.contrast.sample", "Aa"),
  fonts: msg("admin.site.settings.theme.fonts", "Fonts"),
  fontsHelp: msg(
    "admin.site.settings.theme.fonts_help",
    "A font of the list or a file of your own. Either is served by the website itself, so pages never call another server.",
  ),
  designFont: msg("admin.site.settings.theme.font.design", "The design's ({font})"),
  fontSample: msg("admin.site.settings.theme.font.sample", "Open air, 9 pm"),
  shape: msg("admin.site.settings.theme.shape", "Shape and motion"),
  designRadius: msg("admin.site.settings.theme.radius.design", "The design's"),
  motionHelp: msg(
    "admin.site.settings.theme.motion_help",
    "Visitors who ask their device for reduced motion get none, whatever you choose.",
  ),
  designSettings: msg("admin.site.settings.theme.design", "Design"),
  designHelp: msg(
    "admin.site.settings.theme.design_help",
    "The built-in design is the only one for now. These settings are its own.",
  ),
};

/** What each token paints, under its label. */
export const COLOR_HELP: Record<ThemeColorKey, MessageDescriptor> = {
  background: msg("admin.site.settings.theme.help.background", "The page background."),
  surface: msg("admin.site.settings.theme.help.surface", "Cards, panels, the menu and the footer."),
  surfaceRaised: msg(
    "admin.site.settings.theme.help.surfaceRaised",
    "Hovered cards, badges and highlighted slots.",
  ),
  border: msg("admin.site.settings.theme.help.border", "Dividers, outlines and input borders."),
  text: msg("admin.site.settings.theme.help.text", "Headings and body text."),
  muted: msg("admin.site.settings.theme.help.muted", "Captions, menu links and secondary text."),
  primary: msg(
    "admin.site.settings.theme.help.primary",
    "Buttons, the current tab and the current menu item.",
  ),
  onPrimary: msg("admin.site.settings.theme.help.onPrimary", "Labels on primary buttons."),
  accent: msg("admin.site.settings.theme.help.accent", "Times, links, eyebrows and focus rings."),
  onAccent: msg("admin.site.settings.theme.help.onAccent", "Text on accent surfaces."),
};

export const GROUPS: { label: MessageDescriptor; keys: ThemeColorKey[] }[] = [
  { label: TH.groupBackgrounds, keys: ["background", "surface", "surfaceRaised", "border"] },
  { label: TH.groupText, keys: ["text", "muted"] },
  { label: TH.groupBrand, keys: ["primary", "onPrimary", "accent", "onAccent"] },
];

/** The fonts the built-in design uses when the theme names none (the renderer's `DESIGN_FONTS`). */
const DESIGN_FONTS: Record<"display" | "body", ThemeFont> = {
  display: "unbounded",
  body: "spaceGrotesk",
};

const fieldsOf = (schema: unknown): FieldDesc[] =>
  describeZodField("x", schema as never)?.fields ?? [];

export function ThemeScreen() {
  return (
    <SiteGate title={TITLE}>
      <ThemeForm />
    </SiteGate>
  );
}

function ThemeForm() {
  const t = useT();
  const withPreview = useWithPreview();
  const label = useLabel();
  const site = useSiteDraft();
  const store = useDraftStore();
  const actions = useDraftActions();
  const { canWrite } = useSitePermissions();
  useOpenDocument("site");
  const theme = (site.theme as Theme | undefined) ?? defaultTheme();
  const design = (site.design as { id: string; settings: Record<string, unknown> } | undefined) ?? {
    id: DESIGN_ID,
    settings: {},
  };
  const shape = themeSchema.shape;
  const colorFields = useMemo(() => fieldsOf(shape.colors), [shape]);
  const fontFields = useMemo(() => fieldsOf(shape.fonts), [shape]);
  const radiusField = useMemo(() => describeZodField("radius", shape.radius)!, [shape]);
  const motionField = useMemo(() => describeZodField("motion", shape.motion)!, [shape]);
  const colorLabel = (key: ThemeColorKey) =>
    label(colorFields.find((f) => f.name === key)?.label) || key;

  const setTheme = (next: Theme) => {
    // The schema holds every value the controls offer; a value it refuses never reaches the draft.
    if (themeSchema.safeParse(next).success) actions.updateSite({ theme: next });
  };
  const setColor = (key: ThemeColorKey, value: string | null) => {
    const colors = { ...theme.colors };
    if (value === null) delete colors[key];
    else colors[key] = value;
    setTheme({ ...theme, colors });
  };

  const base = store.base("site") as {
    theme?: Theme;
    warnings?: { contrast?: ThemeContrastIssue[] };
  } | null;
  const issues = contrastWarnings(
    theme.colors,
    base ? { colors: base.theme?.colors, contrast: base.warnings?.contrast } : null,
  );

  return (
    <section aria-labelledby="site-screen-title" className="flex flex-col gap-4">
      <ScreenTitle title={TITLE} />
      <SiteDocHistory />
      {!canWrite ? <p className="text-sm text-muted-foreground">{t(SS.readOnly)}</p> : null}
      <div ref={withPreview} className={WITH_PREVIEW}>
        <div className={WITH_PREVIEW_FORM}>
          <ContrastSummary issues={issues} colorLabel={colorLabel} />
          <Section title={t(TH.colors)} description={t(TH.colorsHelp)}>
            {GROUPS.map((g) => (
              <fieldset key={g.label.id} className="flex flex-col gap-3">
                <legend className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  {t(g.label)}
                </legend>
                {g.keys.map((key) => (
                  <ColorRow
                    key={key}
                    name={colorLabel(key)}
                    help={t(COLOR_HELP[key])}
                    value={theme.colors[key] ?? null}
                    fallback={DESIGN_COLORS[key]}
                    disabled={!canWrite}
                    onChange={(v) => setColor(key, v)}
                  >
                    <PairWarnings
                      issues={issues.filter((i) => i.text === key)}
                      colors={theme.colors}
                      colorLabel={colorLabel}
                    />
                  </ColorRow>
                ))}
              </fieldset>
            ))}
          </Section>
          <Section title={t(TH.fonts)} description={t(TH.fontsHelp)}>
            <FontFaces />
            {(["display", "body"] as const).map((role) => {
              const f = fontFields.find((x) => x.name === role)!;
              return (
                <FontChoice
                  key={role}
                  legend={label(f.label)}
                  role={role}
                  options={f.options ?? []}
                  value={theme.fonts[role] ?? null}
                  disabled={!canWrite}
                  onChange={(v) => {
                    const fonts = { ...theme.fonts };
                    if (v === null) delete fonts[role];
                    else fonts[role] = v;
                    setTheme({ ...theme, fonts });
                  }}
                  file={{
                    field: fontFields.find((x) => x.name === `${role}FileId`)!,
                    value: theme.fonts[`${role}FileId`] ?? null,
                    onChange: (id) => {
                      const fonts = { ...theme.fonts };
                      if (id === null) delete fonts[`${role}FileId`];
                      else fonts[`${role}FileId`] = id;
                      setTheme({ ...theme, fonts });
                    },
                  }}
                />
              );
            })}
          </Section>
          <Section title={t(TH.shape)}>
            <Choice
              legend={label(radiusField.label)}
              value={theme.radius ?? ""}
              disabled={!canWrite}
              options={[
                { value: "", label: t(TH.designRadius), sample: <RadiusSample radius="medium" /> },
                ...THEME_RADII.map((r) => ({
                  value: r,
                  label: label(radiusField.options?.find((o) => o.value === r)?.label) || r,
                  sample: <RadiusSample radius={r} />,
                })),
              ]}
              onChange={(v) => {
                const next = { ...theme };
                if (v) next.radius = v as Theme["radius"];
                else delete next.radius;
                setTheme(next);
              }}
            />
            <Choice
              legend={label(motionField.label)}
              help={t(TH.motionHelp)}
              value={theme.motion}
              disabled={!canWrite}
              options={(motionField.options ?? []).map((o) => ({
                value: o.value,
                label: label(o.label),
              }))}
              onChange={(v) => setTheme({ ...theme, motion: v as Theme["motion"] })}
            />
          </Section>
          <Section title={t(TH.designSettings)} description={t(TH.designHelp)}>
            {DESIGN_SETTINGS.map((s) => (
              <DesignSwitch
                key={s.key}
                label={t(s.label)}
                checked={
                  design.settings[s.key] === undefined ? s.default : !!design.settings[s.key]
                }
                disabled={!canWrite}
                onChange={(on) => {
                  const settings = { ...design.settings, [s.key]: on };
                  // The server refuses an unknown key or a value of another type (`400 invalid_body`).
                  if (designSettingsProblems(settings).length) return;
                  actions.updateSite({ design: { ...design, settings } });
                }}
              />
            ))}
          </Section>
        </div>
        <PreviewColumn />
      </div>
    </section>
  );
}

/** The failing pairs, in a polite live region so a change that fixes or breaks one is heard. */
export function ContrastSummary({
  issues,
  colorLabel,
}: {
  issues: ThemeContrastIssue[];
  colorLabel: (k: ThemeColorKey) => string;
}) {
  const t = useT();
  const f = useFormat();
  const min = f.number(MIN_TEXT_CONTRAST);
  return (
    <div role="status" aria-live="polite" data-testid="contrast-summary">
      {issues.length ? (
        <div className="flex gap-3 rounded-lg border border-warning/40 bg-warning-soft p-3 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
          <div className="flex min-w-0 flex-col gap-1">
            <p className="font-medium">{t(TH.contrastTitle, { count: issues.length })}</p>
            <p className="text-muted-foreground">{t(TH.contrastBody, { min })}</p>
            <ul className="mt-1 flex flex-col gap-0.5">
              {issues.map((i) => (
                <li key={`${i.text}-${i.on}`} className="tabular-nums">
                  {t(TH.pair, {
                    text: colorLabel(i.text),
                    on: colorLabel(i.on),
                    ratio: f.number(ratioValue(i.ratio)),
                    min,
                  })}
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Check className="size-4 text-success" aria-hidden="true" />
          {t(TH.contrastOk, { min })}
        </p>
      )}
    </div>
  );
}

/** The pairs a text colour fails, beside it: the two colours as a sample and the ratio in text. */
export function PairWarnings({
  issues,
  colors,
  fallback = DESIGN_COLORS,
  colorLabel,
}: {
  issues: ThemeContrastIssue[];
  colors: Theme["colors"];
  /** What an empty colour shows: the design's own, or the app shell's. */
  fallback?: Record<ThemeColorKey, string>;
  colorLabel: (k: ThemeColorKey) => string;
}) {
  const t = useT();
  const f = useFormat();
  if (!issues.length) return null;
  const color = (k: ThemeColorKey) => colors[k] ?? fallback[k];
  return (
    <ul className="flex flex-col gap-1">
      {issues.map((i) => (
        <li
          key={i.on}
          className="flex items-center gap-2 text-xs text-warning"
          data-testid={`contrast-${i.text}-${i.on}`}
        >
          <span
            aria-hidden="true"
            className="inline-flex h-5 w-7 shrink-0 items-center justify-center rounded border text-[11px] font-semibold"
            style={{ color: color(i.text), background: color(i.on) }}
          >
            {t(TH.sample)}
          </span>
          <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="tabular-nums">
            {t(TH.pair, {
              text: colorLabel(i.text),
              on: colorLabel(i.on),
              ratio: f.number(ratioValue(i.ratio)),
              min: f.number(MIN_TEXT_CONTRAST),
            })}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * One colour token: a swatch that opens the browser's picker, the hex value, and the way back to
 * the design's own (`own` words it for the app). A half-typed hex value stays in the field and
 * never reaches the draft.
 */
export function ColorRow({
  name,
  help,
  value,
  fallback,
  disabled,
  own = TH,
  onChange,
  children,
}: {
  name: string;
  help: string;
  value: string | null;
  fallback: string;
  disabled: boolean;
  own?: { reset: MessageDescriptor; designValue: MessageDescriptor };
  onChange: (v: string | null) => void;
  children?: ReactNode;
}) {
  const t = useT();
  const id = useId();
  const [text, setText] = useState(value ?? "");
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    setText(value ?? "");
    setTouched(false);
  }, [value]);
  const invalid = touched && text !== "" && !HEX_COLOR.test(text);
  const commit = (raw: string) => {
    let next = raw.trim();
    if (next && !next.startsWith("#")) next = `#${next}`;
    setText(next);
    if (next === "") onChange(null);
    else if (HEX_COLOR.test(next)) onChange(next.toLowerCase());
  };
  const swatch = value ?? fallback;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-start gap-3">
        <label
          className={cn(
            "relative size-9 shrink-0 overflow-hidden rounded-md border shadow-sm focus-within:ring-2 focus-within:ring-ring",
            disabled ? "cursor-not-allowed" : "cursor-pointer",
            value === null && "opacity-60",
          )}
          style={{ background: swatch }}
        >
          <span className="sr-only">{t(TH.pick, { color: name })}</span>
          <input
            type="color"
            value={swatch}
            disabled={disabled}
            onChange={(e) => commit(e.target.value)}
            className="absolute inset-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
          />
        </label>
        <div className="min-w-0 flex-1">
          <label htmlFor={id} className="block text-sm font-medium leading-5">
            {name}
          </label>
          <p id={`${id}-help`} className="text-xs text-muted-foreground">
            {help}
          </p>
        </div>
        <div className="flex h-9 shrink-0 items-center gap-1">
          <Input
            id={id}
            value={text}
            placeholder={fallback}
            aria-label={t(TH.hex, { color: name })}
            aria-describedby={`${id}-help${invalid ? ` ${id}-error` : ""}`}
            aria-invalid={invalid || undefined}
            maxLength={7}
            spellCheck={false}
            autoComplete="off"
            disabled={disabled}
            className="w-24 font-mono text-xs"
            onChange={(e) => commit(e.target.value)}
            onBlur={() => setTouched(true)}
          />
          <Button
            variant="ghost"
            size="icon-sm"
            disabled={disabled || value === null}
            aria-label={t(own.reset, { color: name })}
            title={t(own.reset, { color: name })}
            onClick={() => onChange(null)}
          >
            <RotateCcw aria-hidden="true" />
          </Button>
        </div>
      </div>
      {invalid ? (
        <p id={`${id}-error`} role="alert" className="ps-12 text-xs font-medium text-destructive">
          {t(M.color)}
        </p>
      ) : value === null ? (
        <p className="sr-only">{t(own.designValue, { value: fallback })}</p>
      ) : null}
      {children ? <div className="ps-12">{children}</div> : null}
    </div>
  );
}

/** The family a font is previewed under in the admin, apart from the admin's own fonts. */
export const previewFamily = (font: ThemeFont) => `odeon-preview-${font}`;

/** Loads the eight font files of the renderer (copied to the admin's assets) for the previews. */
export function FontFaces() {
  useEffect(() => {
    if (typeof FontFace === "undefined" || !document.fonts) return;
    for (const font of THEME_FONTS) {
      const face = FONTS[font];
      const file = siteAssets.fonts[face.file];
      if (!file) continue;
      const family = previewFamily(font);
      if ([...document.fonts].some((f) => f.family === family)) continue;
      const ff = new FontFace(family, `url(${siteAssets.base}${file})`, { weight: face.weight });
      document.fonts.add(ff);
      void ff.load().catch(() => {});
    }
  }, []);
  return null;
}

/**
 * One role's family as cards, each drawn in its font. The first card is no family: the design's
 * own font on the website, or what `none` says (the app's system font).
 */
export function FontChoice({
  legend,
  role,
  options,
  value,
  disabled,
  none,
  onChange,
  file,
}: {
  legend: string;
  role: "display" | "body";
  options: { value: string; label: FieldDesc["label"] }[];
  value: ThemeFont | null;
  disabled: boolean;
  /** The card of no family: its name, and the stack it is drawn in. Absent: the design's font. */
  none?: { name: string; fontFamily: string };
  onChange: (v: ThemeFont | null) => void;
  /** The role's own font file, under the cards: the field, its media id, and its change. */
  file: { field: FieldDesc; value: string | null; onChange: (id: string | null) => void };
}) {
  const t = useT();
  const label = useLabel();
  const name = useId();
  const media = useLookup("media");
  const own = file.value ? (media.byId.get(file.value) as OwnFontMedia | undefined) : undefined;
  // The admin loads fonts from its own origin only: the file's path, as its images.
  const fontUrl = own && isFontFile(own) && own.url ? ownUrl(own.url) : undefined;
  const designFont = DESIGN_FONTS[role];
  const designLabel = label(options.find((o) => o.value === designFont)?.label) || designFont;
  const stack = (font: ThemeFont) => `'${previewFamily(font)}', ${FONTS[font].stack}`;
  const cards: { value: ThemeFont | null; fontFamily: string; name: string; title: string }[] = [
    none
      ? { value: null, fontFamily: none.fontFamily, name: none.name, title: none.name }
      : {
          value: null,
          fontFamily: stack(designFont),
          name: designLabel,
          title: t(TH.designFont, { font: designLabel }),
        },
    ...options.map((o) => ({
      value: o.value as ThemeFont,
      fontFamily: stack(o.value as ThemeFont),
      name: label(o.label),
      title: label(o.label),
    })),
  ];
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium">{legend}</legend>
      {/* Two columns: the form column is at most 28rem beside the preview, and a third column cut
          the fonts' names. */}
      <div className="grid grid-cols-2 gap-2">
        {cards.map((c) => {
          // The role's own file draws it: no card of the list does.
          const checked = !file.value && value === c.value;
          return (
            <label
              key={c.value ?? "design"}
              className={cn(
                "relative flex min-w-0 cursor-pointer flex-col gap-0.5 rounded-md border bg-surface px-2.5 py-2 text-start hover:bg-muted has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                checked && "border-primary ring-1 ring-primary",
                disabled && "cursor-not-allowed opacity-60",
                c.value === null && "col-span-2",
              )}
            >
              <input
                type="radio"
                name={name}
                className="sr-only"
                checked={checked}
                disabled={disabled}
                onChange={() => onChange(c.value)}
              />
              <span
                aria-hidden="true"
                className="truncate text-base leading-tight"
                style={{ fontFamily: c.fontFamily }}
              >
                {role === "display" ? c.name : t(TH.fontSample)}
              </span>
              {role === "body" || (c.value === null && !none) ? (
                <span className="truncate text-xs text-muted-foreground">{c.title}</span>
              ) : (
                <span className="sr-only">{c.title}</span>
              )}
            </label>
          );
        })}
      </div>
      <EditorFieldRow
        field={file.field}
        value={file.value ?? undefined}
        disabled={disabled}
        onChange={(v) => file.onChange(typeof v === "string" && v ? v : null)}
      />
      {fontUrl ? (
        <p
          className="truncate rounded-md border border-primary bg-surface px-2.5 py-2 text-base leading-tight ring-1 ring-primary"
          style={{ fontFamily: `'${ownFontFamily(fontUrl)}', ${FONTS[value ?? designFont].stack}` }}
          data-testid={`font-file-sample-${role}`}
        >
          <OwnFontFace url={fontUrl} />
          {t(TH.fontSample)}
        </p>
      ) : null}
    </fieldset>
  );
}

/** A media item as a font file is read from it. */
interface OwnFontMedia {
  contentType?: string;
  url?: string;
}

const isFontFile = (m: OwnFontMedia): boolean =>
  (THEME_FONT_FILE_TYPES as readonly string[]).includes(m.contentType ?? "");

/** The family a theme's own font file is drawn under in the admin, by its address. */
export const ownFontFamily = (url: string) => `odeon-own-${url.replace(/[^A-Za-z0-9]+/g, "-")}`;

/** Loads a theme's own font file for the admin's own pages: every weight is the file's. */
export function OwnFontFace({ url }: { url: string }) {
  useEffect(() => {
    if (typeof FontFace === "undefined" || !document.fonts) return;
    const family = ownFontFamily(url);
    if ([...document.fonts].some((f) => f.family === family)) return;
    const face = new FontFace(family, `url(${JSON.stringify(url)})`, { weight: "1 1000" });
    document.fonts.add(face);
    void face.load().catch(() => {});
  }, [url]);
  return null;
}

export function RadiusSample({ radius }: { radius: string }) {
  const r = { none: "0", small: "3px", medium: "8px", large: "16px" }[radius] ?? "8px";
  return (
    <span
      aria-hidden="true"
      className="size-5 border-2 border-foreground/60 bg-muted"
      style={{ borderStartStartRadius: r }}
    />
  );
}

/** A small set of options as radio buttons: corners and motion. */
export function Choice({
  legend,
  help,
  value,
  options,
  disabled,
  onChange,
}: {
  legend: string;
  help?: string;
  value: string;
  options: { value: string; label: string; sample?: ReactNode }[];
  disabled: boolean;
  onChange: (v: string) => void;
}) {
  const name = useId();
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium">{legend}</legend>
      {help ? <p className="-mt-1 text-xs text-muted-foreground">{help}</p> : null}
      <div
        className={
          options.some((o) => o.sample)
            ? "grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-2"
            : "flex flex-wrap gap-2"
        }
      >
        {options.map((o) => (
          <label
            key={o.value}
            className={cn(
              "inline-flex h-9 min-w-0 cursor-pointer items-center gap-2 rounded-md border bg-surface px-3 text-sm hover:bg-muted has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
              value === o.value && "border-primary font-medium ring-1 ring-primary",
              disabled && "cursor-not-allowed opacity-60",
            )}
          >
            <input
              type="radio"
              name={name}
              className="sr-only"
              checked={value === o.value}
              disabled={disabled}
              onChange={() => onChange(o.value)}
            />
            {o.sample}
            <span className="truncate">{o.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function DesignSwitch({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled: boolean;
  onChange: (on: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-center gap-3">
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} />
      <label htmlFor={id} className="min-w-0 text-sm font-medium">
        {label}
      </label>
    </div>
  );
}

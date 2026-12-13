/**
 * The app's design: its name and icon, the launch screen (a switch, then a PNG image on a
 * background, shown while the app starts, with a small picture of it), then the theme: one palette (the
 * site's ten colour tokens), which a light or a dark preset fills to start from, the fonts (for
 * headings and for text, a family of the site's list or a font file of the media library, else
 * the system font in one of its designs), corners, density and motion. Every valid change goes to the draft at once, so the phone
 * beside the form follows it. Contrast is checked on every change, as the server does, and a
 * failing pair is shown in text beside the colour: a warning, never a block.
 */
import { msg } from "@openodeon/i18n";
import {
  App,
  APP_COLOR_PRESETS,
  APP_SHELL_COLORS,
  appThemeSchema,
  canonicalJson,
  THEME_RADII,
  type AppColorPreset,
  type AppTheme,
  type ThemeColorKey,
  type ThemeFonts,
  type ThemeContrastIssue,
} from "@openodeon/schema";
import { Button, cn, Switch } from "@openodeon/ui";
import { useId, useMemo } from "react";
import { EditorFieldRow } from "../../editor/widgets/field-row.tsx";
import { describeEntity, describeZodField } from "../../forms/describe.ts";
import { validateEntity } from "../../forms/validate.ts";
import { useLabel } from "../../forms/widget.ts";
import { useT } from "../../i18n/i18n.tsx";
import { useLookup } from "../../content/context.tsx";
import { previewSource } from "../../media/variants.ts";
import { contrastWarnings } from "../../site/settings/contrast.ts";
import { Section, TranslatableText } from "../../site/settings/shared.tsx";
import {
  Choice,
  COLOR_HELP,
  ColorRow,
  ContrastSummary,
  FontChoice,
  FontFaces,
  GROUPS,
  PairWarnings,
  RadiusSample,
  TH,
} from "../../site/settings/theme.tsx";
import { useAppActions, useAppDraft, useAppStore, useOpenApp } from "../draft/context.tsx";
import { useAppAccess } from "../shell/access.ts";
import {
  AppFieldProvider,
  AppScreenHeader,
  AppScreenIntro,
  PhoneColumn,
  usePhoneBeside,
  useWithPhone,
  WITH_PHONE,
  WITH_PHONE_FORM,
} from "../shell/shared.tsx";

const TITLE = msg("admin.app.theme.title", "Design");

export const AT = {
  identity: msg("admin.app.theme.identity", "Name and icon"),
  identityHelp: msg(
    "admin.app.theme.identity_help",
    "The name in the stores and on the home screen belongs to the build.",
  ),
  launch: msg("admin.app.theme.launch", "Launch screen"),
  launchHelp: msg(
    "admin.app.theme.launch_help",
    "What the app shows while it starts: the image, centred on the background. openodeon Go shows it when it opens the draft, and again from its menu. An installed app keeps the one it was built with.",
  ),
  launchPreview: msg("admin.app.theme.launch_preview", "The launch screen on a phone"),
  colors: msg("admin.app.theme.colors", "Colors"),
  colorsHelp: msg(
    "admin.app.theme.colors_help",
    "One palette, the same on every phone whatever its light or dark mode. An empty color keeps the app's own, shown faded.",
  ),
  presets: msg("admin.app.theme.presets", "Start from"),
  presetsHelp: msg(
    "admin.app.theme.presets_help",
    "A preset fills all ten colors. Change any of them afterwards.",
  ),
  presetLight: msg("admin.app.theme.preset.light", "Light"),
  presetDark: msg("admin.app.theme.preset.dark", "Dark"),
  launchOwn: {
    reset: msg("admin.app.theme.launch_reset", "Use the theme's background"),
    designValue: msg("admin.app.theme.launch_own_value", "The theme's background: {value}"),
  },
  reset: msg("admin.app.theme.reset", "Use the app's own {color}"),
  designValue: msg("admin.app.theme.own_value", "The app's own: {value}"),
  look: msg("admin.app.theme.look", "Shape and motion"),
  densityHelp: msg("admin.app.theme.density_help", "How much room lists and cards take."),
  fonts: msg("admin.app.theme.fonts", "Fonts"),
  fontsHelp: msg(
    "admin.app.theme.fonts_help",
    "A font of the website's list, which every app carries, or a file of your own, which each phone downloads once and keeps. Headings are the titles of screens and sections; text is everything else.",
  ),
  systemFont: msg("admin.app.theme.font.system", "The phone's own font"),
  fontDesignHelp: msg(
    "admin.app.theme.font_design_help",
    "The design of the phone's own font, where no font is chosen above.",
  ),
  readOnly: msg("admin.app.theme.read_only", "Your role can read the app but not change it."),
};

const PRESETS: { id: AppColorPreset; label: typeof AT.presetLight }[] = [
  { id: "light", label: AT.presetLight },
  { id: "dark", label: AT.presetDark },
];

const FONT_SAMPLE: Record<AppTheme["fontDesign"], string> = {
  default: "system-ui,-apple-system,'Segoe UI',Roboto,sans-serif",
  rounded: "ui-rounded,'SF Pro Rounded',system-ui,sans-serif",
  serif: "ui-serif,Georgia,serif",
  monospaced: "ui-monospace,Menlo,Consolas,monospace",
};

const APP_FIELDS = describeEntity(App.schema);
const NAME_FIELD = APP_FIELDS.find((f) => f.name === "name")!;
const ICON_FIELD = APP_FIELDS.find((f) => f.name === "iconId")!;
const SPLASH_FIELD = APP_FIELDS.find((f) => f.name === "splashId")!;
const SPLASH_COLOR_FIELD = APP_FIELDS.find((f) => f.name === "splashColor")!;
const SPLASH_ENABLED_FIELD = APP_FIELDS.find((f) => f.name === "splashEnabled")!;

/**
 * The launch screen as the apps draw it: the image inside a centred square about a third of a
 * phone's width (136 points), on the launch background, else on the theme's.
 */
function LaunchPreview({ imageId, color }: { imageId: string | undefined; color: string }) {
  const t = useT();
  const media = useLookup("media");
  const item = imageId ? media.byId.get(imageId) : undefined;
  const src = item ? previewSource(item, 96) : null;
  return (
    <div
      role="img"
      aria-label={t(AT.launchPreview)}
      data-testid="launch-preview"
      className="flex aspect-[9/19.5] w-28 shrink-0 items-center justify-center self-center overflow-hidden rounded-2xl border shadow-sm"
      style={{ background: color }}
    >
      {src ? (
        <img src={src} alt="" className="aspect-square w-[34%] object-contain" decoding="async" />
      ) : null}
    </div>
  );
}

export function AppThemeScreen() {
  const t = useT();
  const label = useLabel();
  const beside = usePhoneBeside();
  const withPreview = useWithPhone();
  const app = useAppDraft();
  const texts = app.name ? [app.name] : [];
  const store = useAppStore();
  const actions = useAppActions();
  const access = useAppAccess();
  const disabled = access !== "edit";
  useOpenApp();
  const theme = app.theme;
  const shape = appThemeSchema.shape;
  const fields = useMemo(
    () => ({
      colors: describeZodField("colors", shape.colors)?.fields ?? [],
      radius: describeZodField("radius", shape.radius)!,
      density: describeZodField("density", shape.density)!,
      fonts: describeZodField("fonts", shape.fonts)?.fields ?? [],
      fontDesign: describeZodField("fontDesign", shape.fontDesign)!,
      motion: describeZodField("motion", shape.motion)!,
    }),
    [shape],
  );
  const colorLabel = (key: ThemeColorKey) =>
    label(fields.colors.find((f) => f.name === key)?.label) || key;
  const options = (f: (typeof fields)["density"]) =>
    (f.options ?? []).map((o) => ({ value: o.value, label: label(o.label) }));

  const setTheme = (next: AppTheme) => {
    // The schema holds every value the controls offer; one it refuses never reaches the draft.
    if (appThemeSchema.safeParse(next).success) actions.update({ theme: next });
  };
  const setColor = (key: ThemeColorKey, value: string | null) => {
    const colors = { ...theme.colors };
    if (value === null) delete colors[key];
    else colors[key] = value;
    setTheme({ ...theme, colors });
  };
  const setFont = <K extends keyof ThemeFonts>(key: K, value: ThemeFonts[K] | null) => {
    const fonts: ThemeFonts = { ...theme.fonts };
    if (value === null || value === undefined) delete fonts[key];
    else fonts[key] = value;
    const next = { ...theme };
    // No font at all is no `fonts`, as a theme that never named one.
    if (Object.keys(fonts).length) next.fonts = fonts;
    else delete next.fonts;
    setTheme(next);
  };
  // A role is the phone's own font while it has neither a family nor a file.
  const drawn = (role: "display" | "body") =>
    !!theme.fonts?.[role] || !!theme.fonts?.[`${role}FileId`];
  const launchFallback = theme.colors.background ?? APP_SHELL_COLORS.background;
  const launchOn = app.splashEnabled !== false;
  const launchSwitch = useId();
  const current = canonicalJson(theme.colors);
  const base = store.base("app") as {
    theme?: AppTheme;
    warnings?: { contrast?: ThemeContrastIssue[] };
  } | null;
  // The server checks the palette as written, so an empty colour's pairs are skipped here too.
  const issues = contrastWarnings(
    theme.colors,
    base ? { colors: base.theme?.colors, contrast: base.warnings?.contrast } : null,
    {},
  );

  return (
    <AppFieldProvider>
      <section aria-labelledby="site-screen-title" className="flex flex-col gap-3">
        <AppScreenHeader title={TITLE} texts={texts} locale={!beside} />
        <div ref={withPreview} className={WITH_PHONE}>
          <div className={WITH_PHONE_FORM}>
            {disabled ? <AppScreenIntro>{t(AT.readOnly)}</AppScreenIntro> : null}
            <Section title={t(AT.identity)} description={t(AT.identityHelp)}>
              <TranslatableText
                field={NAME_FIELD}
                value={app.name}
                check={(v) =>
                  validateEntity(App.schema, "App", [NAME_FIELD], { ...app, name: v }).name
                }
                onChange={(v) => {
                  const value = v as Record<string, string> | undefined;
                  actions.update({ name: value && Object.keys(value).length ? value : null });
                }}
              />
              <div className="sm:max-w-[calc(50%-0.5rem)]">
                <EditorFieldRow
                  field={ICON_FIELD}
                  value={app.iconId}
                  disabled={disabled}
                  onChange={(v) => actions.update({ iconId: v ?? null })}
                />
              </div>
            </Section>
            <Section title={t(AT.launch)} description={t(AT.launchHelp)}>
              <div className="flex items-start gap-3 rounded-md border p-3">
                <Switch
                  id={launchSwitch}
                  checked={launchOn}
                  disabled={disabled}
                  onCheckedChange={(on) => actions.update({ splashEnabled: on ? null : false })}
                  className="mt-0.5"
                />
                <div className="text-sm">
                  <label htmlFor={launchSwitch} className="block font-medium">
                    {label(SPLASH_ENABLED_FIELD.label)}
                  </label>
                  <p className="text-muted-foreground">{label(SPLASH_ENABLED_FIELD.help)}</p>
                </div>
              </div>
              <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
                {/* Off: the image and the background are kept, and neither is used. */}
                <div
                  className={cn("flex min-w-0 flex-1 flex-col gap-5", !launchOn && "opacity-60")}
                >
                  <EditorFieldRow
                    field={SPLASH_FIELD}
                    value={app.splashId}
                    disabled={disabled || !launchOn}
                    onChange={(v) => actions.update({ splashId: v ?? null })}
                  />
                  <ColorRow
                    name={label(SPLASH_COLOR_FIELD.label)}
                    help={label(SPLASH_COLOR_FIELD.help)}
                    value={app.splashColor ?? null}
                    fallback={launchFallback}
                    disabled={disabled || !launchOn}
                    own={AT.launchOwn}
                    onChange={(v) => actions.update({ splashColor: v })}
                  />
                </div>
                <LaunchPreview
                  imageId={launchOn ? app.splashId : undefined}
                  color={(launchOn ? app.splashColor : undefined) ?? launchFallback}
                />
              </div>
            </Section>
            <ContrastSummary issues={issues} colorLabel={colorLabel} />
            <Section title={t(AT.colors)} description={t(AT.colorsHelp)}>
              <div
                role="group"
                aria-label={t(AT.presets)}
                className="flex flex-wrap items-center gap-2"
              >
                <span className="text-sm font-medium">{t(AT.presets)}</span>
                {PRESETS.map((p) => {
                  const colors = APP_COLOR_PRESETS[p.id];
                  return (
                    <Button
                      key={p.id}
                      variant="outline"
                      size="sm"
                      disabled={disabled}
                      aria-pressed={current === canonicalJson(colors)}
                      data-testid={`app-preset-${p.id}`}
                      onClick={() => setTheme({ ...theme, colors: { ...colors } })}
                    >
                      <span
                        aria-hidden="true"
                        className="flex h-4 w-7 items-center justify-center rounded-sm border text-[10px] leading-none font-semibold"
                        style={{
                          background: colors.background,
                          color: colors.text,
                          borderColor: colors.border,
                        }}
                      >
                        {t(TH.sample)}
                      </span>
                      {t(p.label)}
                    </Button>
                  );
                })}
                <p className="basis-full text-xs text-muted-foreground">{t(AT.presetsHelp)}</p>
              </div>
              {GROUPS.map((g) => (
                <fieldset key={g.label.id} className="flex flex-col gap-3">
                  <legend className="mb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                    {t(g.label)}
                  </legend>
                  {g.keys.map((key) => (
                    <ColorRow
                      key={key}
                      name={colorLabel(key)}
                      help={t(COLOR_HELP[key])}
                      value={theme.colors[key] ?? null}
                      fallback={APP_SHELL_COLORS[key]}
                      disabled={disabled}
                      own={AT}
                      onChange={(v) => setColor(key, v)}
                    >
                      <PairWarnings
                        issues={issues.filter((i) => i.text === key)}
                        colors={theme.colors}
                        fallback={APP_SHELL_COLORS}
                        colorLabel={colorLabel}
                      />
                    </ColorRow>
                  ))}
                </fieldset>
              ))}
            </Section>
            <Section title={t(AT.fonts)} description={t(AT.fontsHelp)}>
              <FontFaces />
              {(["display", "body"] as const).map((role) => {
                const f = fields.fonts.find((x) => x.name === role)!;
                return (
                  <FontChoice
                    key={role}
                    legend={label(f.label)}
                    role={role}
                    options={f.options ?? []}
                    value={theme.fonts?.[role] ?? null}
                    disabled={disabled}
                    none={{ name: t(AT.systemFont), fontFamily: FONT_SAMPLE[theme.fontDesign] }}
                    onChange={(v) => setFont(role, v)}
                    file={{
                      field: fields.fonts.find((x) => x.name === `${role}FileId`)!,
                      value: theme.fonts?.[`${role}FileId`] ?? null,
                      onChange: (id) => setFont(`${role}FileId`, id),
                    }}
                  />
                );
              })}
              {drawn("display") && drawn("body") ? null : (
                <Choice
                  legend={label(fields.fontDesign.label)}
                  help={t(AT.fontDesignHelp)}
                  value={theme.fontDesign}
                  disabled={disabled}
                  options={options(fields.fontDesign).map((o) => ({
                    ...o,
                    sample: (
                      <span
                        aria-hidden="true"
                        className="text-base leading-none"
                        style={{ fontFamily: FONT_SAMPLE[o.value as AppTheme["fontDesign"]] }}
                      >
                        {t(TH.sample)}
                      </span>
                    ),
                  }))}
                  onChange={(v) => setTheme({ ...theme, fontDesign: v as AppTheme["fontDesign"] })}
                />
              )}
            </Section>
            <Section title={t(AT.look)}>
              <Choice
                legend={label(fields.radius.label)}
                value={theme.radius ?? ""}
                disabled={disabled}
                options={[
                  {
                    value: "",
                    label: t(TH.designRadius),
                    sample: <RadiusSample radius="medium" />,
                  },
                  ...THEME_RADII.map((r) => ({
                    value: r,
                    label: label(fields.radius.options?.find((o) => o.value === r)?.label) || r,
                    sample: <RadiusSample radius={r} />,
                  })),
                ]}
                onChange={(v) => {
                  const next = { ...theme };
                  if (v) next.radius = v as AppTheme["radius"];
                  else delete next.radius;
                  setTheme(next);
                }}
              />
              <Choice
                legend={label(fields.density.label)}
                help={t(AT.densityHelp)}
                value={theme.density}
                disabled={disabled}
                options={options(fields.density)}
                onChange={(v) => setTheme({ ...theme, density: v as AppTheme["density"] })}
              />
              <Choice
                legend={label(fields.motion.label)}
                help={t(TH.motionHelp)}
                value={theme.motion}
                disabled={disabled}
                options={options(fields.motion)}
                onChange={(v) => setTheme({ ...theme, motion: v as AppTheme["motion"] })}
              />
            </Section>
          </div>
          <PhoneColumn {...(beside ? { texts } : {})} />
        </div>
      </section>
    </AppFieldProvider>
  );
}

/**
 * The app document: one per event. Screens with their blocks, the tab bar, the home
 * screen, the theme and what the app shows of itself, with translations inline. It is drafted,
 * then frozen with the app catalog's string overrides into an `AppVersionBody` at publish, on its
 * own and independently of the website. The operational controls (`AppControls`) sit beside it,
 * are not versioned and take effect when written.
 */
import { z } from "zod";
import { itemId } from "./blocks/shared.ts";
import { BLOCK_ID } from "./blocks/define.ts";
import { blockRegistry } from "./blocks/index.ts";
import { hexColor, text, uuid } from "./common.ts";
import {
  themeContrastIssues,
  themeColorsSchema,
  themeFontsSchema,
  themeMotionField,
  themeRadiusField,
} from "./theme.ts";
import type { ThemeColorKey, ThemeContrastIssue } from "./theme.ts";
import { defineEntity } from "./entity.ts";
import { field, named } from "./fields.ts";
import { msg } from "./i18n.ts";
import { appMeasurementSchema } from "./insights.ts";
import { translatable } from "./locale.ts";
import { overridesByLocale } from "./site.ts";

export const APP_SCREENS_MAX = 30;
export const APP_TABS_MAX = 5;
export const APP_MORE_MAX = 20;
export const KILL_SWITCHES_MAX = 100;

/** A screen's id: unique in its document. */
export const SCREEN_ID = BLOCK_ID;
const screenId = z.string().regex(SCREEN_ID);

/**
 * The icons a tab can show: a fixed set that SF Symbols and Material Icons both cover. The shells
 * map each name: `AppIcon.systemImage` in the iOS `ThemeEngine.swift`, `iconFor` in the Android
 * `blocks/Components.kt`. An unknown one shows a generic icon.
 */
export const APP_ICONS = [
  "home",
  "calendar",
  "clock",
  "music",
  "microphone",
  "people",
  "star",
  "heart",
  "map",
  "pin",
  "news",
  "info",
  "question",
  "ticket",
  "search",
  "bell",
  "food",
  "shop",
  "accessibility",
  "more",
] as const;
export type AppIcon = (typeof APP_ICONS)[number];
export const appIconSchema = named("AppIcon", z.enum(APP_ICONS));

const ICON_OPTIONS = [
  { value: "home", label: msg("enum.AppIcon.home", "Home") },
  { value: "calendar", label: msg("enum.AppIcon.calendar", "Calendar") },
  { value: "clock", label: msg("enum.AppIcon.clock", "Clock") },
  { value: "music", label: msg("enum.AppIcon.music", "Music") },
  { value: "microphone", label: msg("enum.AppIcon.microphone", "Microphone") },
  { value: "people", label: msg("enum.AppIcon.people", "People") },
  { value: "star", label: msg("enum.AppIcon.star", "Star") },
  { value: "heart", label: msg("enum.AppIcon.heart", "Heart") },
  { value: "map", label: msg("enum.AppIcon.map", "Map") },
  { value: "pin", label: msg("enum.AppIcon.pin", "Pin") },
  { value: "news", label: msg("enum.AppIcon.news", "News") },
  { value: "info", label: msg("enum.AppIcon.info", "Information") },
  { value: "question", label: msg("enum.AppIcon.question", "Question") },
  { value: "ticket", label: msg("enum.AppIcon.ticket", "Ticket") },
  { value: "search", label: msg("enum.AppIcon.search", "Search") },
  { value: "bell", label: msg("enum.AppIcon.bell", "Bell") },
  { value: "food", label: msg("enum.AppIcon.food", "Food") },
  { value: "shop", label: msg("enum.AppIcon.shop", "Shop") },
  { value: "accessibility", label: msg("enum.AppIcon.accessibility", "Accessibility") },
  { value: "more", label: msg("enum.AppIcon.more", "More") },
] as const;

/** A kill switch turns a block type off on phones: `block:<name>@<major>`. */
export const KILL_SWITCH = /^block:[a-z][A-Za-z0-9]*@[1-9][0-9]{0,5}$/;
export const killSwitchSchema = z.string().regex(KILL_SWITCH);

/** The block types a set of kill switches turns off. */
export function killedBlockTypes(switches: readonly string[]): string[] {
  return switches.filter((s) => s.startsWith("block:")).map((s) => s.slice("block:".length));
}

export const appScreenSchema = named(
  "AppScreen",
  z.object({
    id: field(screenId, { kind: "id", label: msg("field.appScreen.id.label", "Screen id") }),
    title: field(translatable(text), {
      kind: "text",
      label: msg("field.appScreen.title.label", "Title"),
    }),
    blocks: field(blockRegistry.pageBlocksSchema("app"), {
      kind: "blocks",
      label: msg("field.appScreen.blocks.label", "Blocks"),
    }),
  }),
);
export type AppScreen = z.infer<typeof appScreenSchema>;

/** An entry of the tab bar or of the More tab: a screen, with an icon and an optional label. */
export const appTabSchema = named(
  "AppTab",
  z.object({
    id: itemId,
    screenId: field(screenId, {
      kind: "id",
      label: msg("field.appTab.screenId.label", "Screen"),
    }),
    label: field(translatable(text).optional(), {
      kind: "text",
      label: msg("field.appTab.label.label", "Label"),
      help: msg("field.appTab.label.help", "Leave empty to use the screen's title."),
    }),
    icon: field(appIconSchema, {
      kind: "enum",
      label: msg("field.appTab.icon.label", "Icon"),
      options: ICON_OPTIONS,
    }),
  }),
);
export type AppTab = z.infer<typeof appTabSchema>;

export const APP_DENSITIES = ["compact", "regular", "comfortable"] as const;
export const APP_FONT_DESIGNS = ["default", "rounded", "serif", "monospaced"] as const;

/**
 * The app's theme: the site's colour tokens as one palette, the same on every phone whatever its
 * light or dark mode, and what native layouts need. An absent colour keeps the shell's own
 * (`APP_SHELL_COLORS`). `fonts` is the site's: families of the list (`THEME_FONTS`), which every
 * build of the apps carries as files (`apps/fonts`), or a font file of the media library, which
 * an app downloads once and keeps. `display` draws the titles, `body` everything else. A role
 * without a font is drawn in the system font, of which `fontDesign` is a design both platforms
 * have.
 */
export const appThemeSchema = named(
  "AppTheme",
  z.object({
    colors: field(themeColorsSchema, {
      kind: "object",
      label: msg("field.appTheme.colors.label", "Colors"),
    }),
    radius: themeRadiusField(),
    density: field(named("AppDensity", z.enum(APP_DENSITIES)), {
      kind: "enum",
      label: msg("field.appTheme.density.label", "Density"),
      options: [
        { value: "compact", label: msg("enum.AppDensity.compact", "Compact") },
        { value: "regular", label: msg("enum.AppDensity.regular", "Regular") },
        { value: "comfortable", label: msg("enum.AppDensity.comfortable", "Comfortable") },
      ],
    }),
    fonts: field(themeFontsSchema.optional(), {
      kind: "object",
      label: msg("field.theme.fonts.label", "Fonts"),
    }),
    fontDesign: field(named("AppFontDesign", z.enum(APP_FONT_DESIGNS)), {
      kind: "enum",
      label: msg("field.appTheme.fontDesign.label", "Font style"),
      options: [
        { value: "default", label: msg("enum.AppFontDesign.default", "Default") },
        { value: "rounded", label: msg("enum.AppFontDesign.rounded", "Rounded") },
        { value: "serif", label: msg("enum.AppFontDesign.serif", "Serif") },
        { value: "monospaced", label: msg("enum.AppFontDesign.monospaced", "Monospaced") },
      ],
    }),
    motion: themeMotionField(),
  }),
);
export type AppTheme = z.infer<typeof appThemeSchema>;

/** The palettes an organizer starts the app's colours from: all ten tokens, every pair at 4.5:1. */
export const APP_COLOR_PRESETS = {
  light: {
    background: "#ffffff",
    surface: "#f4f4f5",
    surfaceRaised: "#ffffff",
    border: "#e4e4e7",
    text: "#18181b",
    muted: "#52525b",
    primary: "#4f46e5",
    onPrimary: "#ffffff",
    accent: "#4338ca",
    onAccent: "#ffffff",
  },
  dark: {
    background: "#09090b",
    surface: "#18181b",
    surfaceRaised: "#27272a",
    border: "#3f3f46",
    text: "#fafafa",
    muted: "#a1a1aa",
    primary: "#818cf8",
    onPrimary: "#1e1b4b",
    accent: "#a5b4fc",
    onAccent: "#1e1b4b",
  },
} as const satisfies Record<string, Record<ThemeColorKey, string>>;
export type AppColorPreset = keyof typeof APP_COLOR_PRESETS;

/** The colours a shell draws with where the theme sets none: the light preset. */
export const APP_SHELL_COLORS: Record<ThemeColorKey, string> = APP_COLOR_PRESETS.light;

/** The text pairs of the app's palette under 4.5:1, as the site theme checks them. A warning. */
export function appContrastIssues(
  theme: Pick<AppTheme, "colors">,
  fallback: Partial<Record<ThemeColorKey, string>> = {},
): ThemeContrastIssue[] {
  return themeContrastIssues(theme.colors, fallback);
}

const uniqueIds = (items: { id: string }[]) =>
  new Set(items.map((i) => i.id)).size === items.length;

type AppShape = {
  homeScreenId: string;
  screens: { id: string }[];
  tabs: { id: string; screenId: string }[];
  more: { id: string; screenId: string }[];
};
const screenIds = (d: AppShape) => new Set(d.screens.map((s) => s.id));

export const App = defineEntity({
  name: "App",
  schemaVersion: 1,
  shape: {
    name: field(translatable(text).optional(), {
      kind: "text",
      label: msg("field.app.name.label", "App name"),
      help: msg(
        "field.app.name.help",
        "Shown inside the app. The store name belongs to the build.",
      ),
    }),
    iconId: field(uuid.optional(), {
      kind: "media",
      label: msg("field.app.iconId.label", "Icon"),
      help: msg("field.app.iconId.help", "A PNG file: a build takes no other type."),
      image: { width: 1024, height: 1024 },
    }),
    // Absent means on. Off: the snapshot and a build carry neither the launch image nor its
    // background, which the document keeps.
    splashEnabled: field(z.boolean().optional(), {
      kind: "boolean",
      label: msg("field.app.splashEnabled.label", "Show a launch screen"),
      help: msg(
        "field.app.splashEnabled.help",
        "Off: the app starts on the theme's background, with no image.",
      ),
    }),
    splashId: field(uuid.optional(), {
      kind: "media",
      label: msg("field.app.splashId.label", "Launch image"),
      help: msg(
        "field.app.splashId.help",
        "Shown centred while the app starts. A PNG file: a build takes no other type.",
      ),
      image: { width: 1024, height: 1024 },
      accept: ["image/png"],
    }),
    // Absent: the theme's background.
    splashColor: field(hexColor.optional(), {
      kind: "color",
      label: msg("field.app.splashColor.label", "Launch background"),
      help: msg("field.app.splashColor.help", "The color behind the launch image."),
    }),
    homeScreenId: field(screenId, {
      kind: "id",
      label: msg("field.app.homeScreenId.label", "Home screen"),
    }),
    // Screens sit in the document, where the site keeps pages as rows: they are few and small,
    // and none has a slug or a feed. One document means one `If-Match` and one row lock.
    screens: field(z.array(appScreenSchema).min(1).max(APP_SCREENS_MAX).refine(uniqueIds), {
      kind: "list",
      itemKind: "object",
      label: msg("field.app.screens.label", "Screens"),
    }),
    tabs: field(z.array(appTabSchema).min(1).max(APP_TABS_MAX), {
      kind: "list",
      itemKind: "object",
      label: msg("field.app.tabs.label", "Tab bar"),
    }),
    more: field(z.array(appTabSchema).max(APP_MORE_MAX), {
      kind: "list",
      itemKind: "object",
      label: msg("field.app.more.label", "More"),
      help: msg("field.app.more.help", "Screens listed under a More tab after the others."),
    }),
    theme: field(appThemeSchema, {
      kind: "object",
      label: msg("field.app.theme.label", "Theme"),
    }),
    // The app's usage statistics. Absent means `APP_MEASUREMENT_DEFAULT` (`choice`).
    measurement: field(appMeasurementSchema.optional(), {
      kind: "enum",
      label: msg("field.app.measurement.label", "Usage statistics"),
      options: [
        {
          value: "choice",
          label: msg("enum.AppMeasurement.choice", "Counted, people can opt out"),
        },
        { value: "always", label: msg("enum.AppMeasurement.always", "Always counted") },
        { value: "ask", label: msg("enum.AppMeasurement.ask", "Counted after people agree") },
        { value: "off", label: msg("enum.AppMeasurement.off", "Not counted") },
      ],
    }),
  },
  refine: [
    { path: "homeScreenId", check: (d) => screenIds(d).has(d.homeScreenId) },
    {
      path: "tabs",
      check: (d) => {
        const ids = screenIds(d);
        const entries = [...d.tabs, ...d.more];
        return (
          entries.every((t) => ids.has(t.screenId)) &&
          uniqueIds(entries) &&
          new Set(entries.map((t) => t.screenId)).size === entries.length
        );
      },
    },
  ],
});
export type App = z.infer<typeof App.schema>;

const platformBuilds = (label: ReturnType<typeof msg>) =>
  field(
    named(
      "AppPlatformBuilds",
      z.object({
        ios: field(z.int().min(0).optional(), {
          kind: "number",
          label: msg("field.appPlatformBuilds.ios.label", "iOS"),
          min: 0,
        }),
        android: field(z.int().min(0).optional(), {
          kind: "number",
          label: msg("field.appPlatformBuilds.android.label", "Android"),
          min: 0,
        }),
      }),
    ),
    { kind: "object", label },
  );

/** Platforms the build controls name, as `X-Odeon-Client` spells them. */
export const APP_PLATFORMS = ["ios", "android"] as const;
export type AppPlatform = (typeof APP_PLATFORMS)[number];

/**
 * Whether the app asks for the notification permission when it starts, on top of the moments it
 * asks at by itself (the first favorite, the first ticket):
 *
 * - `off`: only at those moments;
 * - `first`: also once, at the first launch;
 * - `every`: at every launch until notifications are on.
 *
 * The question is the app's own sheet and can always be put off: neither platform lets an app
 * show the system's prompt again once it was refused, and Apple refuses an app that requires
 * notifications.
 */
export const APP_NOTIFICATIONS_AT_LAUNCH = ["off", "first", "every"] as const;
export type AppNotificationsAtLaunch = (typeof APP_NOTIFICATIONS_AT_LAUNCH)[number];
export const appNotificationsAtLaunchSchema = named(
  "AppNotificationsAtLaunch",
  z.enum(APP_NOTIFICATIONS_AT_LAUNCH),
);

/**
 * The app's operational levers: not part of the draft, not versioned, live when written.
 */
export const AppControls = z.object({
  minSupportedBuild: platformBuilds(
    msg("field.appControls.minSupportedBuild.label", "Minimum build"),
  ),
  recommendedBuild: platformBuilds(
    msg("field.appControls.recommendedBuild.label", "Recommended build"),
  ),
  maintenance: field(
    named(
      "AppMaintenance",
      z.object({
        enabled: field(z.boolean(), {
          kind: "boolean",
          label: msg("field.appMaintenance.enabled.label", "Maintenance mode"),
        }),
        message: field(translatable(z.string().max(2000)).optional(), {
          kind: "text",
          label: msg("field.appMaintenance.message.label", "Message"),
          help: msg("field.appMaintenance.message.help", "Leave empty to show the app's own text."),
        }),
      }),
    ),
    { kind: "object", label: msg("field.appControls.maintenance.label", "Maintenance") },
  ),
  killSwitches: field(
    z
      .array(killSwitchSchema)
      .max(KILL_SWITCHES_MAX)
      .refine((l) => new Set(l).size === l.length),
    {
      kind: "list",
      label: msg("field.appControls.killSwitches.label", "Kill switches"),
      help: msg(
        "field.appControls.killSwitches.help",
        "Each switch turns off a block type on phones, as block:schedule@1.",
      ),
    },
  ),
  notificationsAtLaunch: field(appNotificationsAtLaunchSchema, {
    kind: "enum",
    label: msg("field.appControls.notificationsAtLaunch.label", "Ask for notifications at launch"),
    options: [
      { value: "off", label: msg("enum.AppNotificationsAtLaunch.off", "Not at launch") },
      { value: "first", label: msg("enum.AppNotificationsAtLaunch.first", "At the first launch") },
      { value: "every", label: msg("enum.AppNotificationsAtLaunch.every", "At every launch") },
    ],
  }),
});
named("AppControls", AppControls);
export type AppControls = z.infer<typeof AppControls>;

/**
 * Controls that change nothing: every build supported, no maintenance, no switch, no question at
 * launch.
 */
export const defaultAppControls = (): AppControls => ({
  minSupportedBuild: {},
  recommendedBuild: {},
  maintenance: { enabled: false },
  killSwitches: [],
  notificationsAtLaunch: "off",
});

export const APP_VERSION_BODY_SCHEMA_VERSION = 1;

/**
 * What a published app version freezes: the document and the event's overrides of the `app`
 * catalog, `{ locale: { messageId: text } }`. One body serves every locale.
 */
export const appVersionBodySchema = z.object({
  schemaVersion: z.literal(APP_VERSION_BODY_SCHEMA_VERSION),
  app: App.schema,
  strings: overridesByLocale,
});
export type AppVersionBody = z.infer<typeof appVersionBodySchema>;

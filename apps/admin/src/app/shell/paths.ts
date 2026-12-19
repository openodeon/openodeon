/**
 * The app screens' paths under `/admin`, for `<Link to>`: the screens editor at a screen and a
 * block, navigation, theme, versions, operations, the app texts, the translation view,
 * notifications, builds and the app's settings (identity, store accounts, push, usage statistics).
 */
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";
import type { Target } from "../../site/publish/paths.ts";

export interface AppPaths {
  screens: string;
  /** The screens editor at a screen, and a block of it when one is named. */
  screen: (screenId: string, blockId?: string | null) => Target;
  navigation: string;
  theme: string;
  versions: string;
  operations: string;
  strings: string;
  /** The translation view, where the app's texts are translated with the rest. */
  translations: string;
  notifications: string;
  notification: (id: string) => string;
  builds: string;
  build: (id: string) => string;
  /** A platform's steps to its store. */
  lane: (platform: "ios" | "android") => string;
  settings: string;
  storeSettings: string;
  pushSettings: string;
  /** The app document's `measurement`, a tab of the settings inside the app's layout. */
  statisticsSettings: string;
}

export function appPaths(org: string, event: string, edition: string): AppPaths {
  const ed = `/o/${org}/e/${event}/ed/${edition}`;
  const app = `${ed}/app`;
  return {
    screens: `${app}/screens`,
    screen: (screenId, blockId) => ({
      to: `${app}/screens`,
      search: { screen: screenId, ...(blockId ? { block: blockId } : {}) },
    }),
    navigation: `${app}/navigation`,
    theme: `${app}/theme`,
    versions: `${app}/versions`,
    operations: `${app}/operations`,
    strings: `${ed}/strings/app`,
    translations: `${ed}/translations`,
    notifications: `${app}/notifications`,
    notification: (id) => `${app}/notifications/${id}`,
    builds: `${app}/builds`,
    build: (id) => `${app}/builds/${id}`,
    lane: (platform) => `${app}/builds/setup/${platform}`,
    settings: `${app}/settings`,
    storeSettings: `${app}/settings/store`,
    pushSettings: `${app}/settings/push`,
    statisticsSettings: `${app}/settings/statistics`,
  };
}

export function useAppPaths(): AppPaths {
  const { org } = useOrg();
  const ctx = useEventCtx();
  return appPaths(org.slug, ctx.event.slug, ctx.edition?.id ?? "");
}

/** The screen that edits a part of the app document (`tabs`, `theme`, ...). */
export function appPartPath(paths: AppPaths, part: string): string {
  if (part === "tabs" || part === "more" || part === "homeScreenId") return paths.navigation;
  if (part === "measurement") return paths.statisticsSettings;
  return paths.theme;
}

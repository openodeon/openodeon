/**
 * The app preview's half of the engine: the app document compiled as an app snapshot
 * (surface `app`) with the wasm core. The engine then draws one of its screens with the app
 * screen renderer (`@openodeon/renderer-web/app`), which lays blocks out as the iPhone app does.
 * The status bar, the title bar, the tab bar and the More list are drawn by the admin around the
 * frame (`app/preview/phone.tsx`).
 */
import {
  compileSite,
  eventTexts,
  snapshotEventOf,
  type PreviewEdition,
  type PreviewSeason,
  type PreviewEvent,
} from "@openodeon/document";
import {
  appCapabilities,
  PROTOCOL,
  type App,
  type AppControls,
  type LayoutSnapshot,
} from "@openodeon/schema";
import type { PreviewCore } from "./core.ts";

export interface AppCompileInput {
  /** The app document as `app.get` returns it, with the unsaved edits. */
  app: App;
  /** The kill switches and maintenance mode in force: switched-off block types are left out. */
  controls?: Pick<AppControls, "killSwitches" | "maintenance">;
  locale: string;
}

/** The app snapshot of a locale, as a phone with every app block type would get it. */
export function compileApp(
  core: PreviewCore,
  event: PreviewEvent,
  edition: PreviewEdition,
  input: AppCompileInput,
  /** The event's live editions: a block's query may name another one than `edition`. */
  editions: readonly PreviewEdition[] = [],
  /** The event's live seasons: a block's query may name one of them. */
  seasons: readonly PreviewSeason[] = [],
): LayoutSnapshot {
  return compileSite(core, {
    surface: "app",
    locale: input.locale,
    caps: appCapabilities(),
    proto: PROTOCOL.current,
    event: snapshotEventOf(event, edition),
    texts: eventTexts(event, edition, editions, seasons),
    app: { doc: input.app },
    ...(input.controls ? { controls: input.controls } : {}),
  }).snapshot;
}

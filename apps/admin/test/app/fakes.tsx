/**
 * Test utilities of the app screens: the server's side of the app document in memory (`If-Match`
 * checked), a loaded store over it, and a renderer of an app screen with the providers of the app
 * layout.
 */
import type { ReactNode } from "react";
import type { AppTheme } from "@openodeon/schema";
import { applyAppEdit, type AppDoc, type AppEdit } from "../../src/app/draft/edits.ts";
import { AppDraftProvider } from "../../src/app/draft/context.tsx";
import type { EventContextValue } from "../../src/content/context.tsx";
import { AppDraftStore, type AppSource } from "../../src/app/draft/store.ts";
import { PhoneStateProvider } from "../../src/app/shell/phone-state.tsx";
import { Announcer } from "../../src/editor/announce.tsx";
import { PreviewEngineProvider } from "../../src/editor/preview/context.tsx";
import { EditorStateProvider } from "../../src/editor/state.tsx";
import { edition, event, renderInApp } from "../render.tsx";
import { fakeEngine } from "../site/fakes.tsx";

let clock = Date.parse("2027-02-01T00:00:00Z");
const stamp = () => new Date((clock += 1000)).toISOString();
const apiError = (status: number, code: string) =>
  Object.assign(new Error(`${status} ${code}`), { status, code });

export const theme: AppTheme = {
  colors: { background: "#ffffff", text: "#111111" },
  density: "regular",
  fontDesign: "default",
  motion: "full",
};

/** A small app: home and schedule in the tab bar, news under More, info in no tab. */
export function appDoc(over: Partial<AppDoc> = {}): AppDoc {
  return {
    id: "app1",
    eventId: "e1",
    liveVersion: null,
    updatedAt: stamp(),
    homeScreenId: "home",
    screens: [
      {
        id: "home",
        title: { en: "Home" },
        blocks: [{ id: "h1", type: "hero@1", props: { heading: { en: "Hi" } } }],
      },
      { id: "schedule", title: { en: "Schedule" }, blocks: [] },
      { id: "news", title: { en: "News" }, blocks: [] },
      { id: "info", title: { en: "Info" }, blocks: [] },
    ],
    tabs: [
      { id: "t1", screenId: "home", icon: "home" },
      { id: "t2", screenId: "schedule", icon: "calendar" },
    ],
    more: [{ id: "m1", screenId: "news", icon: "news" }],
    theme,
    ...over,
  };
}

export class FakeAppSource implements AppSource {
  doc: AppDoc;
  readonly sent: { edit: AppEdit; ifMatch: string | null }[] = [];
  constructor(doc: AppDoc = appDoc()) {
    this.doc = doc;
  }
  async fetch() {
    return structuredClone(this.doc);
  }
  async send(edit: AppEdit, base: AppDoc) {
    if (base.updatedAt !== this.doc.updatedAt) throw apiError(412, "version_mismatch");
    let next: AppDoc;
    try {
      next = applyAppEdit(this.doc, edit);
    } catch (err) {
      throw apiError(400, (err as { code?: string }).code ?? "invalid_body");
    }
    this.sent.push({ edit, ifMatch: base.updatedAt });
    this.doc = { ...next, updatedAt: stamp() };
    return structuredClone(this.doc);
  }
  /** Someone else writes the document. */
  others(change: (d: AppDoc) => AppDoc): void {
    this.doc = { ...change(structuredClone(this.doc)), updatedAt: stamp() };
  }
}

export async function fakeApp(source = new FakeAppSource()) {
  const store = new AppDraftStore({ source, delayMs: 0 });
  await store.load();
  return { source, store };
}

/** Renders an app screen with the providers of the app layout. */
export function renderAppScreen(
  ui: ReactNode,
  { store, role = "owner", ctx }: { store: AppDraftStore; role?: string; ctx?: EventContextValue },
) {
  const engine = fakeEngine();
  return renderInApp(
    <AppDraftProvider store={store}>
      <EditorStateProvider defaultLocale="en">
        <PhoneStateProvider>
          <PreviewEngineProvider
            event={event as never}
            edition={edition as never}
            load={async () => engine}
          >
            <Announcer>{ui}</Announcer>
          </PreviewEngineProvider>
        </PhoneStateProvider>
      </EditorStateProvider>
    </AppDraftProvider>,
    { role, router: true, ...(ctx ? { ctx } : {}) },
  );
}

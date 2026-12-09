/**
 * Test utilities of the site screens (site/README.md): an in-memory API for the draft store, a
 * loaded store over it, a fake preview engine, and a renderer of a site screen with every provider
 * the site layout gives.
 */
import type { ReactNode } from "react";
import { act } from "@testing-library/react";
import { vi } from "vitest";
import type { OverridesByLocale, StoredBlock } from "@openodeon/schema";
import {
  applyPageEdit,
  applySiteEdit,
  type Edit,
  type PageDoc,
  type SiteDoc,
} from "../../src/site/draft/edits.ts";
import { SiteDraftProvider } from "../../src/site/draft/context.tsx";
import { DraftStore, type DraftApi } from "../../src/site/draft/store.ts";
import {
  PreviewEngineProvider,
  type Engine,
  type EngineLoader,
} from "../../src/editor/preview/context.tsx";
import type { RenderOutcome, RenderRequest } from "../../src/editor/preview/engine.ts";
import { EditorStateProvider } from "../../src/editor/state.tsx";
import { edition, event, renderInApp } from "../render.tsx";

let clock = Date.parse("2027-01-01T00:00:00Z");
const nextStamp = () => new Date((clock += 1000)).toISOString();

const apiError = (status: number, code: string) =>
  Object.assign(new Error(`${status} ${code}`), { status, code });

/** A request the fake API holds until the test releases it. */
interface Held {
  edit: Edit;
  release(): void;
}

/**
 * The server's side of the draft, in memory: documents with an `updatedAt` that moves on every
 * write, `If-Match` checked like the API. `hold = true` keeps each write waiting until
 * `releaseAll()`; `others` writes as someone else.
 */
export class FakeDraftApi implements DraftApi {
  site: SiteDoc | null;
  pages = new Map<string, PageDoc>();
  strings: OverridesByLocale = {};
  /** Every edit the API accepted, in order. */
  readonly sent: { edit: Edit; ifMatch: string }[] = [];
  /** Every write tried, accepted or not. */
  readonly tried: { edit: Edit; ifMatch: string }[] = [];
  hold = false;
  readonly held: Held[] = [];
  /** Answers each write with this error instead, while set. */
  failWith: { status: number; code: string } | null = null;

  constructor(docs: { site?: Partial<SiteDoc> | null; pages?: Partial<PageDoc>[] } = {}) {
    this.site =
      docs.site === null
        ? null
        : ({
            liveVersion: null,
            title: { en: "Fest" },
            ...docs.site,
            updatedAt: nextStamp(),
          } as SiteDoc);
    for (const [i, p] of (docs.pages ?? []).entries()) {
      const page = {
        position: i,
        status: "published",
        slug: { en: `page-${i}` },
        title: { en: `Page ${i}` },
        blocks: [],
        ...p,
        id: p.id ?? `page-${i}`,
        updatedAt: nextStamp(),
      } as PageDoc;
      this.pages.set(page.id, page);
    }
  }

  async getSite() {
    return this.site ? structuredClone(this.site) : null;
  }
  async listPages() {
    return [...this.pages.values()].map((p) => structuredClone(p));
  }
  async getPage(id: string) {
    const p = this.pages.get(id);
    if (!p) throw apiError(404, "not_found");
    return structuredClone(p);
  }
  async readStrings() {
    return structuredClone(this.strings);
  }

  async send(edit: Edit, ifMatch: string): Promise<PageDoc | SiteDoc> {
    this.tried.push({ edit, ifMatch });
    if (this.hold) await new Promise<void>((release) => this.held.push({ edit, release }));
    if (this.failWith) throw apiError(this.failWith.status, this.failWith.code);
    if (edit.kind === "site.update") {
      if (!this.site) throw apiError(404, "not_found");
      if (ifMatch !== this.site.updatedAt) throw apiError(412, "version_mismatch");
      this.site = { ...applySiteEdit(this.site, edit), updatedAt: nextStamp() };
      this.sent.push({ edit, ifMatch });
      return structuredClone(this.site);
    }
    const page = this.pages.get(edit.pageId);
    if (!page) throw apiError(404, "not_found");
    if (ifMatch !== page.updatedAt) throw apiError(412, "version_mismatch");
    let next: PageDoc;
    try {
      next = { ...applyPageEdit(page, edit), updatedAt: nextStamp() };
    } catch {
      throw apiError(404, "block_not_found");
    }
    this.pages.set(page.id, next);
    this.sent.push({ edit, ifMatch });
    return structuredClone(next);
  }

  /** Lets every held write through. */
  async releaseAll(): Promise<void> {
    while (this.held.length) this.held.shift()!.release();
    await settle();
  }

  /** Someone else changes a page (a block, or only `updatedAt`, as a publish does). */
  others(pageId: string, change: (p: PageDoc) => PageDoc = (p) => p): void {
    const page = this.pages.get(pageId)!;
    this.pages.set(pageId, { ...change(structuredClone(page)), updatedAt: nextStamp() });
  }

  othersOnSite(change: (s: SiteDoc) => SiteDoc = (s) => s): void {
    this.site = { ...change(structuredClone(this.site!)), updatedAt: nextStamp() };
  }
}

/** Lets pending promises and microtasks run. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve();
  if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(0);
  else await new Promise((r) => setTimeout(r, 0));
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

/** A block for tests. */
export function block(
  id: string,
  props: Record<string, unknown> = {},
  type = "hero@1",
): StoredBlock {
  return { id, type, props };
}

/** A store over a fake API, loaded. `delayMs: 0` sends at once. */
export async function fakeDraft(
  api: FakeDraftApi = new FakeDraftApi({ pages: [{ id: "home" }] }),
  options: { delayMs?: number } = {},
): Promise<{ api: FakeDraftApi; store: DraftStore }> {
  const store = new DraftStore({ api, delayMs: options.delayMs ?? 0 });
  await store.load();
  return { api, store };
}

/**
 * A fake engine: renders the shown page's blocks as a list of their ids and headings, without
 * the core or the renderer. `renders` records every request.
 */
export function fakeEngine(): Engine & { renders: RenderRequest[] } {
  const renders: RenderRequest[] = [];
  const listeners = new Set<() => void>();
  return {
    renders,
    feeds: {
      revision: 0,
      onChange: (l: () => void) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
      catchUp: async () => {},
      catchUpAll: async () => {},
    },
    async render(req) {
      renders.push(req);
      const page = req.docs.pages.find((p) => p.id === req.pageId);
      const items = (page?.blocks ?? [])
        .map((b) => {
          const heading = (b.props.heading as Record<string, string> | undefined)?.[req.locale];
          return `<li data-block-id="${b.id}">${heading ?? ""}</li>`;
        })
        .join("");
      return outcome(`<!doctype html><html><body><ul>${items}</ul></body></html>`);
    },
    async renderSnapshot() {
      return outcome("<!doctype html><html><body></body></html>");
    },
    dispose() {},
  };
}

function outcome(html: string): RenderOutcome {
  return {
    html,
    status: 200,
    kind: "page",
    path: "/",
    moment: "during",
    errors: [],
    snapshot: {} as RenderOutcome["snapshot"],
    source: "draft",
    timings: { compile: 0, feeds: 0, render: 0, total: 0 },
  };
}

/** Renders a site screen with the providers of the site layout, in the app's test shell. */
export function renderSiteScreen(
  ui: ReactNode,
  {
    store,
    engine = fakeEngine(),
    role = "owner",
    router = true,
  }: { store: DraftStore; engine?: Engine | EngineLoader; role?: string; router?: boolean },
) {
  const load: EngineLoader = typeof engine === "function" ? engine : async () => engine;
  return renderInApp(
    <SiteDraftProvider store={store}>
      <EditorStateProvider defaultLocale="en">
        <PreviewEngineProvider event={event as never} edition={edition as never} load={load}>
          {ui}
        </PreviewEngineProvider>
      </EditorStateProvider>
    </SiteDraftProvider>,
    { role, router },
  );
}

export { act };

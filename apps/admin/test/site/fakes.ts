/** Test utilities of the site's draft store (site/README.md): an in-memory API for it. */
import { vi } from "vitest";
import type { OverridesByLocale, StoredBlock } from "@openodeon/schema";
import {
  applyPageEdit,
  applySiteEdit,
  type Edit,
  type PageDoc,
  type SiteDoc,
} from "../../src/site/draft/edits.ts";
import type { DraftApi } from "../../src/site/draft/store.ts";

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

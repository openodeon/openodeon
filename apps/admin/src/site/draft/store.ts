/**
 * The draft store of the site editor: the site document, every page with its blocks and
 * the event's overrides of the site catalog, as the API returned them (the base), plus the edits
 * not saved yet. Saving, conflicts and undo are the block editor's store (`editor/doc-store.ts`),
 * with one queue per document: the site, each page.
 */
import type { OverridesByLocale } from "@openodeon/schema";
import {
  DocStore,
  RETRY_MS,
  SAVE_DELAY_MS,
  type Conflict as DocConflict,
  type DocStoreOptions,
  type SaveState as DocSaveState,
} from "../../editor/doc-store.ts";
import {
  pageIdOf,
  pageKey,
  siteModel,
  type DocKey,
  type Edit,
  type PageDoc,
  type SiteDoc,
} from "./edits.ts";

export { RETRY_MS, SAVE_DELAY_MS };

/** What the store needs of the API. `apiDraftSource` (api.ts) is the real one. */
export interface DraftApi {
  /** Null when the event has no site document yet (the first `site.update` creates it). */
  getSite(): Promise<SiteDoc | null>;
  listPages(): Promise<PageDoc[]>;
  getPage(id: string): Promise<PageDoc>;
  /** The event's overrides of the `site` catalog, per locale. */
  readStrings(): Promise<OverridesByLocale>;
  /** Sends one edit with `If-Match`; answers the document after it. */
  send(edit: Edit, ifMatch: string): Promise<PageDoc | SiteDoc>;
}

export type Conflict = DocConflict<PageDoc | SiteDoc, DocKey>;
export type SaveState = DocSaveState<PageDoc | SiteDoc, DocKey>;

export interface DraftOptions extends DocStoreOptions {
  api: DraftApi;
}

export class DraftStore extends DocStore<Edit, PageDoc | SiteDoc, DocKey> {
  private readonly api: DraftApi;
  private stringsValue: OverridesByLocale = {};
  private pageList: PageDoc[] | null = null;

  constructor(options: DraftOptions) {
    const { api } = options;
    super(
      siteModel,
      {
        fetch: async (key) => {
          const id = pageIdOf(key);
          return id ? api.getPage(id) : api.getSite();
        },
        send: (edit, base) => api.send(edit, base.updatedAt),
      },
      options,
    );
    this.api = api;
  }

  /** Reads the site, every page and the string overrides. */
  async load(): Promise<void> {
    const [site, pages, strings] = await Promise.all([
      this.api.getSite(),
      this.api.listPages(),
      this.api.readStrings(),
    ]);
    this.stringsValue = strings;
    if (site) this.setBase("site", site);
    for (const p of pages) this.setBase(pageKey(p.id), p);
    this.changed();
  }

  /** Reads the string overrides again (after a save on the site texts screen). */
  async reloadStrings(): Promise<void> {
    this.stringsValue = await this.api.readStrings();
    this.changed();
  }

  /** The site document as the editor shows it, or null before `load()`. */
  site(): SiteDoc | null {
    return this.doc("site") as SiteDoc | null;
  }

  page(id: string): PageDoc | null {
    return this.doc(pageKey(id)) as PageDoc | null;
  }

  /** Every page, as shown, in position order. */
  pages(): PageDoc[] {
    if (!this.pageList) {
      this.pageList = [...this.docs.keys()]
        .filter((k) => k !== "site")
        .map((k) => this.doc(k) as PageDoc)
        .sort((a, b) => a.position - b.position || (a.id < b.id ? -1 : 1));
    }
    return this.pageList;
  }

  strings(): OverridesByLocale {
    return this.stringsValue;
  }

  /** Reads every page again: pages created, deleted or reordered elsewhere (the pages list). */
  async reloadPages(): Promise<void> {
    const pages = await this.api.listPages();
    const ids = new Set(pages.map((p) => p.id));
    for (const p of pages) {
      const key = pageKey(p.id);
      const doc = this.docs.get(key);
      if (!doc) this.setBase(key, p);
      else if (this.isQuiet(key) && p.updatedAt !== doc.base.updatedAt) {
        doc.base = p;
        this.invalidate(key);
      }
    }
    for (const key of this.docs.keys()) {
      const id = pageIdOf(key);
      if (id && !ids.has(id) && !this.docs.get(key)!.queue.length) this.forget(key);
    }
    this.changed();
  }

  /** Takes a document a screen wrote itself (a page created or reordered by the pages list). */
  replace(doc: PageDoc | SiteDoc): void {
    this.replaceDoc("position" in doc ? pageKey(doc.id as string) : "site", doc);
  }

  protected override invalidated(key: DocKey): void {
    if (key !== "site") this.pageList = null;
  }
}

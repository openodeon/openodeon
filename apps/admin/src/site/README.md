# The site editor

The website screens of the admin, and the internal API they share: the page editor, the settings screens and publishing. Forms belong to no product and have a section of their own (`src/audience/forms/`).

## What is where

| Directory | Holds |
|---|---|
| `draft/` | The site's documents in the draft store, its React hooks |
| `preview/` | The preview pane |
| `shell/` | The site layout, the site header, the widgets' field context (`field-context.tsx`) |
| `editor/` | The pages list, the page editor, its inspector and page settings |
| `settings/` | Navigation, theme, settings, redirects, tracking |
| `publish/` | Versions, the publish dialog, share preview, `publish/actions.tsx` (the header's buttons) |

What the site editor shares with the app's screens editor is the block editor in `src/editor/`: the draft store with its save queues, conflicts and undo (`doc-store.ts`, `undo.ts`, the block operations of `edits.ts`), the documents of blocks the outline and the inspector work on (`blocks.tsx`), the outline, the block inspector, the picker and the catalog, the widgets (`editor/widgets/`: `link`, list of objects, `query`, `blocks`), the shared selection, locale and moment (`state.tsx`), and the preview engine with its frame bridge (`editor/preview/`).

The site screens also rely on shared files: `routes/router.tsx`, `shell/nav.ts`, `shell/areas.ts`, `forms/describe.ts`, `forms/widget.ts`, `forms/widgets/index.ts`, `vite.config.ts`, `site-assets.ts`, `e2e/stack.ts`. Every route, sidebar entry and widget below is registered there.

Strings take their area's prefix: `admin.site.editor.`, `admin.site.settings.`, `admin.site.publish.`. The shell's are `admin.site.` (header, save state, preview) and `admin.nav.site_*`.

## Screens

The website of an event is off until an editor turns it on: while the event has no site document, the shell shows `shell/product-start.tsx` in place of every site screen, and the starting point chosen there (`shell/starters.ts`) writes the first pages and the site document. The app's screens start the same way.

Every site screen renders inside `SiteLayout` (`shell/layout.tsx`): one draft store and one preview engine for the event, the site header above the screen, and a leave guard when the organizer leaves `/site` with unsaved edits. Routes are under `/o/$org/e/$event/ed/$edition`:

| Route | Component | File | Sidebar |
|---|---|---|---|
| `/site` | redirects to `/site/pages` | | |
| `/site/pages` | `PagesScreen` | `editor/pages.tsx` | Pages (the `pages` resource's entry) |
| `/site/pages/$page` | `PageEditorScreen({ pageId })` | `editor/page-editor.tsx` | |
| `/site/navigation` | `NavigationScreen` | `settings/navigation.tsx` | Navigation |
| `/site/theme` | `ThemeScreen` | `settings/theme.tsx` | Theme |
| `/site/settings` | `SiteSettingsScreen` | `settings/settings.tsx` | Settings |
| `/site/redirects` | `RedirectsScreen` | `settings/redirects.tsx` | a tab of Settings |
| `/site/tracking` | `TrackingScreen` | `settings/tracking.tsx` | a tab of Settings |
| `/site/versions` | `VersionsScreen` | `publish/versions.tsx` | Versions |
| `/strings/site` | `StringsPage` (as before) | `routes/strings.tsx` | Site texts |

`/c/pages` redirects to `/site/pages`, `/c/pages/$id` to `/site/pages/$id`. The page editor's route validates `?block=` and `?locale=`; the editor reads them with `useSearch({ from: "/o/$org/e/$event/ed/$edition/site/pages/$page" })` and applies them.

The route loads each screen lazily. A screen's `<h2>` is its title: the header's `<h1>` is "Website", visually hidden. The header takes no row of the page: its state and actions sit at the end of the shell's top bar (`HeaderEndSlotContext`), and a screen opened from a list puts the way back and its title in the top bar's path with `<PageHeader heading="h2" back={…} />`, as the page editor does. Set the tab title with `useDocumentTitle`. The settings tabs (redirects, tracking, domains) are separate routes, so each of the four files draws the tab bar. The domains tab (`settings/domains.tsx`) is for `settings:manage` and does not open the site's draft.

## The draft

`draft/store.ts` holds the site document, every page with its blocks and the string overrides, as the API returned them, plus the edits not saved yet. What every hook returns is the base with those edits applied. The preview reads the store directly, so typing re-renders no route.

```ts
import {
  useSiteDraft, usePageDraft, usePagesDraft, useBlockDraft, useDraftActions,
  useSaveState, useUndoState, useOpenDocument, useDraftStore, pageKey,
} from "../draft/context.tsx";

useSiteDraft(): SiteDoc                       // the site document (throws when the event has none)
usePageDraft(pageId): PageDoc | null          // one page with its blocks
usePagesDraft(): PageDoc[]                    // every page, in position order
useBlockDraft(pageId, blockId | null): StoredBlock | null
useSaveState(): { status, error, conflicts }  // status: idle | pending | saving | saved | error | conflict
useUndoState(key): { canUndo, canRedo }       // key: "site" or pageKey(pageId)
useEditHistory(key, enabled?)                 // the screen edits this document: the header's undo/redo and Mod+Z work on its stack
useOpenDocument(key | null)                   // read the document again on focus and every 30 s
useDraftStore(): DraftStore                   // the store itself: refresh, reloadPages, replace, forget
```

Edits, from `useDraftActions()`. Each applies to the draft at once (the preview shows it) and is saved by itself. Each throws, changing nothing, when it does not apply (a block that is not there).

```ts
const a = useDraftActions();
a.setBlockProps(pageId, blockId, { heading: { en: "Hi" } })   // new values; the merge patch is computed
a.applyBlockEdit(pageId, blockId, { props, variant, moments, surfaces })   // a BlockPatch (merge patch of props)
a.addBlock(pageId, block, { parentId, position })              // name it with newBlockId() of @openodeon/document
a.moveBlock(pageId, blockId, { parentId, position })
a.removeBlock(pageId, blockId)
a.updatePage(pageId, { title: { en: "…" }, noindex: true })    // each field replaces the stored one, null removes
a.updateSite({ theme, navigation })                            // each part sent whole: send the part complete
a.undo(key); a.redo(key)                                       // per document, for the session
await a.flush()                                                // send what waits: on blur, a new selection, before publishing
a.apply(edit)                                                  // any Edit of draft/edits.ts
```

- Validate before you apply. An edit that fails its field's schema stays in the form with its error and never reaches the store (see the block inspector, `src/editor/inspector.tsx`: `validateEntity` on the block's props schema, then `setBlockProps`).
- Updates are sent 600 ms after the last edit of the same block, page or site, merged. Add, move and remove are sent at once, after what was queued before them.
- Typing in one field within a second is one undo entry. For an action made of several edits (duplicate, move into a section) use `useDraftStore().applyAll(edits)`, which is one entry.
- A page created, deleted or reordered through `pages.*` directly (the pages list) goes into the store with `store.replace(page)`, `store.forget(pageKey(id))` or `await store.reloadPages()`. The site document of an event that has none yet comes back from `site.update` without `If-Match`: hand it to `store.replace(site)`.
- String overrides are read once; `store.reloadStrings()` after a save on the site texts screen.

### Save state and conflicts

The site header already shows the save state in a polite live region and every conflict as an alert with "Reload theirs" and "Keep mine". A screen that wants them elsewhere uses `<SaveStatus />` and `<ConflictAlerts />` from `shell/header.tsx`, or `useSaveState()` and `useSaveText()`.

A `412` re-reads the document. When the blocks and fields the pending edits rely on did not change (someone edited another block, or a publish only moved `updatedAt`), the edits are sent again over the new version without a word. When they did (the same block, a removed block, the same page field or site part), saving that document stops until the organizer picks a side: `store.resolve(key, "theirs" | "mine")`. An edit whose answer was lost to a network error goes again with the old `If-Match`; when the re-read document already reads as that edit made it, the edit counts as saved and raises no conflict.

## Selection and locale

Shared by the outline, the inspector and the preview, and kept while the organizer moves between site screens (`src/editor/state.tsx`):

```ts
const [selection, select] = useSelection();   // { blockId } | { region: "header" | "footer" } | { page: true } | null
const [locale, setLocale] = useContentLocale();   // the preview's locale and the inspector's
const { moment, device, setMoment, setDevice } = usePreviewControls();   // device: "auto" until picked
```

Selecting a block or a region reveals it in the frame. A click in the frame selects. Selecting `{ page: true }` clears the frame's outline.

## The preview

```tsx
import { PreviewPane } from "../preview/pane.tsx";

<PreviewPane
  pageId={pageId}                       // the page compiled whole and shown
  onRendered={(outcome) => …}          // outcome.errors: blocks that threw; outcome.path, outcome.moment
  onEscape={() => outlineRow.focus()}  // Escape that nothing in the frame used
  toolbar={<PageSelect />}              // extra controls in the bar above the frame (device, moment, language, refresh)
  className="…"
/>
```

The pane loads the engine the first time one mounts (the engine chunk and the wasm module, never at sign-in), follows the live channel while it is on screen, and shows each of these failures itself: the wasm module not loading, a missing chunk after an upgrade, `compileSite` refusing the draft (it then shows `site.preview`, following saves), a block type this bundle does not know, the frame's morph throwing twice. A link in the frame to another page opens that page's editor; a detail page renders read-only with a way back.

The navigation and theme screens show the home page: `<PreviewPane pageId={site.homePageId} />`. A screen built around the preview calls `useWideMain()` (`shell/page.tsx`), which lifts the admin's reading width while it is shown; with the device on `auto`, the pane shows the widest device it keeps at 45% scale or more (`fitDevice`).

## Widgets

`forms/widgets/index.ts` registers:

| Kind | Widget | File |
|---|---|---|
| `link` | `LinkWidget` | `src/editor/widgets/link.tsx` |
| `list` with object items | `ObjectListWidget` (picked by shape: `widgetFor`) | `src/editor/widgets/object-list.tsx` |
| `query` | `QueryWidget` | `src/editor/widgets/query.tsx` |
| `blocks` | `BlocksWidget` | `src/editor/widgets/blocks.tsx` |

`describe.ts` gives a list of objects its item's fields (`field.item.fields`) and a query field the sources it accepts (`field.sources`). The `query` widget's choices per source are `QUERY_CAPABILITIES` of `@openodeon/schema`.

The widgets read `useEditorField()` (`src/editor/widgets/context.ts`): the content locale, what the role may change (`edit`, `translate`, `read`), the draft's pages and the detail pages, and `count(query)`, the number of items a query gives now from the preview's engine. A site screen that shows these widgets wraps them in `<SiteFieldProvider>` (`shell/field-context.tsx`), as the page editor and the navigation screen do; outside the site screens they follow the generic form's `EditLocale`.

## Tests

`test/site/fakes.tsx`:

```ts
const { api, store } = await fakeDraft(new FakeDraftApi({ site: {...}, pages: [{ id: "home", blocks: [block("hero", { heading: { en: "Hi" } })] }] }));
renderSiteScreen(<PageEditorScreen pageId="home" />, { store, engine: fakeEngine(), role: "editor" });
```

- `FakeDraftApi`: the server's side in memory, `If-Match` checked. `api.sent` and `api.tried` record writes. `api.hold = true` holds every write until `await api.releaseAll()`. `api.others(pageId, change)` and `api.othersOnSite(change)` write as someone else (a `412` follows). `api.failWith = { status, code }` refuses writes.
- `fakeEngine()`: renders a page's blocks as a list without the core or the renderer; `engine.renders` records each request. Pass a loader that rejects to show a failure state.
- `renderSiteScreen(ui, { store, engine, role })`: the providers of the site layout inside the app's test shell (router, event, organization with a role).
- The preview frame in jsdom: post `{ type: "odeon:ready" }` from the iframe's `contentWindow` (`window.dispatchEvent(new MessageEvent("message", { data, source }))`) to make the pane render.
- `settle()`: lets pending promises run, with or without fake timers.

End-to-end: `e2e/site.ts` creates an event, an edition, a home page and the site document through the API (`createSite`), uploads an image (`uploadImage`), and finds the frame (`previewFrame`). `startSite()` of `e2e/stack.ts` starts the public site process for one event, for the spec that reads a published page.

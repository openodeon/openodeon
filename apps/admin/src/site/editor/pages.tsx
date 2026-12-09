/**
 * The pages of the site: in position order, each with its address, whether it
 * is part of the next publish, scheduled or left out, and the home page marked. An editor reorders
 * them by dragging, by keyboard or with buttons (`pages.reorder`), creates one (with a starting
 * point), duplicates, deletes after a confirmation, and makes one the home page (`site.homePageId`
 * through the draft). Pages written here go into the draft store, so the editor and the preview see
 * them at once.
 */
import { msg } from "@openodeon/i18n";
import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  SortableList,
  useToast,
} from "@openodeon/ui";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import {
  CalendarClock,
  CircleCheck,
  CircleDashed,
  Copy,
  FilePlus2,
  FileText,
  House,
  MoreHorizontal,
  PencilLine,
  Plus,
  Trash2,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "../../api/client.ts";
import { pickText, useEventCtx } from "../../content/context.tsx";
import { useFormat } from "../../i18n/format.ts";
import { errorMessage } from "../../i18n/errors.ts";
import { useT } from "../../i18n/i18n.tsx";
import { useNow } from "../../shell/now.ts";
import { PageHeader, PrimaryActionButton, useDocumentTitle } from "../../shell/page.tsx";
import { pageKey, useDraftActions, useDraftStore, usePagesDraft } from "../draft/context.tsx";
import type { PageDoc } from "../draft/edits.ts";
import { useEditAccess } from "../../editor/announce.tsx";
import { copyBlock } from "../../editor/catalog.ts";
import { PAGE_NOT_IN_NEXT } from "../../editor/status.ts";
import { NewPageDialog, nextPosition, NP } from "./new-page.tsx";
import { useSetHomePage, useSiteOrNull } from "./site-doc.ts";

export const PL = {
  title: msg("admin.site.editor.pages.title", "Pages"),
  empty: msg("admin.site.editor.pages.empty", "No pages yet."),
  emptyHint: msg(
    "admin.site.editor.pages.empty_hint",
    "Create the first page: it becomes the home page.",
  ),
  untitled: msg("admin.site.editor.pages.untitled", "Untitled page"),
  home: msg("admin.site.editor.pages.home", "Home page"),
  next: msg("admin.site.editor.pages.next", "In the next publish"),
  scheduled: msg("admin.site.editor.pages.scheduled", "From {when}"),
  actions: msg("admin.site.editor.pages.actions", "Actions for {title}"),
  open: msg("admin.site.editor.pages.open", "Edit"),
  makeHome: msg("admin.site.editor.pages.make_home", "Make this the home page"),
  duplicate: msg("admin.site.editor.pages.duplicate", "Duplicate"),
  delete: msg("admin.site.editor.pages.delete", "Delete"),
  copyTitle: msg("admin.site.editor.pages.copy_title", "{title} (copy)"),
  duplicated: msg("admin.site.editor.pages.duplicated", "Page duplicated."),
  deleteTitle: msg("admin.site.editor.pages.delete_title", "Delete “{title}”?"),
  deleteBody: msg(
    "admin.site.editor.pages.delete_body",
    "The page leaves the draft now, and the website at the next publish.",
  ),
  deleteHome: msg(
    "admin.site.editor.pages.delete_home",
    "This is the home page: choose another one before you publish the site.",
  ),
  cancel: msg("admin.site.editor.pages.cancel", "Cancel"),
  deleted: msg("admin.site.editor.pages.deleted", "Page deleted."),
  homeSet: msg("admin.site.editor.pages.home_set", "“{title}” is now the home page."),
  orderSaved: msg("admin.site.editor.pages.order_saved", "Order saved."),
  noHome: msg(
    "admin.site.editor.pages.no_home",
    "No home page yet: the site cannot be published until one is chosen.",
  ),
};

/** Left out of the next publish, part of it, or part of a publish after a time. */
export function PageStatus({ page }: { page: PageDoc }) {
  const t = useT();
  const f = useFormat();
  const ctx = useEventCtx();
  const now = useNow();
  if (page.status !== "published")
    return (
      <Badge tone="neutral">
        <CircleDashed aria-hidden="true" />
        {t(PAGE_NOT_IN_NEXT)}
      </Badge>
    );
  const at = typeof page.publishedAt === "string" ? page.publishedAt : null;
  if (at && Date.parse(at) > now)
    return (
      <Badge tone="info">
        <CalendarClock aria-hidden="true" />
        {t(PL.scheduled, { when: f.dateTime(at, ctx.timeZone) })}
      </Badge>
    );
  return (
    <Badge tone="success">
      <CircleCheck aria-hidden="true" />
      {t(PL.next)}
    </Badge>
  );
}

/** `{ locale: slug }` with each slug made unique among the other pages' slugs of its locale. */
function freeSlugs(slug: unknown, pages: readonly PageDoc[]): Record<string, string> {
  const out: Record<string, string> = {};
  const map = slug && typeof slug === "object" ? (slug as Record<string, string>) : {};
  for (const [l, s] of Object.entries(map)) {
    const taken = new Set(pages.map((p) => (p.slug as Record<string, string> | undefined)?.[l]));
    let candidate = `${s}-copy`.slice(0, 120);
    for (let n = 2; taken.has(candidate); n++) candidate = `${s}-copy-${n}`;
    out[l] = candidate;
  }
  return out;
}

export function PagesScreen() {
  const t = useT();
  const toast = useToast();
  const ctx = useEventCtx();
  const pages = usePagesDraft();
  const store = useDraftStore();
  const actions = useDraftActions();
  const site = useSiteOrNull();
  const access = useEditAccess();
  const navigate = useNavigate();
  const params = useParams({ strict: false }) as Record<string, string>;
  const setHome = useSetHomePage(ctx.event.id);
  const edit = access === "edit";
  useDocumentTitle(t(PL.title));
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<PageDoc | null>(null);
  // The order shown while a reorder is on its way.
  const [order, setOrder] = useState<PageDoc[] | null>(null);
  useEffect(() => setOrder(null), [pages]);
  const shown = order ?? pages;
  const locales = ctx.locales;
  const titleOf = (p: PageDoc) => pickText(p.title, locales) ?? t(PL.untitled);
  const editorLink = (p: PageDoc) => ({
    to: "/o/$org/e/$event/ed/$edition/site/pages/$page" as const,
    params: { ...params, page: p.id } as never,
  });

  // What an action on the list could not do, shown above the list until the next action.
  const [failure, setFailure] = useState<unknown>(null);
  const fail = (err: unknown) => setFailure(err);

  const reorder = async (next: PageDoc[]) => {
    setOrder(next);
    setFailure(null);
    try {
      await actions.flush();
      // Keep the positions the pages had, in the new order.
      const positions = next.map((p) => Number(p.position) || 0).sort((a, b) => a - b);
      const distinct = positions.every((p, i) => i === 0 || p > positions[i - 1]!);
      await api.pages.reorder({
        items: next.map((p, i) => ({ id: p.id, position: distinct ? positions[i]! : i })),
      });
      await store.reloadPages();
      toast({ title: t(PL.orderSaved), tone: "success" });
    } catch (err) {
      setOrder(null);
      fail(err);
    }
  };

  const duplicate = async (p: PageDoc) => {
    setFailure(null);
    try {
      await actions.flush();
      const copy = (await api.pages.create(
        {
          title: Object.fromEntries(
            Object.entries((p.title as Record<string, string>) ?? {}).map(([l, v]) => [
              l,
              t(PL.copyTitle, { title: v }),
            ]),
          ),
          slug: freeSlugs(p.slug, pages),
          ...(p.seoTitle ? { seoTitle: p.seoTitle } : {}),
          ...(p.seoDescription ? { seoDescription: p.seoDescription } : {}),
          ...(p.seoImageId ? { seoImageId: p.seoImageId } : {}),
          ...(p.noindex ? { noindex: true } : {}),
          status: "draft",
          position: nextPosition(pages),
          blocks: (p.blocks ?? []).map(copyBlock),
        } as never,
        { event: ctx.event.id },
      )) as unknown as PageDoc;
      store.replace(copy);
      toast({ title: t(PL.duplicated), tone: "success" });
    } catch (err) {
      fail(err);
    }
  };

  const remove = async (p: PageDoc) => {
    setFailure(null);
    try {
      await actions.flush();
      const base = store.base(pageKey(p.id)) ?? p;
      await api.pages.delete(p.id, { ifMatch: base.updatedAt } as never);
      store.forget(pageKey(p.id));
      toast({ title: t(PL.deleted), tone: "success" });
    } catch (err) {
      fail(err);
    } finally {
      setDeleting(null);
    }
  };

  const makeHome = async (p: PageDoc) => {
    setFailure(null);
    try {
      await setHome(p.id, { [ctx.defaultLocale]: ctx.event.slug });
      toast({ title: t(PL.homeSet, { title: titleOf(p) }), tone: "success" });
    } catch (err) {
      fail(err);
    }
  };

  const row = (p: PageDoc, handle?: ReactNode, moveButtons?: ReactNode) => {
    const home = site?.homePageId === p.id;
    const slug = pickText(p.slug, [ctx.defaultLocale]);
    return (
      <div className="flex items-center gap-2 rounded-md border bg-surface px-2 py-2 sm:gap-3 sm:px-3">
        {handle}
        <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground [&_svg]:size-4">
          {home ? <House aria-hidden="true" /> : <FileText aria-hidden="true" />}
        </span>
        <span className="flex min-w-0 flex-1 flex-col items-start">
          <Link {...editorLink(p)} className="max-w-full truncate font-medium hover:underline">
            {titleOf(p)}
          </Link>
          <span className="max-w-full truncate font-mono text-xs text-muted-foreground">
            {home ? "/" : `/${slug ?? ""}`}
            {home && slug ? <span className="opacity-60"> · /{slug}</span> : null}
          </span>
        </span>
        <span className="hidden flex-wrap items-center justify-end gap-1.5 sm:flex">
          {home ? (
            <Badge tone="primary">
              <House aria-hidden="true" />
              {t(PL.home)}
            </Badge>
          ) : null}
          <PageStatus page={p} />
        </span>
        {moveButtons}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t(PL.actions, { title: titleOf(p) })}
            >
              <MoreHorizontal aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem onSelect={() => void navigate(editorLink(p))}>
              <PencilLine aria-hidden="true" />
              {t(PL.open)}
            </DropdownMenuItem>
            {edit ? (
              <>
                <DropdownMenuItem disabled={home} onSelect={() => void makeHome(p)}>
                  <House aria-hidden="true" />
                  {t(PL.makeHome)}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void duplicate(p)}>
                  <Copy aria-hidden="true" />
                  {t(PL.duplicate)}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onSelect={() => setDeleting(p)}
                  className="text-destructive data-[highlighted]:text-destructive"
                >
                  <Trash2 aria-hidden="true" />
                  {t(PL.delete)}
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    );
  };

  return (
    <>
      <PageHeader
        heading="h2"
        title={<span id="site-pages-title">{t(PL.title)}</span>}
        primaryAction={
          edit ? (
            <PrimaryActionButton onClick={() => setCreating(true)}>
              <Plus aria-hidden="true" />
              <span>{t(NP.open)}</span>
            </PrimaryActionButton>
          ) : null
        }
      />
      <section aria-labelledby="site-pages-title" className="flex flex-col gap-4">
        {failure ? <Alert tone="danger">{errorMessage(t, failure)}</Alert> : null}
        {pages.length > 0 && site && !site.homePageId ? (
          <p className="text-sm text-warning" role="note">
            {t(PL.noHome)}
          </p>
        ) : null}
        {pages.length === 0 ? (
          <EmptyState
            icon={<FilePlus2 />}
            title={t(PL.empty)}
            description={edit ? t(PL.emptyHint) : undefined}
            action={
              edit ? (
                <Button onClick={() => setCreating(true)}>
                  <Plus aria-hidden="true" />
                  {t(NP.open)}
                </Button>
              ) : undefined
            }
          />
        ) : edit ? (
          <SortableList<PageDoc>
            items={shown}
            getId={(p) => p.id}
            itemLabel={titleOf}
            onReorder={(next) => void reorder(next)}
            renderItem={({ item, handle, moveButtons }) => row(item, handle, moveButtons)}
          />
        ) : (
          <ul className="flex flex-col gap-1.5">
            {shown.map((p) => (
              <li key={p.id}>{row(p)}</li>
            ))}
          </ul>
        )}
        <NewPageDialog open={creating} onOpenChange={setCreating} />
        <ConfirmDialog
          open={deleting !== null}
          onOpenChange={(o) => !o && setDeleting(null)}
          title={deleting ? t(PL.deleteTitle, { title: titleOf(deleting) }) : ""}
          description={t(PL.deleteBody)}
          confirmLabel={t(PL.delete)}
          cancelLabel={t(PL.cancel)}
          destructive
          onConfirm={() => (deleting ? remove(deleting) : undefined)}
        >
          {deleting && site?.homePageId === deleting.id ? (
            <p className="text-sm text-warning">{t(PL.deleteHome)}</p>
          ) : null}
        </ConfirmDialog>
      </section>
    </>
  );
}

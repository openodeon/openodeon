/**
 * One banner: the event's `Promo` (its name, partner, image and link per language) and its
 * `PromoEntry` in the edition open (where it runs, between which dates, and whether it is public),
 * in one form with one save bar. A banner the event has but this edition does not run can be added
 * to it; removing it from the edition keeps it in the event. `promos/new` creates a banner and
 * puts it in the edition.
 *
 * The form edits one item made of both: its fields are the promo's and the entry's, a save sends
 * each its part with its own version, and either one changed elsewhere opens the editor's
 * "changed elsewhere" choice. A write of the promo, or of its image's alt text, touches its
 * entries (`odeon_promo_changed`): they get a new version without changing. So a save sends the
 * entry first, reads it again after the promo, and a write refused as changed elsewhere is sent
 * again with the new version when what the item holds is unchanged (`sendFresh`). When one part
 * is saved and the other refused, the form goes on from the saved part with the other's edits
 * kept, and says so. When adding a new banner to the edition fails, what was chosen for it stays
 * in the form, ready to add again.
 */
import { msg } from "@openodeon/i18n";
import { canonicalJson, Promo, PromoEntry } from "@openodeon/schema";
import type { PromoEntryResource, PromoResource } from "@openodeon/sdk";
import { Alert, Button, ConfirmDialog, useToast } from "@openodeon/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { CalendarPlus, Trash2, Undo2 } from "lucide-react";
import { useContext, useMemo, useState, type ReactNode } from "react";
import { WithAuditLog } from "../../audit/audit.tsx";
import { api, errorCode } from "../../api/client.ts";
import { newUuid } from "../../api/uuid.ts";
import { useOrg } from "../../auth/session.tsx";
import { listAll, pickText, useEventCtx } from "../../content/context.tsx";
import { useLatest } from "../../shell/latest.ts";
import { promoKeys } from "./queries.ts";
import { EntityEditor } from "../../content/editor.tsx";
import { useMayDelete } from "../../content/published-entries.ts";
import type { Resource, ResourceApi } from "../../content/resources.ts";
import { StatusActions, StatusBadge } from "../../content/status.tsx";
import type { FieldDesc } from "../../forms/describe.ts";
import { FieldRow, type CustomRow, type Values } from "../../forms/schema-form.tsx";
import { validateEntity, type FormErrors } from "../../forms/validate.ts";
import { errorMessage } from "../../i18n/errors.ts";
import { languageName, useI18n, useT } from "../../i18n/i18n.tsx";
import { Loading, LoadError, PageHeader, useDocumentTitle } from "../../shell/page.tsx";
import { useBasePath } from "../../routes/content.tsx";
import { useAudiencePaths } from "../paths.ts";
import { PromoImageRow, PromoPreview } from "./creative.tsx";
import { PL, PROMO_ENTRIES } from "./list.tsx";
import { ENTRY_FIELDS, ENTRY_KEYS, PROMO_FIELDS, PROMO_KEYS } from "./model.ts";
import { PlacementsWidget } from "./placements.tsx";
import { EditLocale } from "../../forms/widget.ts";
import { useMedia } from "../../media/by-id.ts";
import { keepSaved, noteDeleted, noteWritten } from "../../content/saved.ts";

export const PE = {
  title: msg("admin.promos.editor.title", "Banner"),
  newTitle: msg("admin.promos.editor.new", "New banner"),
  edition: msg("admin.promos.editor.edition", "In {edition}"),
  editionHelp: msg(
    "admin.promos.editor.edition_help",
    "Where and when this edition shows the banner. Another edition can run the same banner in other places, with its own dates.",
  ),
  notHere: msg(
    "admin.promos.editor.not_here",
    "{edition} does not run this banner. Its image and link stay the event's; add it to choose where it shows here.",
  ),
  add: msg("admin.promos.editor.add", "Add to {edition}"),
  added: msg("admin.promos.editor.added", "Added to this edition."),
  remove: msg("admin.promos.editor.remove", "Remove from this edition"),
  removeTitle: msg("admin.promos.editor.remove_title", "Remove “{name}” from {edition}?"),
  removeBody: msg(
    "admin.promos.editor.remove_body",
    "It stops showing in this edition, on the website and in the app. The banner stays in the event with its image and link, and can be added again.",
  ),
  removed: msg("admin.promos.editor.removed", "Removed from this edition."),
  deleteBanner: msg("admin.promos.editor.delete", "Delete the banner"),
  deleteTitle: msg("admin.promos.editor.delete_title", "Delete “{name}”?"),
  deleteBody: msg(
    "admin.promos.editor.delete_body",
    "It disappears from every edition of the event, on the website and in the app. You can restore it from the deleted banners, without the editions it was in.",
  ),
  deleted: msg("admin.promos.editor.deleted", "Banner deleted."),
  cancel: msg("admin.status.cancel", "Cancel"),
  liveAtOnce: msg(
    "admin.promos.editor.live_at_once",
    "This banner is published in this edition: changes you save here are live at once, without publishing the website or the app.",
  ),
  altMissing: msg(
    "admin.promos.editor.alt_missing",
    "Before this banner can be published, its image in {language} needs an alternative text: the sentence read to people who cannot see it.",
  ),
  altOpen: msg("admin.promos.editor.alt_open", "Write it on the image's page"),
  preview: msg("admin.promos.preview", "Preview"),
  previewHelp: msg(
    "admin.promos.preview_help",
    "This banner as it shows, at the width of the content. Which banner a place shows when several run there is drawn by weight on the website and in the app.",
  ),
  entryFailed: msg(
    "admin.promos.editor.entry_failed",
    "The banner is created, but it could not be added to this edition: {reason}",
  ),
  pending: msg(
    "admin.promos.editor.pending",
    "{edition} does not run this banner yet: adding it failed. What you chose below is kept; add it again when it is right.",
  ),
  partial: msg(
    "admin.promos.editor.partial",
    "Where and when the banner runs in {edition} is saved. Its name, partner, image or link is not: {reason}",
  ),
};

/** What a promo holds, and an entry: a new version with the same is only a touch. */
const PROMO_STATE = PROMO_KEYS;
const ENTRY_STATE = [...ENTRY_KEYS, "status", "publishedAt"];

const sameState = (a: Resource, b: Resource, keys: readonly string[]) =>
  keys.every((k) => canonicalJson(a[k] ?? null) === canonicalJson(b[k] ?? null));

/**
 * Sends a write with the version of `stored`. Refused as changed elsewhere, reads the item again
 * and sends once more with the new version when what `keys` hold is the same: the change was a
 * touch (a write of the promo or of its image's alt text), not someone's edit.
 */
async function sendFresh<R extends { updatedAt: string }, T>(
  stored: R,
  keys: readonly string[],
  read: () => Promise<R>,
  send: (ifMatch: string) => Promise<T>,
): Promise<T> {
  try {
    return await send(stored.updatedAt);
  } catch (err) {
    if (errorCode(err) !== "version_mismatch") throw err;
    const now = await read();
    if (!sameState(now as never, stored as never, keys)) throw err;
    return send(now.updatedAt);
  }
}

/**
 * The entry as it is now, after a write of its promo touched it: its new version when nothing else
 * changed, else the one it had, so the next write of it is refused as changed elsewhere.
 */
async function touched(entry: PromoEntryResource): Promise<PromoEntryResource> {
  try {
    const now = await api.promoEntries.get(entry.id);
    return sameState(now as never, entry as never, ENTRY_STATE) ? now : entry;
  } catch {
    return entry;
  }
}

type Combined = Resource & {
  _promo: PromoResource;
  _entry: PromoEntryResource | null;
  /** What was chosen for an entry that could not be created: kept to add it again. */
  _pending?: Values;
};

/**
 * The promo and its entry as one item: the entry's fields beside the promo's, the newer time.
 * Without an entry, `pending` stands for its fields.
 */
function combine(
  promo: PromoResource,
  entry: PromoEntryResource | null,
  pending?: Values,
): Combined {
  const updatedAt =
    entry && Date.parse(entry.updatedAt) > Date.parse(promo.updatedAt)
      ? entry.updatedAt
      : promo.updatedAt;
  return {
    ...promo,
    ...(entry
      ? {
          placements: entry.placements,
          ...(entry.startsAt ? { startsAt: entry.startsAt } : {}),
          ...(entry.endsAt ? { endsAt: entry.endsAt } : {}),
          status: entry.status,
          ...(entry.publishedAt ? { publishedAt: entry.publishedAt } : {}),
        }
      : !entry && pending
        ? pending
        : {}),
    updatedAt,
    _promo: promo,
    _entry: entry,
    ...(!entry && pending ? { _pending: pending } : {}),
  };
}

const pick = (values: Values, keys: readonly string[]) =>
  Object.fromEntries(Object.entries(values).filter(([k]) => keys.includes(k)));

/** A row of the form that holds no value of its own: a section drawn between the fields. */
const section = (name: string): FieldDesc => ({
  name,
  kind: "json",
  label: { text: "" },
  translatable: false,
  required: false,
  multiple: false,
});

/** The entry of `promoId` in an edition, or null. */
async function entryOf(editionId: string, promoId: string) {
  const entries = (await listAll(api.promoEntries.list as never, {
    edition: editionId,
  })) as unknown as PromoEntryResource[];
  return entries.find((e) => e.promoId === promoId) ?? null;
}

export function PromoScreen({ promoId }: { promoId: string }) {
  const t = useT();
  const { locale: ui } = useI18n();
  const toast = useToast();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const paths = useAudiencePaths();
  const base = useBasePath();
  const edition = ctx.edition!;
  const editionName =
    pickText(edition.name, [ui, ...ctx.locales]) ?? edition.startsOn?.slice(0, 4) ?? "";
  const id = promoId === "new" ? null : promoId;
  const itemKey = promoKeys.itemIn(org.id, id, edition.id);
  const q = useQuery({
    queryKey: itemKey,
    queryFn: async () => {
      const [promo, entry] = await Promise.all([api.promos.get(id!), entryOf(edition.id, id!)]);
      // What was chosen for an entry that could not be created stays until it is.
      return combine(promo, entry, qc.getQueryData<Combined>(itemKey)?._pending);
    },
    enabled: id !== null,
  });
  const item = id ? q.data : undefined;
  const entry = item?._entry ?? null;
  const sourceImage = item?._promo.imageId[ctx.defaultLocale];
  const { media: sourceMedia } = useMedia(sourceImage);
  const pending = entry ? undefined : item?._pending;
  const name = item ? item.name : "";
  useDocumentTitle(id ? String(name) || t(PE.title) : t(PE.newTitle));
  const [confirm, setConfirm] = useState<"remove" | "delete" | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const canWrite = can("content:write");
  const canPublish = can("content:publish");
  // Deleting the banner deletes its entries in every edition.
  const mayDelete = useMayDelete(PROMO_ENTRIES);
  // The version the form edits, for the checks: the item as last read or saved.
  const current = useLatest(item);

  const refresh = (saved?: Combined | null) => {
    if (!saved) {
      noteWritten(qc, org.id, "promos");
      return;
    }
    keepSaved(qc, org.id, "promos", saved._promo as unknown as Resource);
    if (saved._entry) keepSaved(qc, org.id, "promo-entries", saved._entry as unknown as Resource);
    const key = promoKeys.itemIn(org.id, saved.id, edition.id);
    // The banner as another edition's page reads it, with that edition's entry.
    void qc.invalidateQueries({
      queryKey: promoKeys.item(org.id, saved.id),
      predicate: (q) => q.queryKey.length > key.length - 1 && q.queryKey.at(-1) !== edition.id,
    });
    void qc.cancelQueries({ queryKey: key });
    qc.setQueryData(key, saved);
  };

  /** Adds the banner to the edition: with what was kept for it, else in the block slot. */
  const addToEdition = async (values?: Values) => {
    if (!item) return;
    setFailure(null);
    const kept = item._pending ? clean(pick(values ?? item._pending, ENTRY_KEYS)) : null;
    try {
      const created = await api.promoEntries.create({
        editionId: edition.id,
        promoId: item.id,
        ...(kept ? { placements: [], ...kept } : { placements: [{ slot: "block", weight: 1 }] }),
      } as Parameters<typeof api.promoEntries.create>[0]);
      toast({ title: t(PE.added), tone: "success" });
      refresh(combine(item._promo, created));
    } catch (err) {
      setFailure(err);
    }
  };

  // By whether the entry's fields are there, not by the entry: a new list of fields restarts the
  // form, and the edits of a part not yet saved would go.
  const entryShown = id === null || Boolean(entry) || Boolean(pending);
  const fields = useMemo(
    () => [
      ...PROMO_FIELDS,
      section("_edition"),
      ...(entryShown ? ENTRY_FIELDS : []),
      section("_preview"),
    ],
    [entryShown],
  );
  /** The rows' buttons add the banner as the item is when they are pressed. */
  const add = useLatest(addToEdition);
  const custom = useMemo((): Record<string, CustomRow> => {
    const byName = (n: string) => ENTRY_FIELDS.find((f) => f.name === n)!;
    const imageField = PROMO_FIELDS.find((f) => f.name === "imageId")!;
    return {
      imageId: {
        covers: ["imageId"],
        render: (a) => <PromoImageRow field={imageField} {...a} locales={ctx.locales} />,
      },
      _edition: {
        covers: ENTRY_KEYS,
        render: (a) => (
          <Section
            heading={t(PE.edition, { edition: editionName })}
            description={t(PE.editionHelp)}
          >
            {id === null || entry ? (
              <EntryFields
                placements={byName("placements")}
                startsAt={byName("startsAt")}
                endsAt={byName("endsAt")}
                locales={ctx.locales}
                {...a}
              />
            ) : pending ? (
              <div className="flex flex-col gap-4" data-testid="promo-pending">
                <Alert tone="warning">{t(PE.pending, { edition: editionName })}</Alert>
                <EntryFields
                  placements={byName("placements")}
                  startsAt={byName("startsAt")}
                  endsAt={byName("endsAt")}
                  locales={ctx.locales}
                  {...a}
                />
                {canWrite ? (
                  <Button
                    type="button"
                    variant="secondary"
                    className="self-start"
                    onClick={() => void add.current(a.values)}
                  >
                    <CalendarPlus aria-hidden="true" />
                    {t(PE.add, { edition: editionName })}
                  </Button>
                ) : null}
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-3 rounded-md border border-dashed p-4">
                <p className="min-w-56 flex-1 text-sm text-muted-foreground">
                  {t(PE.notHere, { edition: editionName })}
                </p>
                {canWrite ? (
                  <Button type="button" variant="secondary" onClick={() => void add.current()}>
                    <CalendarPlus aria-hidden="true" />
                    {t(PE.add, { edition: editionName })}
                  </Button>
                ) : null}
              </div>
            )}
          </Section>
        ),
      },
      _preview: {
        covers: [],
        render: ({ values }) => (
          <Section heading={t(PE.preview)} description={t(PE.previewHelp)}>
            <PromoPreview
              images={values.imageId as Record<string, string> | undefined}
              locales={ctx.locales}
            />
          </Section>
        ),
      },
    };
  }, [t, ctx.locales, editionName, id, entry, pending, canWrite, add]);

  /** The checks of both parts, each against its own schema, as they would be stored. */
  const validate = (values: Values): FormErrors => {
    const stored = current.current;
    const promoDoc = {
      ...(stored?._promo ?? { id: newUuid(), eventId: ctx.event.id, schemaVersion: 1 }),
      ...Object.fromEntries(PROMO_KEYS.map((k) => [k, values[k]])),
    };
    const errors = validateEntity(Promo.schema, Promo.name, PROMO_FIELDS, clean(promoDoc));
    if (stored && !stored._entry && !stored._pending) return errors;
    const entryDoc = {
      ...(stored?._entry ?? {
        id: newUuid(),
        editionId: edition.id,
        promoId: stored?.id ?? newUuid(),
        status: "draft",
        schemaVersion: 1,
      }),
      ...Object.fromEntries(ENTRY_KEYS.map((k) => [k, values[k]])),
    };
    return {
      ...errors,
      ...validateEntity(PromoEntry.schema, PromoEntry.name, ENTRY_FIELDS, clean(entryDoc)),
    };
  };

  const back = { to: paths.promos, label: t(PL.title) };
  if (id && q.isLoading) return <Loading shape="form" />;
  if (id && q.error && !q.data)
    return (
      <>
        <PageHeader back={back} title={t(PE.title)} />
        <LoadError error={q.error} retry={() => void q.refetch()} />
      </>
    );

  // Publishing needs the alt text of the default language's image, in that language.
  const altMissing =
    Boolean(entry) &&
    sourceMedia !== undefined &&
    !pickText((sourceMedia.alt as Record<string, string> | undefined) ?? {}, [
      ctx.defaultLocale,
    ])?.trim();
  const altAlert = (
    <Alert tone="warning">
      {t(PE.altMissing, { language: languageName(ctx.defaultLocale, ui) })}{" "}
      <Link to={`${base}/media/${sourceImage}`} className="font-medium underline">
        {t(PE.altOpen)}
      </Link>
    </Alert>
  );
  // The entry's state, each sent again with its new version when only a touch changed it.
  const fresh = <T,>(send: (ifMatch: string) => Promise<T>) =>
    sendFresh(entry!, ENTRY_STATE, () => api.promoEntries.get(entry!.id), send);
  const entryOps = {
    ...(api.promoEntries as unknown as ResourceApi),
    publish: async (entryId: string) => {
      try {
        return await fresh((ifMatch) => api.promoEntries.publish(entryId, { ifMatch }));
      } catch (err) {
        if (errorCode(err) === "promo_image_alt_missing") setFailure(err);
        throw err;
      }
    },
    unpublish: (entryId: string) =>
      fresh((ifMatch) => api.promoEntries.unpublish(entryId, { ifMatch })),
    schedule: (entryId: string, body: { publishedAt: string }) =>
      fresh((ifMatch) => api.promoEntries.schedule(entryId, body, { ifMatch })),
  } as unknown as ResourceApi;
  const canRemove = canWrite && entry !== null && (entry.status !== "published" || canPublish);
  const canDelete =
    canWrite && (!entry || entry.status !== "published" || canPublish) && mayDelete(item?.id ?? "");

  return (
    <>
      <PageHeader
        back={back}
        title={id ? String(name) || t(PE.title) : t(PE.newTitle)}
        badge={
          entry ? <StatusBadge item={entry as unknown as Resource} timeZone={ctx.timeZone} /> : null
        }
      />
      <WithAuditLog entityId={id}>
        <EntityEditor
          entityName={Promo.name}
          schemaVersion={Promo.schemaVersion}
          schema={Promo.schema}
          fields={fields}
          resource={item}
          base={{ placements: [{ slot: "block", weight: 1 }] }}
          locales={ctx.locales}
          defaultLocale={ctx.defaultLocale}
          canWrite={canWrite}
          countMissing={false}
          custom={custom}
          validate={validate}
          create={async (values) => {
            const promo = await api.promos.create(clean(pick(values, PROMO_KEYS)) as never, {
              event: ctx.event.id,
            });
            const wanted = { placements: [], ...clean(pick(values, ENTRY_KEYS)) };
            try {
              const created = await api.promoEntries.create({
                ...wanted,
                editionId: edition.id,
                promoId: promo.id,
              } as Parameters<typeof api.promoEntries.create>[0]);
              return combine(promo, created);
            } catch (err) {
              toast({ title: t(PE.entryFailed, { reason: errorMessage(t, err) }), tone: "danger" });
              return combine(promo, null, wanted);
            }
          }}
          update={async (_id, patch, _ifMatch, stored) => {
            const was = stored as Combined;
            const promoPatch = pick(patch, PROMO_KEYS);
            const entryPatch = pick(patch, ENTRY_KEYS);
            let promo = was._promo;
            let saved = was._entry;
            // The entry first: the promo's write touches it.
            if (Object.keys(entryPatch).length && saved) {
              const from = saved;
              saved = await sendFresh(
                from,
                ENTRY_STATE,
                () => api.promoEntries.get(from.id),
                (ifMatch) => api.promoEntries.update(from.id, entryPatch as never, { ifMatch }),
              );
            } else if (Object.keys(entryPatch).length && was._pending) {
              saved = await api.promoEntries.create({
                ...clean({ ...was._pending, ...entryPatch }),
                editionId: edition.id,
                promoId: promo.id,
              } as Parameters<typeof api.promoEntries.create>[0]);
            }
            if (Object.keys(promoPatch).length) {
              const from = promo;
              try {
                promo = await sendFresh(
                  from,
                  PROMO_STATE,
                  () => api.promos.get(from.id),
                  (ifMatch) => api.promos.update(from.id, promoPatch as never, { ifMatch }),
                );
              } catch (err) {
                // The entry is saved: the form goes on from it, with the promo's edits kept.
                if (saved !== was._entry) {
                  refresh(combine(was._promo, saved, saved ? undefined : was._pending));
                  toast({
                    title: t(PE.partial, { edition: editionName, reason: errorMessage(t, err) }),
                    tone: "info",
                  });
                }
                throw err;
              }
              if (saved) saved = await touched(saved);
            }
            return combine(promo, saved, saved ? undefined : was._pending);
          }}
          reload={async (itemId) => {
            const [promo, found] = await Promise.all([
              api.promos.get(itemId),
              entryOf(edition.id, itemId),
            ]);
            return combine(promo, found);
          }}
          onSaved={async (saved, created) => {
            refresh(saved as Combined);
            if (created) await navigate({ to: paths.promo(saved.id), replace: true });
          }}
          header={
            item ? (
              <div className="flex flex-col gap-3">
                {entry?.status === "published" ? (
                  <Alert tone="info">{t(PE.liveAtOnce)}</Alert>
                ) : null}
                {altMissing || errorCode(failure) === "promo_image_alt_missing" ? (
                  <div data-testid="promo-alt-missing">{altAlert}</div>
                ) : failure ? (
                  <Alert tone="danger">{errorMessage(t, failure)}</Alert>
                ) : null}
              </div>
            ) : null
          }
          actions={
            item ? (
              <>
                {entry ? (
                  <StatusActions
                    item={entry as unknown as Resource}
                    name={String(name) || t(PE.title)}
                    ops={entryOps}
                    hasStatus
                    canPublish={canPublish}
                    canDelete={false}
                    canRestore={false}
                    timeZone={ctx.timeZone}
                    onDone={(next) => {
                      if (next) setFailure(null);
                      refresh(
                        next ? combine(item._promo, next as unknown as PromoEntryResource) : null,
                      );
                    }}
                  />
                ) : null}
                {canRemove ? (
                  <Button variant="outline" onClick={() => setConfirm("remove")}>
                    <Undo2 aria-hidden="true" />
                    {t(PE.remove)}
                  </Button>
                ) : null}
                {canDelete ? (
                  <Button
                    variant="ghost"
                    className="text-destructive"
                    onClick={() => setConfirm("delete")}
                  >
                    <Trash2 aria-hidden="true" />
                    {t(PE.deleteBanner)}
                  </Button>
                ) : null}
              </>
            ) : null
          }
        />
      </WithAuditLog>
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={
          confirm === "remove"
            ? t(PE.removeTitle, { name: String(name), edition: editionName })
            : t(PE.deleteTitle, { name: String(name) })
        }
        description={confirm === "remove" ? t(PE.removeBody) : t(PE.deleteBody)}
        confirmLabel={confirm === "remove" ? t(PE.remove) : t(PE.deleteBanner)}
        cancelLabel={t(PE.cancel)}
        destructive
        onConfirm={async () => {
          if (!item) return;
          setFailure(null);
          try {
            if (confirm === "remove" && entry) {
              await fresh((ifMatch) => api.promoEntries.delete(entry.id, { ifMatch }));
              toast({ title: t(PE.removed), tone: "success" });
              refresh(combine(item._promo, null));
            } else if (confirm === "delete") {
              await sendFresh(
                item._promo,
                PROMO_STATE,
                () => api.promos.get(item.id),
                (ifMatch) => api.promos.delete(item.id, { ifMatch }),
              );
              toast({ title: t(PE.deleted), tone: "success" });
              await navigate({ to: paths.promos });
              noteDeleted(qc, org.id, "promos");
            }
          } catch (err) {
            setFailure(err);
          }
        }}
      />
    </>
  );
}

/** A value without its empty parts, as it is stored. */
function clean(v: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined && x !== null));
}

/** A part of the form under a heading of its own. */
function Section({
  heading,
  description,
  children,
}: {
  heading: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-4 border-t pt-5">
      <div className="flex flex-col gap-1">
        <h2 className="text-sm font-semibold">{heading}</h2>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      {children}
    </section>
  );
}

/** The entry's fields: where it runs, then its dates side by side. */
function EntryFields({
  placements,
  startsAt,
  endsAt,
  locales,
  values,
  set,
  errors,
  disabled,
}: {
  placements: FieldDesc;
  startsAt: FieldDesc;
  endsAt: FieldDesc;
  locales: string[];
  values: Values;
  set: (name: string, value: unknown) => void;
  errors: FormErrors;
  disabled: boolean;
}) {
  const locale = useContext(EditLocale) ?? locales[0] ?? "";
  const row = (f: FieldDesc, widget?: typeof PlacementsWidget) => (
    <FieldRow
      field={f}
      value={values[f.name]}
      onChange={(v) => set(f.name, v)}
      error={errors[f.name]}
      locales={locales}
      locale={locale}
      disabled={disabled}
      inRow={!widget}
      {...(widget ? { widget } : {})}
    />
  );
  return (
    <div className="flex flex-col gap-5">
      {row(placements, PlacementsWidget)}
      <div className="grid items-start gap-x-4 gap-y-5 sm:grid-cols-2">
        {row(startsAt)}
        {row(endsAt)}
      </div>
    </div>
  );
}

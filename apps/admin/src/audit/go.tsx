/**
 * `/o/<org>/go/<type>/<id>`: opens an entity's page from anywhere (the audit log), finding the
 * event and edition it belongs to through the API.
 */
import { msg } from "@openodeon/i18n";
import { Alert, Button } from "@openodeon/ui";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { api, errorCode } from "../api/client.ts";
import { useOrg } from "../auth/session.tsx";
import { auditKeys } from "./queries.ts";
import { useT } from "../i18n/i18n.tsx";
import { Loading, LoadError, PageHeader, useDocumentTitle } from "../shell/page.tsx";
import { A, ENTITY_GROUPS, entityPath } from "./audit.tsx";

const G = {
  title: msg("admin.go.title", "No page for this item"),
  none: msg("admin.go.none", "This item has no page in the admin."),
};

type Item = Record<string, unknown> & { id: string };
type Getter = { get: (id: string) => Promise<Item> };
const group = (g: string) => (api as unknown as Record<string, Getter>)[g]!;

async function firstEdition(eventId: string): Promise<string | undefined> {
  const page = await api.editions.list({ event: eventId, sort: "-startsOn", limit: 1 });
  return page.items[0]?.id;
}

/** The admin path of an entity, or null when it has none. */
async function resolve(orgSlug: string, type: string, id: string): Promise<string | null> {
  const g = ENTITY_GROUPS[type];
  // An order is read with what hangs off it: the order itself is one part of the answer.
  const read = g ? await group(g).get(id) : null;
  const item = type === "order" && read ? (read.order as Item) : read;
  let eventId = typeof item?.eventId === "string" ? item.eventId : undefined;
  let editionId = typeof item?.editionId === "string" ? item.editionId : undefined;
  if (type === "event") eventId = id;
  if (type === "edition") editionId = id;
  // The app and the website are one per event, and a link of the log names that event (as their
  // entries do before their first write). Their own id names no event: no page.
  const ofEvent = type === "app" || type === "site";
  if (ofEvent) {
    const found = await api.events.get(id).catch((err: unknown) => {
      if (errorCode(err) === "not_found") return null;
      throw err;
    });
    if (!found) return null;
    eventId = found.id;
  }
  if (editionId && !eventId) eventId = (await api.editions.get(editionId)).eventId;
  if (type === "collection_item" && item)
    eventId = (await api.collections.get(String(item.collectionId))).eventId;
  // Organization-wide items (media, glossary terms) open under the first event.
  if (!eventId) eventId = (await api.events.list({ limit: 1 })).items[0]?.id;
  if (!eventId) return null;
  const event = await api.events.get(eventId);
  const e = `/o/${orgSlug}/e/${event.slug}`;
  if (type === "event") return `${e}/settings`;
  editionId ??= await firstEdition(eventId);
  if (!editionId) return e;
  const base = `${e}/ed/${editionId}`;
  if (ofEvent) return `${base}/${type}`;
  if (type === "collection_item" && item)
    return `${base}/collections/${String(item.collectionId)}/items/${id}`;
  if (type === "glossary_term") return `${base}/glossary`;
  // A map's shape opens its map in the editor, selected.
  if (type === "map_feature" && item) return `${base}/maps/${String(item.mapId)}?feature=${id}`;
  // A form's notifications are on its Settings tab.
  if (type === "form_settings" && item) return `${base}/forms/${String(item.formId)}?tab=settings`;
  // A promo's entry opens its promo, which edits both.
  if (type === "promo_entry" && item) return `${base}/promos/${String(item.promoId)}`;
  // What a visitor sent opens in the inbox of the event's forms, narrowed to its form and
  // whatever its state: the notification mail of a submission links here.
  if (type === "form_submission" && item) {
    return `${base}/forms/inbox?status=all&form=${String(item.formId)}&submission=${id}`;
  }
  return entityPath(base, type, id);
}

export function GoToEntityPage({ type, id }: { type: string; id: string }) {
  const t = useT();
  const { org } = useOrg();
  const navigate = useNavigate();
  const q = useQuery({
    queryKey: auditKeys.go(org.id, type, id),
    queryFn: () => resolve(org.slug, type, id),
    retry: false,
  });
  useEffect(() => {
    if (!q.data) return;
    // A path may carry a search (a form's tab, what the inbox shows): the router takes it apart.
    const [to, query] = q.data.split("?");
    const search = query ? Object.fromEntries(new URLSearchParams(query)) : undefined;
    void navigate({ to: to!, ...(search ? { search: search as never } : {}), replace: true });
  }, [q.data, navigate]);
  const none = q.data === null;
  useDocumentTitle(none ? t(G.title) : t(A.title));
  if (q.error) return <LoadError error={q.error} />;
  if (none)
    return (
      <>
        <PageHeader title={t(G.title)} />
        <Alert
          tone="info"
          action={
            <Button asChild size="sm" variant="outline">
              <Link to={`/o/${org.slug}/audit`}>{t(A.title)}</Link>
            </Button>
          }
        >
          {t(G.none)}
        </Alert>
      </>
    );
  return <Loading />;
}

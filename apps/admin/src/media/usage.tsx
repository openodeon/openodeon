/**
 * Where a media item is used (`GET /v1/media/{id}/usage`): the items referring to it, with
 * their kind, label and field, each linking to its editor. Shown on the item's page and in the
 * warning before deleting it.
 */
import { msg } from "@openodeon/i18n";
import type { MediaUsage } from "@openodeon/sdk";
import { Badge, Button } from "@openodeon/ui";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ENTITY_TYPES, entityPath } from "../audit/audit.tsx";
import { useOrg } from "../auth/session.tsx";
import { useEventCtx } from "../content/context.tsx";
import { mediaUsageQuery } from "./queries.ts";
import { useFormat } from "../i18n/format.ts";
import { languageName, useI18n, useT } from "../i18n/i18n.tsx";
import { useBasePath } from "../routes/content.tsx";
import { LoadError, Loading } from "../shell/page.tsx";

const MU = {
  inText: msg("admin.media.usage.in_text", "{field}, in the text ({languages})"),
  inTextAny: msg("admin.media.usage.in_text_any", "{field}, in the text"),
  inLanguages: msg("admin.media.usage.in_languages", "{field}, in {languages}"),
  draft: msg("enum.PublicationStatus.draft", "Draft"),
  more: msg("admin.media.usage.more", "Show more"),
};

/** The usage of a media item, a page at a time. */
export function useMediaUsage(id: string, pageSize = 10, enabled = true) {
  const { org } = useOrg();
  const ctx = useEventCtx();
  return useInfiniteQuery({
    // Labels in the content's language.
    ...mediaUsageQuery(org.id, id, pageSize, ctx.defaultLocale),
    enabled,
  });
}

/**
 * The admin path of a referring item: its editor directly when it belongs to the open event and
 * edition, otherwise through `/go/<type>/<id>`, which finds them.
 */
export function usageHref(
  u: Pick<MediaUsage, "entityType" | "id" | "eventId" | "editionId" | "collectionId">,
  at: { orgSlug: string; eventId: string; editionId: string | null; base: string },
): string {
  const go = `/o/${at.orgSlug}/go/${u.entityType}/${u.id}`;
  if (!at.editionId || u.eventId !== at.eventId) return go;
  if (u.editionId && u.editionId !== at.editionId) return go;
  if (u.entityType === "collection_item" && u.collectionId)
    return `${at.base}/collections/${u.collectionId}/items/${u.id}`;
  return entityPath(at.base, u.entityType, u.id) ?? go;
}

/** `$."booth"."plan"` → `booth / plan`: a custom item's path, readable. */
export function pathLabel(path: string): string {
  const keys = [...path.matchAll(/\."((?:[^"\\]|\\.)*)"/g)].map((m) =>
    m[1]!.replace(/\\(.)/g, "$1"),
  );
  return keys.length ? keys.join(" / ") : path;
}

/** The field an item refers through, as the interface names it. */
function useFieldText() {
  const t = useT();
  const f = useFormat();
  const { locale: ui } = useI18n();
  return (u: MediaUsage) => {
    if (u.kind === "collection") return u.fieldTitle ?? pathLabel(u.path ?? u.field);
    const field = u.fieldLabelId ? t(u.fieldLabelId) : u.field;
    // A translatable media field (a banner's image) names the languages that show the item.
    if (u.kind !== "markdown")
      return u.locales.length
        ? t(MU.inLanguages, { field, languages: f.list(u.locales.map((l) => languageName(l, ui))) })
        : field;
    return u.locales.length
      ? t(MU.inText, { field, languages: f.list(u.locales.map((l) => languageName(l, ui))) })
      : t(MU.inTextAny, { field });
  };
}

/** The items referring to a media item, with "Show more" while the API has more. */
export function MediaUsageList({ id, pageSize = 10 }: { id: string; pageSize?: number }) {
  const t = useT();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const base = useBasePath();
  const fieldText = useFieldText();
  const q = useMediaUsage(id, pageSize);
  if (q.isLoading) return <Loading shape="text" count={2} className="mt-2" />;
  if (q.error) return <LoadError error={q.error} retry={() => void q.refetch()} />;
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const at = {
    orgSlug: org.slug,
    eventId: ctx.event.id,
    editionId: ctx.edition?.id ?? null,
    base,
  };
  return (
    <div className="mt-2 flex flex-col gap-2">
      <ul
        className="flex max-h-60 flex-col gap-1.5 overflow-y-auto text-sm"
        data-testid="media-usage"
      >
        {items.map((u) => (
          <li
            key={`${u.resource}/${u.id}/${u.field}/${u.path ?? ""}`}
            className="flex flex-wrap items-baseline gap-x-1.5"
          >
            <span className="text-muted-foreground">
              {ENTITY_TYPES[u.entityType] ? t(ENTITY_TYPES[u.entityType]!) : u.entityType}
            </span>
            <Link
              to={usageHref(u, at)}
              className="font-medium text-foreground underline-offset-4 hover:underline"
            >
              <bdi>{u.label ?? u.id.slice(0, 8)}</bdi>
            </Link>
            <span className="text-muted-foreground">· {fieldText(u)}</span>
            {u.draft ? <Badge tone="neutral">{t(MU.draft)}</Badge> : null}
          </li>
        ))}
      </ul>
      {q.hasNextPage ? (
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() => void q.fetchNextPage()}
          disabled={q.isFetchingNextPage}
        >
          {t(MU.more)}
        </Button>
      ) : null}
    </div>
  );
}

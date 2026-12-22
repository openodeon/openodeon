/**
 * The activities of an edition: one row per activity entry, with the activity's picture, title and
 * participants, its type and length, how many sessions it has in the edition and the next one. The
 * type filter, beside the status, counts the edition's activities of each type. The event's
 * activities that are in no edition yet are added from the event, or created; the "All activities"
 * tab lists the event's.
 */
import { Alert, Button, Card, Dialog, OptionList } from "@openodeon/ui";
import { Link } from "@tanstack/react-router";
import { ListPlus, Plus } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { contentKeys } from "../content/queries.ts";
import { useWrite } from "../api/write.ts";
import { useOrg } from "../auth/session.tsx";
import { itemLabel, pickText, useEventCtx, useLookup } from "../content/context.tsx";
import { noteWritten } from "../content/saved.ts";
import { resourceApi, resourceByKey, type Resource } from "../content/resources.ts";
import { errorMessage } from "../i18n/errors.ts";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import { DataList, type Column, type Filter } from "../lists/data-list.tsx";
import { useNow } from "../shell/now.ts";
import { PageHeader, PrimaryActionButton, useDocumentTitle } from "../shell/page.tsx";
import { ResourceTabs, useBasePath } from "../routes/content.tsx";
import { nextSession, sessionsByActivity } from "./model.ts";
import { AC } from "./strings.ts";

/** The names of an activity's participants, as the list's line under its title. */
export function participantNames(
  activity: Resource | undefined,
  people: ReadonlyMap<string, Resource>,
  locales: readonly string[],
): string[] {
  const ids = ((activity?.participants as { participantId: string }[] | undefined) ?? []).map(
    (p) => p.participantId,
  );
  return [...new Set(ids)].flatMap((id) => {
    const name = itemLabel("participant", people.get(id), locales, "");
    return name ? [name] : [];
  });
}

export function ActivitiesPage() {
  const t = useT();
  const f = useFormat();
  const qc = useQueryClient();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const base = useBasePath();
  const r = resourceByKey("activity-entries")!;
  useDocumentTitle(t(r.many));
  const editionId = ctx.edition!.id;
  const activities = useLookup("activity");
  const types = useLookup("activityType");
  const entries = useLookup("activity-entries");
  const sessions = useLookup("session");
  const people = useLookup("participant");
  const places = useLookup("place");
  const [adding, setAdding] = useState(false);
  const bySessions = useMemo(() => sessionsByActivity(sessions.items), [sessions.items]);
  const activityOf = (entry: Resource) => activities.byId.get(String(entry.activityId));
  const here = useMemo(
    () => new Set(entries.items.map((e) => String(e.activityId))),
    [entries.items],
  );
  const now = useNow();
  const typeName = (id: unknown) =>
    typeof id === "string" ? itemLabel("activityType", types.byId.get(id), ctx.locales, "") : "";
  const columns: Column[] = [
    {
      id: "type",
      header: t(AC.type),
      cell: (e) => typeName(activityOf(e)?.activityTypeId) || null,
    },
    {
      id: "length",
      header: t(AC.length),
      cell: (e) => {
        const n = activityOf(e)?.durationMinutes;
        return typeof n === "number" ? (
          <span className="whitespace-nowrap">{t(AC.minutes, { count: f.number(n) })}</span>
        ) : null;
      },
    },
    {
      id: "sessions",
      header: t(AC.sessions),
      summary: true,
      cell: (e) =>
        sessions.isLoading ? null : (
          <span className="whitespace-nowrap">
            {t(AC.sessionCount, { count: bySessions.get(String(e.activityId))?.length ?? 0 })}
          </span>
        ),
    },
    {
      id: "next",
      header: t(AC.next),
      summary: true,
      cell: (e) => {
        const s = nextSession(bySessions.get(String(e.activityId)) ?? [], now);
        if (!s) return null;
        const others = ((s.activityIds as string[] | undefined) ?? []).length - 1;
        const place =
          typeof s.placeId === "string"
            ? itemLabel("place", places.byId.get(s.placeId), ctx.locales, "")
            : "";
        const where = [place, others > 0 ? t(AC.withOthers, { count: others }) : ""]
          .filter(Boolean)
          .join(" · ");
        return (
          <span className="flex flex-col">
            <span className="whitespace-nowrap">
              {typeof s.startsAt === "string"
                ? f.dateTime(s.startsAt, ctx.timeZone)
                : typeof s.day === "string"
                  ? f.date(s.day)
                  : t(AC.tba)}
            </span>
            {where ? <span className="text-xs text-muted-foreground">{where}</span> : null}
          </span>
        );
      },
    },
  ];
  // One option per type the edition's activities have, with how many; "No type" when some have none.
  const counts = new Map<string, number>();
  for (const e of entries.items) {
    const type = activityOf(e)?.activityTypeId;
    const k = typeof type === "string" ? type : "";
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const typeOptions = [
    { value: "", label: t(AC.allTypes) },
    ...types.items
      .filter((x) => counts.has(x.id))
      .map((x) => ({
        value: x.id,
        label: t(AC.typeCount, {
          name: pickText(x.namePlural, ctx.locales) ?? typeName(x.id),
          count: counts.get(x.id) ?? 0,
        }),
      })),
    ...(counts.has("") && counts.size > 1
      ? [{ value: "none", label: t(AC.typeCount, { name: t(AC.noType), count: counts.get("")! }) }]
      : []),
  ];
  const filters: Filter[] =
    typeOptions.length > 2
      ? [
          {
            id: "type",
            label: t(AC.typeFilter),
            options: typeOptions,
            test: (e, v) => {
              const type = activityOf(e)?.activityTypeId;
              return v === "none" ? typeof type !== "string" : type === v;
            },
          },
        ]
      : [];
  // A failure shows in the dialog, next to the list it concerns.
  const add = useWrite({
    run: async (activityId: string) => {
      await resourceApi("activityEntries").create({ editionId, activityId });
      setAdding(false);
    },
    done: t(AC.added),
    after: () => noteWritten(qc, org.id, r.key),
    failure: "inline",
  });
  const options = activities.items
    .map((a) => ({
      value: a.id,
      label: itemLabel("activity", a, ctx.locales, a.id),
      hint: here.has(a.id) ? t(AC.here) : typeName(a.activityTypeId) || undefined,
      disabled: here.has(a.id),
    }))
    .sort((a, b) => Number(a.disabled) - Number(b.disabled));
  const canWrite = can("content:write");
  return (
    <>
      <PageHeader
        title={t(r.many)}
        actions={
          canWrite ? (
            <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
              <ListPlus aria-hidden="true" />
              <span>{t(AC.add)}</span>
            </Button>
          ) : null
        }
        primaryAction={
          canWrite ? (
            <PrimaryActionButton asChild>
              <Link to={`${base}/c/activities/new`}>
                <Plus aria-hidden="true" />
                <span>{t(resourceByKey("activities")!.newOne!)}</span>
              </Link>
            </PrimaryActionButton>
          ) : null
        }
      />
      <ResourceTabs current={r} />
      <DataList
        queryKey={contentKeys.list(org.id, r.key, editionId)}
        ops={resourceApi("activityEntries")}
        params={{ edition: editionId }}
        sorts={r.sorts}
        hasStatus
        hasPosition
        tags={undefined}
        title={(e) => itemLabel("activity", activityOf(e), ctx.locales, "")}
        subtitle={(e) => {
          const names = participantNames(activityOf(e), people.byId, ctx.locales);
          return names.length ? f.list(names) : null;
        }}
        itemLink={(e) => `${base}/c/activities/${String(e.activityId)}`}
        columns={columns}
        filters={filters}
        canWrite={canWrite}
        canPublish={can("content:publish")}
        deletable={false}
        timeZone={ctx.timeZone}
        emptyHint={t(AC.emptyHint)}
        icon={r.icon}
        thumbnail={(e) => {
          const id = activityOf(e)?.imageId;
          return typeof id === "string" ? id : undefined;
        }}
      />
      <Dialog
        open={adding}
        onOpenChange={(o) => {
          setAdding(o);
          if (!o) add.reset();
        }}
        title={t(AC.addTitle)}
        description={t(AC.addHelp)}
        footer={
          <Button asChild variant="outline">
            <Link to={`${base}/c/activities/new`}>{t(AC.create)}</Link>
          </Button>
        }
      >
        {add.error ? <Alert tone="danger">{errorMessage(t, add.error)}</Alert> : null}
        <Card className="p-1">
          <OptionList
            options={options}
            selected={[]}
            loading={activities.isLoading}
            searchPlaceholder={t(AC.add)}
            onPick={(id) => add.mutate(id)}
          />
        </Card>
      </Dialog>
    </>
  );
}

/**
 * The edition's maps: the generic list (search, status, publish,
 * unpublish and delete in bulk, the deleted ones with restore, reorder), with a new map made at
 * once and opened in the editor, and a map copied from another edition of the event, which says
 * how many shapes came and how many lost what they stood for.
 */
import { EventMap } from "@openodeon/schema";
import { Alert, Button, Dialog, Field, Input, Select, Skeleton } from "@openodeon/ui";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Copy, Plus } from "lucide-react";
import { useState } from "react";
import { api } from "../api/client.ts";
import { useWrite } from "../api/write.ts";
import { mapChoicesQuery, mapKeys } from "./queries.ts";
import { useOrg } from "../auth/session.tsx";
import { pickText, useEventCtx, useLookup } from "../content/context.tsx";
import { resourceApi, type Resource } from "../content/resources.ts";
import { describeEntity } from "../forms/describe.ts";
import { useLabel } from "../forms/widget.ts";
import { useI18n, useT } from "../i18n/i18n.tsx";
import { DataList, type Column } from "../lists/data-list.tsx";
import { PageHeader, PrimaryActionButton, useDocumentTitle } from "../shell/page.tsx";
import { mapPath, useEditionBase } from "./paths.ts";
import { MS } from "./strings.ts";

const fields = describeEntity(EventMap.schema);
const basemapField = fields.find((f) => f.name === "basemap")!;
const placeField = fields.find((f) => f.name === "placeId")!;

export function MapsScreen() {
  const t = useT();
  const label = useLabel();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const base = useEditionBase();
  const places = useLookup("place");
  useDocumentTitle(t(MS.maps));
  const name = (m: Resource) => pickText(m.name, ctx.locales) ?? t(MS.untitled);
  const option = (v: unknown) => basemapField.options?.find((o) => o.value === v)?.label;
  const columns: Column[] = [
    {
      id: "placeId",
      header: label(placeField.label),
      cell: (m) => {
        const p = m.placeId ? places.byId.get(String(m.placeId)) : null;
        return p ? (
          (pickText(p.name, ctx.locales) ?? "")
        ) : (
          <span className="text-muted-foreground">{t(MS.newVenueNone)}</span>
        );
      },
    },
    {
      id: "basemap",
      header: label(basemapField.label),
      cell: (m) => {
        const l = option(m.basemap);
        return l ? label(l) : String(m.basemap);
      },
    },
  ];
  return (
    <>
      <PageHeader
        title={t(MS.maps)}
        description={t(MS.mapsHint)}
        actions={can("content:write") ? <CopyMap /> : null}
        primaryAction={can("content:write") ? <NewMap /> : null}
      />
      <DataList
        queryKey={mapKeys.list(org.id, ctx.edition?.id)}
        ops={resourceApi("maps")}
        params={{ edition: ctx.edition?.id }}
        sorts={["position", "createdAt", "updatedAt"]}
        hasStatus
        hasPosition
        title={name}
        itemLink={(m) => mapPath(base, m.id)}
        columns={columns}
        canWrite={can("content:write")}
        canPublish={can("content:publish")}
        timeZone={ctx.timeZone}
        emptyHint={t(MS.emptyList)}
        purgeNote={t(MS.purgeNote)}
      />
    </>
  );
}

function NewMap() {
  const t = useT();
  const navigate = useNavigate();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const base = useEditionBase();
  const places = useLookup("place");
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [placeId, setPlaceId] = useState("");
  const creating = useWrite({
    run: () =>
      api.maps.create({
        editionId: ctx.edition!.id,
        name: { [ctx.defaultLocale]: name.trim() || t(MS.newNameDefault) },
        basemap: "streets",
        ...(placeId ? { placeId } : {}),
      }),
    invalidates: [mapKeys.lists(org.id)],
    after: async (m) => {
      setOpen(false);
      await navigate({ to: mapPath(base, m.id) });
    },
  });
  const busy = creating.isPending;
  const create = () => creating.mutate();
  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      title={t(MS.newTitle)}
      trigger={
        <PrimaryActionButton>
          <Plus aria-hidden="true" />
          <span>{t(MS.newMap)}</span>
        </PrimaryActionButton>
      }
      footer={
        <Button disabled={busy} onClick={() => void create()}>
          {t(MS.create)}
        </Button>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <Field label={t(MS.newName)}>
          <Input
            value={name}
            placeholder={t(MS.newNameDefault)}
            lang={ctx.defaultLocale}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field label={t(MS.newVenue)}>
          <Select value={placeId} onChange={(e) => setPlaceId(e.target.value)}>
            <option value="">{t(MS.newVenueNone)}</option>
            {places.items.map((p) => (
              <option key={p.id} value={p.id}>
                {pickText(p.name, ctx.locales) ?? p.id}
              </option>
            ))}
          </Select>
        </Field>
      </form>
    </Dialog>
  );
}

interface CopyResult {
  map: Resource;
  features: number;
  scenery: string[];
}

function CopyMap() {
  const t = useT();
  const { locale: ui } = useI18n();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const base = useEditionBase();
  const others = ctx.editions.filter((e) => e.id !== ctx.edition?.id);
  const [open, setOpen] = useState(false);
  const [edition, setEdition] = useState(others[0]?.id ?? "");
  const [mapId, setMapId] = useState("");
  const [result, setResult] = useState<CopyResult | null>(null);
  const maps = useQuery({ ...mapChoicesQuery(org.id, edition), enabled: open && !!edition });
  const list = (maps.data?.items ?? []) as Resource[];
  const chosen = mapId || list[0]?.id || "";
  const copying = useWrite({
    run: async () => {
      const r = (await api.maps.copy(chosen, {
        editionId: ctx.edition!.id,
      })) as unknown as CopyResult;
      setResult(r);
    },
    invalidates: [mapKeys.lists(org.id)],
  });
  const busy = copying.isPending;
  const copy = () => copying.mutate();
  const name = (m: Resource) => pickText(m.name, [...ctx.locales, ui]) ?? t(MS.untitled);
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setResult(null);
      }}
      size="lg"
      title={t(MS.copyTitle)}
      description={t(MS.copyBody)}
      trigger={
        <Button variant="outline" size="sm">
          <Copy aria-hidden="true" />
          <span>{t(MS.copyFrom)}</span>
        </Button>
      }
      footer={
        result ? (
          <Button asChild>
            <Link to={mapPath(base, result.map.id)}>{t(MS.openCopy)}</Link>
          </Button>
        ) : (
          <Button disabled={busy || !chosen} onClick={() => void copy()}>
            {t(MS.copyGo)}
          </Button>
        )
      }
    >
      {result ? (
        <div className="flex flex-col gap-3" role="status">
          <Alert tone="success">
            {t(MS.copied, { count: result.features, name: name(result.map) })}
          </Alert>
          {result.scenery.length ? (
            <Alert tone="warning">{t(MS.copiedScenery, { count: result.scenery.length })}</Alert>
          ) : null}
        </div>
      ) : others.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t(MS.copyNoEditions)}</p>
      ) : (
        <div className="flex flex-col gap-4">
          <Field label={t(MS.copyEdition)}>
            <Select
              value={edition}
              onChange={(e) => {
                setEdition(e.target.value);
                setMapId("");
              }}
            >
              {others.map((e) => (
                <option key={e.id} value={e.id}>
                  {pickText(e.name, [...ctx.locales, ui]) ?? e.id}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t(MS.copyMap)}>
            {maps.isLoading ? (
              <Skeleton className="h-9 w-full" />
            ) : list.length ? (
              <Select value={chosen} onChange={(e) => setMapId(e.target.value)}>
                {list.map((m) => (
                  <option key={m.id} value={m.id}>
                    {name(m)}
                  </option>
                ))}
              </Select>
            ) : (
              <p className="text-sm text-muted-foreground">{t(MS.copyNoMaps)}</p>
            )}
          </Field>
        </div>
      )}
    </Dialog>
  );
}

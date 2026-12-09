/**
 * Putting a price list and a capacity on many sessions at once (A6), from the sessions list:
 * the sessions picked in the list, or every session of the edition that the list's filters keep
 * (its category, place and season, as the list's address holds them) and an activity chosen here.
 * The server applies it (`POST /v1/tickets/bulk-apply`), making the sales of a session that has
 * none; at most 2,000 sessions at once.
 */
import { msg } from "@openodeon/i18n";
import { PLACE_CAPACITY_MAX } from "@openodeon/schema";
import { Alert, Button, Field, Input, Select } from "@openodeon/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "@tanstack/react-router";
import { Ticket } from "lucide-react";
import { useState } from "react";
import { api, errorCode } from "../api/client.ts";
import { useWrite } from "../api/write.ts";
import { useOrg } from "../auth/session.tsx";
import {
  invalidateLookups,
  isVenue,
  itemLabel,
  useEventCtx,
  useLookup,
} from "../content/context.tsx";
import { contentKeys } from "../content/queries.ts";
import { errorMessage } from "../i18n/errors.ts";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import { priceListsQuery, settingsQuery, ticketKeys } from "./queries.ts";
import { ActionDialog } from "./shared.tsx";
import { TT } from "./types.tsx";

export const BA = {
  action: msg("admin.tickets.bulk.action", "Put tickets on sessions"),
  selected: msg("admin.tickets.bulk.selected", "Tickets"),
  title: msg("admin.tickets.bulk.title", "Put tickets on sessions"),
  titleSelected: msg(
    "admin.tickets.bulk.title_selected",
    "{count, plural, one {Put tickets on # session} other {Put tickets on # sessions}}",
  ),
  body: msg(
    "admin.tickets.bulk.body",
    "Gives the sessions these filters keep the price list and capacity chosen below. A session that sells no tickets yet starts selling, with its place's capacity unless one is given here. The list's dates, timing and search are not applied here: pick sessions in the list to change exactly those.",
  ),
  bodySelected: msg(
    "admin.tickets.bulk.body_selected",
    "Gives the sessions picked in the list the price list and capacity chosen below. A session that sells no tickets yet starts selling; its capacity is its place's unless one is given here.",
  ),
  which: msg("admin.tickets.bulk.which", "Sessions"),
  allSessions: msg("admin.tickets.bulk.all", "Every session of the edition"),
  category: msg("admin.calendar.filter.category", "Category"),
  allCategories: msg("admin.calendar.filter.all_categories", "All categories"),
  place: msg("admin.calendar.filter.place", "Place"),
  allPlaces: msg("admin.calendar.filter.all_places", "All places"),
  season: msg("admin.content.filter.season", "Season"),
  allSeasons: msg("admin.content.filter.all_seasons", "All seasons"),
  activity: msg("admin.tickets.bulk.activity", "Activity"),
  allActivities: msg("admin.tickets.bulk.all_activities", "All activities"),
  priceList: msg("field.sessionTickets.priceListId.label", "Price list"),
  keep: msg("admin.tickets.bulk.keep", "Leave as it is"),
  noList: msg("admin.tickets.session.no_list", "No price list"),
  capacity: msg("field.sessionTickets.capacity.label", "Capacity"),
  capacityNone: msg("admin.tickets.unlimited", "No limit"),
  capacitySet: msg("admin.tickets.bulk.capacity_set", "This many"),
  capacityValue: msg("admin.tickets.bulk.capacity_value", "Tickets per session"),
  capacityInvalid: msg("admin.tickets.pools.size_invalid", "Enter a whole number from 0 to {max}."),
  nothing: msg(
    "admin.tickets.bulk.nothing",
    "Choose a price list or a capacity to put on the sessions.",
  ),
  apply: msg("admin.tickets.bulk.apply", "Apply"),
  done: msg(
    "admin.tickets.bulk.done",
    "{created, plural, =0 {} one {# session sells tickets now. } other {# sessions sell tickets now. }}{updated, plural, =0 {} one {# changed. } other {# changed. }}{unchanged, plural, =0 {} one {# already had them.} other {# already had them.}}",
  ),
  noneMatched: msg("admin.tickets.bulk.none_matched", "No session matched."),
  tooMany: msg(
    "admin.tickets.bulk.too_many",
    "More than 2,000 sessions match. Narrow them down with the filters, then apply again.",
  ),
  needSettings: msg(
    "admin.tickets.bulk.need_settings",
    "The edition has no ticket settings yet: choose its currency and payment account in Tickets, Settings first.",
  ),
};

/** "Put tickets on sessions", above the sessions list: the sessions its filters keep. */
export function BulkApplyButton() {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Ticket aria-hidden="true" />
        {t(BA.action)}
      </Button>
      {open ? <BulkApplyDialog onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** "Tickets", in the sessions list's selection bar: the sessions picked. */
export function BulkApplySelected({ ids, clear }: { ids: string[]; clear: () => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
        <Ticket aria-hidden="true" />
        {t(BA.selected)}
      </Button>
      {open ? (
        <BulkApplyDialog sessionIds={ids} onClose={() => setOpen(false)} onDone={() => clear()} />
      ) : null}
    </>
  );
}

type CapacityChoice = "keep" | "none" | "set";

function BulkApplyDialog({
  sessionIds,
  onClose,
  onDone,
}: {
  sessionIds?: string[];
  onClose: () => void;
  onDone?: () => void;
}) {
  const t = useT();
  const f = useFormat();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const qc = useQueryClient();
  const search = useLocation().search as Record<string, unknown>;
  const str = (k: string) => (typeof search[k] === "string" ? (search[k] as string) : "");
  const edition = ctx.edition!;
  const settings = useQuery(settingsQuery(org.id, edition.id));
  const lists = useQuery(priceListsQuery(org.id, edition.id));
  const picked = sessionIds !== undefined;
  const venue = isVenue(ctx.event);
  const places = useLookup(picked ? undefined : "place");
  const categories = useLookup(picked ? undefined : "category");
  const seasons = useLookup(picked || !venue ? undefined : "season");
  const activities = useLookup(picked ? undefined : "activity");
  // The list's own filters, as its address holds them.
  const [place, setPlace] = useState(str("place"));
  const [category, setCategory] = useState(str("category"));
  const [season, setSeason] = useState(str("season"));
  const [activity, setActivity] = useState("");
  const [priceList, setPriceList] = useState("keep");
  const [capacity, setCapacity] = useState<CapacityChoice>("keep");
  const [size, setSize] = useState("");
  const n = Number(size.trim());
  const sizeBad =
    capacity === "set" &&
    !(size.trim() !== "" && Number.isInteger(n) && n >= 0 && n <= PLACE_CAPACITY_MAX);
  const nothing = priceList === "keep" && capacity === "keep";
  const apply = useWrite({
    run: () =>
      api.tickets.bulkApply({
        edition: edition.id,
        ...(picked
          ? { sessionIds }
          : {
              ...(place ? { place } : {}),
              ...(category ? { category } : {}),
              ...(season && venue ? { season } : {}),
              ...(activity ? { activity } : {}),
            }),
        ...(priceList === "keep" ? {} : { priceListId: priceList === "none" ? null : priceList }),
        ...(capacity === "keep" ? {} : { capacity: capacity === "none" ? null : n }),
      }),
    done: (r) =>
      r.created.length + r.updated.length + r.unchanged.length === 0
        ? { title: t(BA.noneMatched), tone: "info" }
        : t(BA.done, {
            created: r.created.length,
            updated: r.updated.length,
            unchanged: r.unchanged.length,
          }).trim(),
    invalidates: [
      ticketKeys.sessionTicketLists(org.id),
      ticketKeys.poolLists(org.id),
      contentKeys.list(org.id, "sessions"),
    ],
    after: async () => {
      await invalidateLookups(qc, org.id);
      onDone?.();
      onClose();
    },
    failure: "inline",
  });
  const options = (items: { id: string }[], target: "place" | "category" | "season" | "activity") =>
    items
      .map((x) => ({ value: x.id, label: itemLabel(target, x as never, ctx.locales) }))
      .sort((a, b) => a.label.localeCompare(b.label));
  const filter = (
    label: string,
    all: string,
    value: string,
    set: (v: string) => void,
    items: { value: string; label: string }[],
  ) => (
    <Field label={label}>
      <Select value={value} onChange={(e) => set(e.target.value)}>
        <option value="">{all}</option>
        {items.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </Select>
    </Field>
  );
  return (
    <ActionDialog
      open
      onClose={onClose}
      title={picked ? t(BA.titleSelected, { count: sessionIds.length }) : t(BA.title)}
      description={t(picked ? BA.bodySelected : BA.body)}
      actionLabel={t(BA.apply)}
      cancelLabel={t(TT.cancel)}
      busy={apply.isPending}
      disabled={nothing || sizeBad || !settings.data}
      onAction={() => apply.mutate()}
    >
      <div className="flex flex-col gap-4">
        {settings.data === null ? <Alert tone="warning">{t(BA.needSettings)}</Alert> : null}
        {picked ? null : (
          <fieldset className="flex flex-col gap-3">
            <legend className="mb-1 text-sm font-semibold">{t(BA.which)}</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              {filter(
                t(BA.category),
                t(BA.allCategories),
                category,
                setCategory,
                options(categories.items, "category"),
              )}
              {filter(
                t(BA.place),
                t(BA.allPlaces),
                place,
                setPlace,
                options(places.items, "place"),
              )}
              {venue
                ? filter(
                    t(BA.season),
                    t(BA.allSeasons),
                    season,
                    setSeason,
                    options(seasons.items, "season"),
                  )
                : null}
              {filter(
                t(BA.activity),
                t(BA.allActivities),
                activity,
                setActivity,
                options(activities.items, "activity"),
              )}
            </div>
          </fieldset>
        )}
        <Field label={t(BA.priceList)}>
          <Select value={priceList} onChange={(e) => setPriceList(e.target.value)}>
            <option value="keep">{t(BA.keep)}</option>
            <option value="none">{t(BA.noList)}</option>
            {(lists.data ?? []).map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </Select>
        </Field>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">{t(BA.capacity)}</legend>
          {(
            [
              ["keep", BA.keep],
              ["none", BA.capacityNone],
              ["set", BA.capacitySet],
            ] as const
          ).map(([value, label]) => (
            <label key={value} className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="bulk-capacity"
                value={value}
                checked={capacity === value}
                onChange={() => setCapacity(value)}
                className="size-4 accent-primary"
              />
              {t(label)}
            </label>
          ))}
          {capacity === "set" ? (
            <Field
              label={t(BA.capacityValue)}
              error={
                sizeBad && size.trim() !== ""
                  ? t(BA.capacityInvalid, { max: f.number(PLACE_CAPACITY_MAX) })
                  : undefined
              }
            >
              <Input
                type="number"
                inputMode="numeric"
                min={0}
                step={1}
                className="w-40"
                value={size}
                onChange={(e) => setSize(e.target.value)}
              />
            </Field>
          ) : null}
        </fieldset>
        {nothing ? <p className="text-sm text-muted-foreground">{t(BA.nothing)}</p> : null}
        {apply.error ? (
          <Alert tone="danger">
            {errorCode(apply.error) === "too_many_sessions"
              ? t(BA.tooMany)
              : errorMessage(t, apply.error)}
          </Alert>
        ) : null}
      </div>
    </ActionDialog>
  );
}

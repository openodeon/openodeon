/**
 * Check-in (H1, H6, K2), read with `checkin:scan`: the edition's lists, each with the window in
 * force and its live counts, and what the other check-in screens share: the list's dialog, its
 * name and window in words, a decision in words, undoing a scan, and checking one ticket in from
 * its order. One list is `checkin-list.tsx`; devices and the duplicate report are tabs of the same
 * screen (`checkin-devices.tsx`, `checkin-duplicates.tsx`).
 *
 * A list's record (`checkin-lists`, written with `tickets:write`) holds staff's choices; the
 * overview (`/checkin/overview`) holds the window in force, staff's or the server's default, as
 * scanners get it. The screens read both and show the second, marking a default as one.
 *
 * Counts and scans are read again every few seconds while a list is open now, so the door's
 * progress shows without a reload; the list of lists does the same for the lists open now only.
 */
import { msg } from "@openodeon/i18n";
import type {
  CheckInDeviceList,
  CheckInListResource,
  CheckInScan,
  CheckInScanResult,
  TicketTypeResource,
} from "@openodeon/sdk";
import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  Dialog,
  EmptyState,
  Field,
  Input,
  Progress,
  Select,
  Table,
  TBody,
  Td,
  Th,
  THead,
  Tr,
} from "@openodeon/ui";
import { useQueries, useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ListChecks, Pencil, Plus, Search, ShieldX, UserCheck } from "lucide-react";
import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { addDays } from "@openodeon/schema";
import { api } from "../api/client.ts";
import { useWrite } from "../api/write.ts";
import { useOrg } from "../auth/session.tsx";
import { editionDays, itemLabel, pickText, useEventCtx, useLookup } from "../content/context.tsx";
import type { FieldDesc } from "../forms/describe.ts";
import { useRecordDraft } from "../forms/record-draft.ts";
import { fromZonedInput, toZonedInput } from "../forms/time.ts";
import { ChoicesWidget } from "../forms/widgets/basic.tsx";
import { RelationWidget } from "../forms/widgets/relations.tsx";
import { errorMessage } from "../i18n/errors.ts";
import { useFormat } from "../i18n/format.ts";
import { useI18n, useT } from "../i18n/i18n.tsx";
import { Segmented } from "../lists/segmented.tsx";
import {
  Loading,
  LoadError,
  PageHeader,
  PrimaryActionButton,
  StatePanel,
  useDocumentTitle,
} from "../shell/page.tsx";
import { useTicketPaths } from "./paths.ts";
import {
  allTypesQuery,
  checkInCountsQuery,
  checkInKeys,
  checkInListsQuery,
  checkInOverviewQuery,
} from "./queries.ts";
import { FieldCheckbox, Radios, ScreenTabs } from "./shared.tsx";

export const CI = {
  title: msg("admin.nav.tickets_checkin", "Check-in"),
  lists: msg("admin.tickets.checkin.tab.lists", "Lists"),
  devices: msg("admin.tickets.checkin.tab.devices", "Devices"),
  duplicates: msg("admin.tickets.checkin.tab.duplicates", "Duplicates"),
  forbidden: msg("admin.tickets.checkin.forbidden", "Your role does not let you check tickets in."),
  intro: msg(
    "admin.tickets.checkin.intro",
    "What each door admits, and when. Phones running openodeon Scan check tickets in against these lists, with a connection or without. Each session on sale has its own list, and so has an edition that sells passes or day tickets; add a list for a day or a gate.",
  ),
  add: msg("admin.tickets.checkin.add", "New list"),
  empty: msg(
    "admin.tickets.checkin.empty",
    "No list yet. A session gets its own list when it starts selling tickets, and the edition gets one once it sells passes or day tickets; add a list for a day or a gate.",
  ),
  when: msg("admin.tickets.checkin.when", "Show"),
  whenCurrent: msg("admin.tickets.checkin.when.current", "Open now or within a day"),
  whenLater: msg("admin.tickets.checkin.when.later", "Later"),
  whenClosed: msg("admin.tickets.checkin.when.closed", "Closed"),
  whenAll: msg("admin.tickets.checkin.when.all", "All"),
  search: msg("admin.tickets.checkin.search", "Find a list"),
  noMatch: msg("admin.tickets.checkin.no_match", "No list matches."),
  showMore: msg(
    "admin.tickets.checkin.show_more",
    "{count, plural, one {Show # more list} other {Show # more lists}}",
  ),
  colList: msg("admin.tickets.checkin.column.list", "List"),
  colAdmits: msg("admin.tickets.checkin.column.admits", "Admits"),
  colWindow: msg("admin.tickets.checkin.column.window", "Open"),
  colIn: msg("admin.tickets.checkin.column.in", "Checked in"),
  admitsEdition: msg("admin.tickets.checkin.admits.edition", "Passes for the whole edition"),
  admitsDay: msg("admin.tickets.checkin.admits.day", "Passes and day tickets of {day}"),
  admitsSession: msg("admin.tickets.checkin.admits.session", "Tickets of this session"),
  allTypes: msg("admin.tickets.checkin.types.all", "Every admission type"),
  someTypes: msg(
    "admin.tickets.checkin.types.some",
    "{count, plural, one {Only # type} other {Only # types}}",
  ),
  windowBetween: msg("admin.tickets.checkin.window.between", "{start} to {end}"),
  windowFrom: msg("admin.tickets.checkin.window.from", "From {start}"),
  windowUntil: msg("admin.tickets.checkin.window.until", "Until {end}"),
  windowDay: msg("admin.tickets.checkin.window.day", "The festival day, {start} to {end}"),
  windowNone: msg("admin.tickets.checkin.window.none", "Whenever its tickets are valid"),
  windowDefault: msg("admin.tickets.checkin.window.default", "default"),
  open: msg("admin.tickets.checkin.state.open", "Open now"),
  upcoming: msg("admin.tickets.checkin.state.upcoming", "Not open yet"),
  closed: msg("admin.tickets.checkin.state.closed", "Closed"),
  automatic: msg("admin.tickets.checkin.badge.automatic", "Session's own"),
  automaticEdition: msg("admin.tickets.checkin.badge.automatic_edition", "Edition's own"),
  editionList: msg("admin.tickets.checkin.edition_list", "Whole edition"),
  fast: msg("admin.tickets.checkin.badge.fast", "Fast mode"),
  on: msg("admin.tickets.checkin.on", "On"),
  off: msg("admin.tickets.checkin.off", "Off"),
  ofExpected: msg("admin.tickets.checkin.of_expected", "{admitted} of {expected}"),
  inLabel: msg("admin.tickets.checkin.in_label", "{name}: {admitted} of {expected} checked in"),
  unnamed: msg("admin.tickets.checkin.unnamed", "List without a name"),
  unknownSession: msg("admin.tickets.checkin.unknown_session", "A deleted session"),
  // The list's dialog.
  newTitle: msg("admin.tickets.checkin.new_title", "New check-in list"),
  editTitle: msg("admin.tickets.checkin.edit_title", "Check-in list"),
  edit: msg("admin.tickets.checkin.edit", "Edit"),
  zone: msg("admin.tickets.checkin.zone", "Times are in {zone}."),
  editOf: msg("admin.tickets.checkin.edit_of", "Edit {name}"),
  name: msg("field.checkInList.name.label", "Name"),
  nameHelp: msg(
    "admin.tickets.checkin.name_help",
    "For your team, such as the door it is for. Leave empty on a session's own list to name it after the session.",
  ),
  admits: msg("field.checkInList.admits.label", "Admits"),
  admitsFixed: msg(
    "admin.tickets.checkin.admits_fixed",
    "What a list admits is chosen when it is made and does not change. Make another list for another day or session.",
  ),
  optEdition: msg("enum.CheckInAdmits.edition", "The whole edition"),
  optEditionHelp: msg(
    "admin.tickets.checkin.opt_edition_help",
    "Passes for the whole edition and day tickets, on any day. A ticket gets in once on this list.",
  ),
  optDay: msg("enum.CheckInAdmits.day", "One day"),
  optDayHelp: msg(
    "admin.tickets.checkin.opt_day_help",
    "Passes and the day tickets of that day. A pass gets in once per day list, so make one list per day.",
  ),
  optSession: msg("enum.CheckInAdmits.session", "One session"),
  optSessionHelp: msg(
    "admin.tickets.checkin.opt_session_help",
    "The session's tickets and the bookings passes made for it. Each session on sale already has its own list.",
  ),
  day: msg("field.checkInList.day.label", "Day"),
  noDays: msg(
    "admin.tickets.checkin.no_days",
    "This edition has no dates, so a list cannot admit one day.",
  ),
  session: msg("field.checkInList.sessionId.label", "Session"),
  types: msg("field.checkInList.ticketTypeIds.label", "Ticket types"),
  typesHelp: msg(
    "admin.tickets.checkin.types_help",
    "Only these types get in. Leave all unchosen for every admission type.",
  ),
  noTypes: msg("admin.tickets.checkin.no_types", "No ticket type of this kind yet."),
  validFrom: msg("field.checkInList.validFrom.label", "Opens"),
  validUntil: msg("field.checkInList.validUntil.label", "Closes"),
  windowHelp: msg(
    "admin.tickets.checkin.window_help",
    "Leave empty for the default: a session's list opens at its doors, else an hour before it starts, and closes an hour after it ends; a day's list is open for the festival day; the edition's list has no window of its own.",
  ),
  windowInForce: msg("admin.tickets.checkin.window_in_force", "Open now as: {window}"),
  windowInvalid: msg("admin.tickets.checkin.window_invalid", "Closes must be after opens."),
  fastMode: msg("field.checkInList.fastMode.label", "Fast mode"),
  fastHelp: msg(
    "admin.tickets.checkin.fast_help",
    "Off, a phone with a connection asks the server first, which knows the scans of every phone: a ticket gets in once. On, phones decide from what they hold and upload afterwards. Scanning is quicker on a slow network, but a ticket shown at two phones before they upload gets in twice. Those show in Duplicates.",
  ),
  save: msg("admin.tickets.checkin.save", "Save the list"),
  saving: msg("admin.tickets.saving", "Saving…"),
  saved: msg("admin.tickets.checkin.saved", "List saved."),
  changed: msg(
    "admin.tickets.checkin.changed",
    "Someone else changed this list meanwhile. Their version is shown now: make your change again.",
  ),
  cancel: msg("admin.tickets.cancel", "Cancel"),
  required: msg("admin.form.error.required", "Fill in this field."),
  remove: msg("admin.tickets.checkin.remove", "Delete the list"),
  removeTitle: msg("admin.tickets.checkin.remove_title", "Delete the list “{name}”?"),
  removeBody: msg(
    "admin.tickets.checkin.remove_body",
    "Phones stop scanning against it at their next sync. A list with scans cannot be deleted.",
  ),
  removed: msg("admin.tickets.checkin.removed", "List deleted."),
  // One list.
  counts: msg("admin.tickets.checkin.counts", "Checked in"),
  countsHelp: msg(
    "admin.tickets.checkin.counts_help",
    "Valid tickets this list admits, test tickets aside, and how many got in, on every phone. Updated every few seconds while the list is open.",
  ),
  updated: msg("admin.tickets.checkin.updated", "Updated {time}"),
  colType: msg("admin.tickets.checkin.column.type", "Ticket type"),
  colAdmitted: msg("admin.tickets.checkin.column.admitted", "In"),
  colExpected: msg("admin.tickets.checkin.column.expected", "Expected"),
  total: msg("admin.tickets.checkin.total", "All types"),
  facts: msg("admin.tickets.checkin.facts", "What it admits"),
  window: msg("admin.tickets.checkin.window", "Window"),
  sessionOrders: msg("admin.tickets.checkin.session_orders", "Orders for this session"),
  scans: msg("admin.tickets.checkin.scans", "Scans"),
  scansHelp: msg(
    "admin.tickets.checkin.scans_help",
    "The latest 100, newest first. Undoing a scan lets the ticket in again; phones learn it at their next sync.",
  ),
  noScans: msg("admin.tickets.checkin.no_scans", "No ticket checked in on this list yet."),
  colWhen: msg("admin.tickets.checkin.column.when", "When"),
  colTicket: msg("admin.tickets.checkin.column.ticket", "Ticket"),
  colDevice: msg("admin.tickets.checkin.column.device", "Device"),
  colOrder: msg("admin.tickets.checkin.column.order", "Order"),
  offline: msg("admin.tickets.checkin.offline", "Uploaded later"),
  offlineHelp: msg(
    "admin.tickets.checkin.offline_help",
    "Decided on the phone, offline or in fast mode, and uploaded at {time}.",
  ),
  undone: msg("admin.tickets.checkin.undone", "Undone"),
  admin: msg("admin.tickets.checkin.device_admin", "Admin"),
  undo: msg("admin.tickets.checkin.undo", "Undo"),
  undoOf: msg("admin.tickets.checkin.undo_of", "Undo the scan of {ticket} at {time}"),
  undoTitle: msg("admin.tickets.checkin.undo_title", "Undo this scan?"),
  undoBody: msg(
    "admin.tickets.checkin.undo_body",
    "The ticket no longer counts as in on this list and can be scanned again. Phones learn it at their next sync.",
  ),
  undoneDone: msg("admin.tickets.checkin.undone_done", "Scan undone."),
  // Checking a ticket in by hand.
  admitAction: msg("admin.tickets.checkin.admit", "Check in a ticket"),
  admitTitle: msg("admin.tickets.checkin.admit_title", "Check in a ticket"),
  admitBody: msg(
    "admin.tickets.checkin.admit_body",
    "For a ticket that cannot be scanned. It is decided as a phone with a connection would, and recorded as the admin's.",
  ),
  findOrder: msg("admin.tickets.checkin.find_order", "Order code or name"),
  findByCode: msg("admin.tickets.checkin.find_by_code", "Order code"),
  noOrderFound: msg("admin.tickets.checkin.no_ticket_found", "No ticket this list admits matches."),
  noOrderRead: msg(
    "admin.tickets.checkin.code_only",
    "Your role sees no buyers' names: type the order code the buyer shows, from the mail or the order page.",
  ),
  checkedInAt: msg("admin.tickets.checkin.checked_in_at", "Checked in {time}"),
  admitTicket: msg("admin.tickets.checkin.admit_ticket", "Check in"),
  admitTicketOf: msg("admin.tickets.checkin.admit_ticket_of", "Check in {name}"),
  listToUse: msg("admin.tickets.checkin.list_to_use", "On the list"),
  noListFor: msg(
    "admin.tickets.checkin.no_list_for",
    "No list admits this kind of ticket. Add a day or edition list under Check-in.",
  ),
  priorScans: msg("admin.tickets.checkin.prior_scans", "Its scans"),
  noPriorScans: msg("admin.tickets.checkin.no_prior_scans", "Not checked in anywhere yet."),
  close: msg("admin.tickets.checkin.close", "Close"),
  // Outcomes (H4).
  ok: msg("admin.tickets.checkin.outcome.ok", "Checked in."),
  alreadyUsed: msg(
    "admin.tickets.checkin.outcome.already_used",
    "Already checked in on this list: first at {time} by {device} ({count, plural, one {# scan} other {# scans}}).",
  ),
  oCancelled: msg("admin.tickets.checkin.outcome.cancelled", "This ticket is cancelled."),
  oBlocked: msg(
    "admin.tickets.checkin.outcome.blocked",
    "This ticket is blocked: its order is disputed.",
  ),
  oRevoked: msg("admin.tickets.checkin.outcome.revoked", "This ticket's code is no longer valid."),
  oWrongList: msg(
    "admin.tickets.checkin.outcome.wrong_list",
    "This list does not admit this ticket.",
  ),
  oNotYet: msg(
    "admin.tickets.checkin.outcome.not_yet_valid",
    "Not yet: the list or the ticket opens later.",
  ),
  oExpired: msg(
    "admin.tickets.checkin.outcome.expired",
    "No longer: the list or the ticket has closed.",
  ),
  oTest: msg(
    "admin.tickets.checkin.outcome.test",
    "A test ticket: refused at the door and never recorded.",
  ),
  oUnknown: msg("admin.tickets.checkin.outcome.unknown", "This ticket is not known."),
};

/** "Lists", "Devices" and "Duplicates", the tabs of check-in. */
export function CheckInTabs({ current }: { current: "lists" | "devices" | "duplicates" }) {
  const t = useT();
  const paths = useTicketPaths();
  return (
    <ScreenTabs
      label={t(CI.title)}
      current={current}
      tabs={[
        { id: "lists", label: t(CI.lists), to: paths.checkIn },
        { id: "devices", label: t(CI.devices), to: paths.devices },
        { id: "duplicates", label: t(CI.duplicates), to: paths.duplicates },
      ]}
    />
  );
}

/** Check-in's screens for a role without `checkin:scan`: one line that says so. */
export function CheckInForbidden() {
  const t = useT();
  return <StatePanel icon={<ShieldX />} title={t(CI.title)} description={t(CI.forbidden)} />;
}

/** A list as the screens show it: the record (absent while loading) and the window in force. */
export interface ListView {
  id: string;
  record?: CheckInListResource;
  live: CheckInDeviceList;
}

/** The edition's lists, records and windows in force together, in the overview's order. */
export function useListViews() {
  const { org } = useOrg();
  const ctx = useEventCtx();
  const edition = ctx.edition!.id;
  const overview = useQuery(checkInOverviewQuery(org.id, edition));
  const records = useQuery(checkInListsQuery(org.id, edition));
  const views = useMemo<ListView[]>(() => {
    const byId = new Map((records.data ?? []).map((r) => [r.id, r]));
    return (overview.data?.lists ?? []).map((live) => ({
      id: live.id,
      live,
      ...(byId.has(live.id) ? { record: byId.get(live.id)! } : {}),
    }));
  }, [overview.data, records.data]);
  return {
    views,
    isLoading: overview.isLoading || records.isLoading,
    error: overview.error ?? records.error,
    refetch: () => {
      void overview.refetch();
      void records.refetch();
    },
  };
}

/** A list's name: its own, else its session's title, else that it has none. */
export function useListName(): (
  live: Pick<CheckInDeviceList, "name" | "sessionId" | "admits" | "automatic">,
) => string {
  const t = useT();
  const ctx = useEventCtx();
  const sessions = useLookup("session");
  return (live) =>
    live.name ||
    (live.sessionId
      ? itemLabel("session", sessions.byId.get(live.sessionId), ctx.locales, t(CI.unknownSession))
      : live.automatic && live.admits.kind === "edition"
        ? t(CI.editionList)
        : t(CI.unnamed));
}

/** The festival day `day` as an instant window: from the edition's day start to the next. */
function dayWindow(day: string, dayStartsAt: string | undefined, timeZone: string) {
  const start = dayStartsAt ?? "00:00";
  return {
    from: fromZonedInput(`${day}T${start}`, timeZone) ?? undefined,
    until: fromZonedInput(`${addDays(day, 1)}T${start}`, timeZone) ?? undefined,
  };
}

type WindowState = "open" | "upcoming" | "closed";

/** The window a list is open in now, and whether it is open, in words. */
export function useWindow() {
  const t = useT();
  const f = useFormat();
  const ctx = useEventCtx();
  const dayStartsAt = (ctx.edition as { dayStartsAt?: string } | null)?.dayStartsAt;
  const at = (v: string) => f.dateTime(v, ctx.timeZone);
  const bounds = (live: CheckInDeviceList): { from?: string; until?: string } =>
    live.validFrom || live.validUntil
      ? {
          ...(live.validFrom ? { from: live.validFrom } : {}),
          ...(live.validUntil ? { until: live.validUntil } : {}),
        }
      : live.admits.kind === "day"
        ? dayWindow(live.admits.day, dayStartsAt, ctx.timeZone)
        : {};
  const state = (live: CheckInDeviceList, now = Date.now()): WindowState => {
    const b = bounds(live);
    if (b.from && now < Date.parse(b.from)) return "upcoming";
    if (b.until && now >= Date.parse(b.until)) return "closed";
    return "open";
  };
  const text = (live: CheckInDeviceList): string => {
    const b = bounds(live);
    if (!live.validFrom && !live.validUntil && live.admits.kind === "day" && b.from && b.until)
      return t(CI.windowDay, { start: at(b.from), end: at(b.until) });
    if (b.from && b.until) {
      // A window within one day says its end as a time.
      const sameDay =
        toZonedInput(b.from, ctx.timeZone).slice(0, 10) ===
        toZonedInput(new Date(Date.parse(b.until) - 1).toISOString(), ctx.timeZone).slice(0, 10);
      return t(CI.windowBetween, {
        start: at(b.from),
        end: sameDay ? f.time(b.until, ctx.timeZone) : at(b.until),
      });
    }
    if (b.from) return t(CI.windowFrom, { start: at(b.from) });
    if (b.until) return t(CI.windowUntil, { end: at(b.until) });
    return t(CI.windowNone);
  };
  /** Whether a list is open now or opens within a day: the doors staff look at first. */
  const current = (live: CheckInDeviceList, now = Date.now()) => {
    const st = state(live, now);
    if (st === "open") return true;
    const from = bounds(live).from;
    return st === "upcoming" && from !== undefined && Date.parse(from) - now <= 86_400_000;
  };
  return { state, text, current };
}

/** Whether the window in force is staff's or the server's default. */
export const ownWindow = (v: ListView) =>
  Boolean(v.record?.validFrom || v.record?.validUntil) || v.record === undefined;

export function WindowBadge({ state }: { state: WindowState }) {
  const t = useT();
  return state === "open" ? (
    <Badge tone="success">{t(CI.open)}</Badge>
  ) : state === "upcoming" ? (
    <Badge tone="neutral">{t(CI.upcoming)}</Badge>
  ) : (
    <Badge tone="neutral">{t(CI.closed)}</Badge>
  );
}

/** What a list admits, in a few words. */
export function useAdmitsText(): (live: CheckInDeviceList) => string {
  const t = useT();
  const f = useFormat();
  return (live) =>
    live.admits.kind === "edition"
      ? t(CI.admitsEdition)
      : live.admits.kind === "day"
        ? t(CI.admitsDay, { day: f.date(live.admits.day) })
        : t(CI.admitsSession);
}

/** The edition's festival days, first to last; empty without dates. */
function useEditionDays(): string[] {
  const ctx = useEventCtx();
  return useMemo(() => {
    const days = ctx.edition ? editionDays(ctx.edition) : null;
    if (!days) return [];
    const out: string[] = [];
    for (let d = days[0]; d <= days[1] && out.length < 400; d = addDays(d, 1)) out.push(d);
    return out;
  }, [ctx.edition]);
}

/** How many lists the screen shows at first, and more at each "Show more". */
const PAGE = 50;

/** How often counts and scans of a list open now are read again. */
export const LIVE_MS = 10_000;

export function CheckInListsScreen() {
  const t = useT();
  const { can } = useOrg();
  useDocumentTitle(t(CI.title));
  if (!can("checkin:scan")) return <CheckInForbidden />;
  return <Lists />;
}

function Lists() {
  const t = useT();
  const f = useFormat();
  const { org, can } = useOrg();
  const paths = useTicketPaths();
  const navigate = useNavigate();
  const listName = useListName();
  const admitsText = useAdmitsText();
  const win = useWindow();
  const { views, isLoading, error, refetch } = useListViews();
  const [editing, setEditing] = useState<CheckInListResource | "new" | null>(null);
  const [when, setWhen] = useState<"current" | "later" | "closed" | "all">("current");
  const [text, setText] = useState("");
  const [shown, setShown] = useState(PAGE);
  const canWrite = can("tickets:write");
  const words = text.trim().toLocaleLowerCase();
  const matching = views.filter(
    (v) =>
      (when === "all" ||
        (when === "current"
          ? win.current(v.live)
          : when === "later"
            ? win.state(v.live) === "upcoming" && !win.current(v.live)
            : win.state(v.live) === "closed")) &&
      (!words || listName(v.live).toLocaleLowerCase().includes(words)),
  );
  const rows = matching.slice(0, shown);
  // Counts are read for the rows shown, and again every few seconds for those open now.
  const counts = useQueries({
    queries: rows.map((v) => ({
      ...checkInCountsQuery(org.id, v.id),
      refetchInterval: win.state(v.live) === "open" ? LIVE_MS : (false as const),
    })),
  });
  return (
    <>
      <PageHeader
        title={t(CI.title)}
        description={t(CI.intro)}
        primaryAction={
          canWrite ? (
            <PrimaryActionButton onClick={() => setEditing("new")}>
              <Plus aria-hidden="true" />
              <span>{t(CI.add)}</span>
            </PrimaryActionButton>
          ) : null
        }
      />
      <CheckInTabs current="lists" />
      {isLoading ? (
        <Loading shape="table" />
      ) : error ? (
        <LoadError error={error} retry={refetch} />
      ) : views.length === 0 ? (
        <EmptyState icon={<ListChecks aria-hidden="true" />} title={t(CI.empty)} />
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-end gap-3">
            <Segmented
              label={t(CI.when)}
              value={when}
              onChange={(v) => {
                setWhen(v);
                setShown(PAGE);
              }}
              options={[
                { value: "current", label: t(CI.whenCurrent) },
                { value: "later", label: t(CI.whenLater) },
                { value: "closed", label: t(CI.whenClosed) },
                { value: "all", label: t(CI.whenAll) },
              ]}
            />
            <label className="relative max-w-xs min-w-48 flex-1">
              <span className="sr-only">{t(CI.search)}</span>
              <Search
                className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                type="search"
                value={text}
                placeholder={t(CI.search)}
                className="ps-8"
                onChange={(e) => {
                  setText(e.target.value);
                  setShown(PAGE);
                }}
              />
            </label>
          </div>
          {rows.length === 0 ? (
            <EmptyState icon={<ListChecks aria-hidden="true" />} title={t(CI.noMatch)} />
          ) : (
            <Table>
              <THead>
                <Tr>
                  <Th>{t(CI.colList)}</Th>
                  <Th>{t(CI.colAdmits)}</Th>
                  <Th>{t(CI.colWindow)}</Th>
                  <Th className="text-end">{t(CI.colIn)}</Th>
                  {canWrite ? <Th className="w-0" /> : null}
                </Tr>
              </THead>
              <TBody>
                {rows.map((v, i) => {
                  const c = counts[i]?.data;
                  const name = listName(v.live);
                  return (
                    <Tr
                      key={v.id}
                      className="cursor-pointer"
                      onClick={(e) => {
                        if ((e.target as HTMLElement).closest("a, button")) return;
                        void navigate({ to: paths.checkInList(v.id) });
                      }}
                    >
                      <Td className="max-w-72">
                        <span className="flex min-w-0 flex-col gap-1">
                          <Link
                            to={paths.checkInList(v.id)}
                            className="truncate font-medium hover:underline"
                          >
                            {name}
                          </Link>
                          <span className="flex flex-wrap gap-1">
                            {v.live.automatic ? (
                              <Badge tone="neutral">
                                {t(v.live.sessionId ? CI.automatic : CI.automaticEdition)}
                              </Badge>
                            ) : null}
                            {v.live.fastMode ? <Badge tone="warning">{t(CI.fast)}</Badge> : null}
                          </span>
                        </span>
                      </Td>
                      <Td className="text-sm">
                        <span className="flex flex-col">
                          <span>{admitsText(v.live)}</span>
                          <span className="text-xs text-muted-foreground">
                            {v.live.typeShortIds
                              ? t(CI.someTypes, { count: v.live.typeShortIds.length })
                              : t(CI.allTypes)}
                          </span>
                        </span>
                      </Td>
                      <Td className="text-sm">
                        <span className="flex flex-col items-start gap-1">
                          <WindowBadge state={win.state(v.live)} />
                          <span className="text-xs text-muted-foreground">
                            {win.text(v.live)}
                            {ownWindow(v) ? null : ` (${t(CI.windowDefault)})`}
                          </span>
                        </span>
                      </Td>
                      <Td className="text-end tabular-nums">
                        {c ? (
                          <span className="flex flex-col items-end gap-1">
                            <span>
                              {t(CI.ofExpected, {
                                admitted: f.number(c.admitted),
                                expected: f.number(c.expected),
                              })}
                            </span>
                            <Progress
                              className="w-24"
                              value={c.admitted}
                              max={Math.max(c.expected, 1)}
                              label={t(CI.inLabel, {
                                name,
                                admitted: f.number(c.admitted),
                                expected: f.number(c.expected),
                              })}
                            />
                          </span>
                        ) : null}
                      </Td>
                      {canWrite ? (
                        <Td>
                          {v.record ? (
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              aria-label={t(CI.editOf, { name })}
                              onClick={() => setEditing(v.record!)}
                            >
                              <Pencil aria-hidden="true" />
                            </Button>
                          ) : null}
                        </Td>
                      ) : null}
                    </Tr>
                  );
                })}
              </TBody>
            </Table>
          )}
          {matching.length > shown ? (
            <div className="flex justify-center py-4">
              <Button variant="outline" onClick={() => setShown((n) => n + PAGE)}>
                {t(CI.showMore, { count: matching.length - shown })}
              </Button>
            </div>
          ) : null}
        </>
      )}
      <ListDialog list={editing} onClose={() => setEditing(null)} />
    </>
  );
}

interface ListDraft {
  name: string;
  admits: "edition" | "day" | "session" | "";
  day: string;
  sessionId: string;
  ticketTypeIds: string[];
  /** Wall-clock times in the edition's time zone, as the inputs hold them. */
  validFrom: string;
  validUntil: string;
  fastMode: boolean;
}

const NEW_LIST: Partial<CheckInListResource> = {};

const SESSION_FIELD: FieldDesc = {
  name: "sessionId",
  kind: "relation",
  ref: "session",
  label: { text: "" },
  translatable: false,
  required: true,
  multiple: false,
};

/** A list's dialog: `list` is the one to edit, "new" for a new one, null when closed. */
export function ListDialog({
  list,
  onClose,
}: {
  list: CheckInListResource | "new" | null;
  onClose: () => void;
}) {
  const t = useT();
  return (
    <Dialog
      open={list !== null}
      onOpenChange={(o) => !o && onClose()}
      title={t(list === "new" ? CI.newTitle : CI.editTitle)}
      size="lg"
    >
      {list !== null ? (
        <ListForm
          key={list === "new" ? "new" : list.id}
          list={list === "new" ? null : list}
          onDone={onClose}
        />
      ) : null}
    </Dialog>
  );
}

function ListForm({ list, onDone }: { list: CheckInListResource | null; onDone: () => void }) {
  const t = useT();
  const f = useFormat();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const navigate = useNavigate();
  const paths = useTicketPaths();
  const days = useEditionDays();
  const types = useQuery(allTypesQuery(org.id, ctx.edition!.id));
  const { views } = useListViews();
  const win = useWindow();
  const zone = ctx.timeZone;
  const [theirs, setTheirs] = useState(false);
  const [tried, setTried] = useState(false);
  const toDraft = (l: Partial<CheckInListResource>): ListDraft => ({
    name: l.name ?? "",
    admits: l.admits ?? "",
    day: l.day ?? "",
    sessionId: l.sessionId ?? "",
    ticketTypeIds: l.ticketTypeIds ?? [],
    validFrom: l.validFrom ? toZonedInput(l.validFrom, zone) : "",
    validUntil: l.validUntil ? toZonedInput(l.validUntil, zone) : "",
    fastMode: l.fastMode === true,
  });
  const instant = (v: string) => (v ? (fromZonedInput(v, zone) ?? null) : null);
  const toBody = (d: ListDraft) => ({
    name: d.name.trim() || null,
    ticketTypeIds: d.ticketTypeIds.length ? d.ticketTypeIds : null,
    validFrom: instant(d.validFrom),
    validUntil: instant(d.validUntil),
    fastMode: d.fastMode ? true : null,
  });
  const d = useRecordDraft<Partial<CheckInListResource>, ListDraft, Record<string, unknown>>(
    list ?? NEW_LIST,
    {
      toDraft,
      toPatch: (from, draft) => {
        const b = toBody(draft);
        if (!list) {
          return {
            ...Object.fromEntries(Object.entries(b).filter(([, v]) => v !== null)),
            admits: draft.admits,
            ...(draft.admits === "day" ? { day: draft.day } : {}),
            ...(draft.admits === "session" ? { sessionId: draft.sessionId } : {}),
          };
        }
        const a = toBody(from);
        return Object.fromEntries(
          Object.entries(b).filter(
            ([k, v]) => JSON.stringify(v) !== JSON.stringify(a[k as keyof typeof a]),
          ),
        );
      },
      send: (patch, base) =>
        base.id
          ? api.checkinLists.update(base.id, patch as never, { ifMatch: base.updatedAt! })
          : api.checkinLists.create({ ...(patch as object), editionId: ctx.edition!.id } as never),
      read: () => api.checkinLists.get(list!.id),
      done: t(CI.saved),
      invalidates: [checkInKeys.all(org.id)],
      after: async (saved) => {
        onDone();
        if (!list && saved && typeof saved === "object" && "id" in saved)
          await navigate({ to: paths.checkInList(String(saved.id)) });
      },
      failure: "inline",
    },
  );
  const draft = d.draft;
  const set = (patch: Partial<ListDraft>) => d.setDraft((x) => ({ ...x, ...patch }));
  const from = instant(draft.validFrom);
  const until = instant(draft.validUntil);
  const windowBad = Boolean(from && until && Date.parse(until) <= Date.parse(from));
  const admitsMissing = !list && draft.admits === "";
  const dayMissing = !list && draft.admits === "day" && !draft.day;
  const sessionMissing = !list && draft.admits === "session" && !draft.sessionId;
  const invalid = windowBad || admitsMissing || dayMissing || sessionMissing;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (invalid || (list && !d.dirty)) return;
    setTheirs(false);
    const r = await d.save();
    if (r.status === "conflict" && (await d.resolve("theirs")).status === "saved") setTheirs(true);
  };
  const admits = list?.admits ?? draft.admits;
  // A session's list admits session tickets; a day's or the edition's, passes and day tickets.
  const typeOptions = (types.data ?? [])
    .filter((x: TicketTypeResource) =>
      admits === "session" ? x.scope === "session" : admits ? x.scope !== "session" : true,
    )
    .map((x) => ({ value: x.id, label: { text: pickText(x.name, ctx.locales) ?? x.id } }));
  const live = list ? views.find((v) => v.id === list.id)?.live : undefined;
  const failure = d.error ? errorMessage(t, d.error) : null;
  const admitsWords: Record<string, string> = {
    edition: t(CI.optEdition),
    day: t(CI.optDay),
    session: t(CI.optSession),
  };
  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-5">
      {theirs ? <Alert tone="warning">{t(CI.changed)}</Alert> : null}
      {list ? (
        <Field label={t(CI.admits)} help={t(CI.admitsFixed)}>
          <p className="text-sm">
            {admitsWords[list.admits]}
            {list.day ? ` · ${f.date(list.day)}` : null}
            {list.automatic ? ` · ${t(CI.automatic)}` : null}
          </p>
        </Field>
      ) : (
        <Radios
          label={t(CI.admits)}
          name="checkin-admits"
          value={draft.admits || undefined}
          onChange={(v) => set({ admits: v, ticketTypeIds: [] })}
          error={tried && admitsMissing ? t(CI.required) : undefined}
          options={[
            { value: "edition", label: t(CI.optEdition), help: t(CI.optEditionHelp) },
            {
              value: "day",
              label: t(CI.optDay),
              help: t(CI.optDayHelp),
              disabled: days.length === 0,
            },
            { value: "session", label: t(CI.optSession), help: t(CI.optSessionHelp) },
          ]}
        />
      )}
      {!list && draft.admits === "day" ? (
        days.length === 0 ? (
          <Alert tone="warning">{t(CI.noDays)}</Alert>
        ) : (
          <Field label={t(CI.day)} error={tried && dayMissing ? t(CI.required) : undefined}>
            <Select
              value={draft.day}
              className="w-auto min-w-56"
              onChange={(e) => set({ day: e.target.value })}
            >
              <option value="" />
              {days.map((day) => (
                <option key={day} value={day}>
                  {f.date(day, "full")}
                </option>
              ))}
            </Select>
          </Field>
        )
      ) : null}
      {!list && draft.admits === "session" ? (
        <Field label={t(CI.session)} error={tried && sessionMissing ? t(CI.required) : undefined}>
          <RelationWidget
            field={SESSION_FIELD}
            value={draft.sessionId || undefined}
            onChange={(v) => set({ sessionId: typeof v === "string" ? v : "" })}
            disabled={false}
            locale={null}
          />
        </Field>
      ) : null}
      <Field label={t(CI.name)} help={t(CI.nameHelp)}>
        <Input value={draft.name} maxLength={200} onChange={(e) => set({ name: e.target.value })} />
      </Field>
      <Field label={t(CI.types)} help={t(CI.typesHelp)} group>
        {typeOptions.length ? (
          <ChoicesWidget
            field={{
              name: "ticketTypeIds",
              kind: "enum",
              label: { text: t(CI.types) },
              translatable: false,
              required: false,
              multiple: true,
              options: typeOptions,
            }}
            value={draft.ticketTypeIds}
            onChange={(v) => set({ ticketTypeIds: Array.isArray(v) ? (v as string[]) : [] })}
            disabled={false}
            locale={null}
          />
        ) : (
          <p className="text-sm text-muted-foreground">{t(CI.noTypes)}</p>
        )}
      </Field>
      <fieldset className="flex flex-col gap-2">
        <div className="flex flex-wrap gap-4">
          <Field label={t(CI.validFrom)}>
            <Input
              type="datetime-local"
              value={draft.validFrom}
              onChange={(e) => set({ validFrom: e.target.value })}
            />
          </Field>
          <Field label={t(CI.validUntil)} error={windowBad ? t(CI.windowInvalid) : undefined}>
            <Input
              type="datetime-local"
              value={draft.validUntil}
              onChange={(e) => set({ validUntil: e.target.value })}
            />
          </Field>
        </div>
        <p className="text-[0.8125rem] text-muted-foreground">
          {t(CI.windowHelp)} {t(CI.zone, { zone: zone.replaceAll("_", " ") })}
        </p>
        {live ? (
          <p className="text-[0.8125rem] text-muted-foreground">
            {t(CI.windowInForce, { window: win.text(live) })}
          </p>
        ) : null}
      </fieldset>
      <Field label={t(CI.fastMode)} help={t(CI.fastHelp)} inline>
        <FieldCheckbox checked={draft.fastMode} onChange={(v) => set({ fastMode: v })} />
      </Field>
      {failure ? <Alert tone="danger">{failure}</Alert> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" onClick={onDone} disabled={d.saving}>
          {t(CI.cancel)}
        </Button>
        <Button type="submit" disabled={d.saving || (!!list && !d.dirty)}>
          {d.saving ? t(CI.saving) : t(CI.save)}
        </Button>
      </div>
    </form>
  );
}

/** A device's name in a scan: the admin's own scans are said so. */
export function useDeviceText(): (scan: Pick<CheckInScan, "device" | "deviceId">) => string {
  const t = useT();
  return (s) => (!s.deviceId && s.device === "admin" ? t(CI.admin) : s.device);
}

/** Asks, then undoes a scan. */
export function UndoScan({ scan, onClose }: { scan: CheckInScan | null; onClose: () => void }) {
  const t = useT();
  const { org } = useOrg();
  const undo = useWrite({
    run: (s: CheckInScan) => api.checkin.undoScan(s.id),
    done: t(CI.undoneDone),
    invalidates: [checkInKeys.all(org.id)],
  });
  return (
    <ConfirmDialog
      open={scan !== null}
      onOpenChange={(o) => !o && onClose()}
      title={t(CI.undoTitle)}
      description={t(CI.undoBody)}
      confirmLabel={t(CI.undo)}
      cancelLabel={t(CI.cancel)}
      onConfirm={() => (scan ? undo.attempt(scan) : undefined)}
    />
  );
}

/** What a scan decided, in words, as an alert of its tone. */
export function OutcomeAlert({ result }: { result: CheckInScanResult }) {
  const t = useT();
  const f = useFormat();
  const ctx = useEventCtx();
  const words: Record<CheckInScanResult["outcome"], string> = {
    ok: t(CI.ok),
    already_used: t(CI.alreadyUsed, {
      time: result.firstScan ? f.dateTime(result.firstScan.at, ctx.timeZone) : "",
      device: result.firstScan?.device === "admin" ? t(CI.admin) : (result.firstScan?.device ?? ""),
      count: result.scanCount ?? 1,
    }),
    cancelled: t(CI.oCancelled),
    blocked: t(CI.oBlocked),
    revoked: t(CI.oRevoked),
    wrong_list: t(CI.oWrongList),
    not_yet_valid: t(CI.oNotYet),
    expired: t(CI.oExpired),
    test: t(CI.oTest),
    unknown: t(CI.oUnknown),
  };
  const ticket = result.ticket;
  return (
    <div role="status" data-testid="checkin-outcome">
      <Alert tone={result.outcome === "ok" ? "success" : "danger"}>
        <p className="font-medium">{words[result.outcome]}</p>
        {ticket ? (
          <p className="text-sm">
            {[ticket.typeName, ticket.sessionTitle, ticket.holderName, ticket.orderCode]
              .filter(Boolean)
              .join(" · ")}
          </p>
        ) : null}
        {ticket?.checkInText ? <p className="text-sm font-medium">{ticket.checkInText}</p> : null}
      </Alert>
    </div>
  );
}

/** Checks a ticket in on `listId`, and holds what was decided. */
export function useAdmit(onResult?: (r: CheckInScanResult) => void) {
  const { org } = useOrg();
  const { locale } = useI18n();
  const [result, setResult] = useState<CheckInScanResult | null>(null);
  const write = useWrite({
    run: (v: { listId: string; ticketId: string }) => api.checkin.admit(v, { locale }),
    invalidates: [checkInKeys.all(org.id)],
    after: (r) => {
      setResult(r);
      onResult?.(r);
    },
    failure: "inline",
  });
  return { write, result, clear: () => setResult(null) };
}

/**
 * Checking one ticket in from its order: the lists that may admit it (a session ticket the
 * session's lists, a pass or a day ticket the day and edition lists), its scans so far, and the
 * decision. The server decides; the choice of lists only leaves out those that never admit it.
 */
export function AdmitTicketDialog({
  ticket,
  onClose,
}: {
  ticket: { id: string; name: string; sessionId?: string };
  onClose: () => void;
}) {
  const t = useT();
  const f = useFormat();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const listName = useListName();
  const win = useWindow();
  const deviceText = useDeviceText();
  const { views, isLoading, error } = useListViews();
  const candidates = views.filter((v) =>
    ticket.sessionId ? v.live.sessionId === ticket.sessionId : v.live.admits.kind !== "session",
  );
  const [chosen, setChosen] = useState<string | null>(null);
  const listId =
    chosen ?? (candidates.find((v) => win.state(v.live) === "open") ?? candidates[0])?.id ?? null;
  const params = { edition: ctx.edition!.id, ticket: ticket.id };
  const scans = useQuery({
    queryKey: checkInKeys.scans(org.id, ctx.edition!.id, params),
    queryFn: () => api.checkin.scans(params),
  });
  const { write, result, clear } = useAdmit();
  const listOf = (id: string) => views.find((v) => v.id === id);
  let body: ReactNode;
  if (isLoading) body = <Loading shape="form" />;
  else if (error) body = <Alert tone="danger">{errorMessage(t, error)}</Alert>;
  else if (!candidates.length) body = <Alert tone="info">{t(CI.noListFor)}</Alert>;
  else
    body = (
      <Field label={t(CI.listToUse)}>
        <Select
          value={listId ?? ""}
          onChange={(e) => {
            setChosen(e.target.value);
            clear();
          }}
        >
          {candidates.map((v) => (
            <option key={v.id} value={v.id}>
              {listName(v.live)} · {win.text(v.live)}
            </option>
          ))}
        </Select>
      </Field>
    );
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !write.isPending && onClose()}
      title={t(CI.admitTicketOf, { name: ticket.name })}
      description={t(CI.admitBody)}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={write.isPending}>
            {t(CI.close)}
          </Button>
          <Button
            disabled={!listId || write.isPending}
            aria-busy={write.isPending}
            onClick={() => {
              clear();
              if (listId) write.mutate({ listId, ticketId: ticket.id });
            }}
          >
            <UserCheck aria-hidden="true" />
            {t(CI.admitTicket)}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {body}
        <div className="flex flex-col gap-1">
          <h3 className="text-sm font-medium">{t(CI.priorScans)}</h3>
          {scans.data?.items.length ? (
            <ul className="flex flex-col gap-1 text-sm">
              {scans.data.items.map((s) => (
                <li key={s.id} className={s.undoneAt ? "text-muted-foreground line-through" : ""}>
                  {f.dateTime(s.scannedAt, ctx.timeZone)} · {deviceText(s)} ·{" "}
                  {listOf(s.listId) ? listName(listOf(s.listId)!.live) : ""}
                </li>
              ))}
            </ul>
          ) : scans.isLoading ? null : (
            <p className="text-sm text-muted-foreground">{t(CI.noPriorScans)}</p>
          )}
        </div>
        {result ? <OutcomeAlert result={result} /> : null}
        {write.error ? <Alert tone="danger">{errorMessage(t, write.error)}</Alert> : null}
      </div>
    </Dialog>
  );
}

/**
 * A session's timing as one control: with a start (and an optional end and doors time), on a day
 * without a time yet, or not scheduled yet. Switching mode clears the fields the other modes use,
 * so the session never holds both a day and a start; what they held comes back when switching back
 * before saving. Beside it, the "Cancelled" and "Postponed" switches, which set `cancelledAt` or
 * `postponedAt` to the moment one is turned on, and turn the other off: a session is one or the
 * other. Then its tickets, under a heading of their own (`sessionTicketsRow`).
 *
 * A session whose time overlaps another's at the same place gets a warning, as the calendar marks
 * them: it can still be saved.
 */
import { msg, type MessageDescriptor } from "@openodeon/i18n";
import { Alert, cn, Switch } from "@openodeon/ui";
import { addDays, DAY_STARTS_AT_DEFAULT } from "@openodeon/schema";
import { useQuery } from "@tanstack/react-query";
import { useId } from "react";
import { useOrg } from "../auth/session.tsx";
import { overlapping } from "../calendar/model.ts";
import { listAll, useOptionalEventCtx, useSessionTitle } from "../content/context.tsx";
import { contentKeys } from "../content/queries.ts";
import { resourceApi, type Resource } from "../content/resources.ts";
import { useFormat } from "../i18n/format.ts";
import { useT, type T as Translate } from "../i18n/i18n.tsx";
import type { FieldDesc } from "./describe.ts";
import { outsideEdition, sessionDay } from "./edition-days.ts";
import { isEmpty } from "./patch.ts";
import { FieldRow, headedRow, type CustomRow } from "./schema-form.tsx";
import { M, type FormErrors } from "./validate.ts";

const T = {
  legend: msg("admin.session.timing", "Timing"),
  timed: msg("admin.session.timing.timed", "With a time"),
  timedHelp: msg("admin.session.timing.timed_help", "A start, and an end if known."),
  day: msg("admin.session.timing.day", "Day only"),
  dayHelp: msg("admin.session.timing.day_help", "The day is known, the time is announced later."),
  none: msg("admin.session.timing.none", "Not scheduled yet"),
  noneHelp: msg("admin.session.timing.none_help", "Neither the day nor the time is known."),
  outside: msg(
    "admin.session.timing.outside_edition",
    "This session falls on {day}, outside the edition's dates ({first} to {last}). It can still be saved.",
  ),
  overlap: msg("admin.session.timing.overlap", "“{name}” ({time})"),
  overlaps: msg(
    "admin.session.timing.overlaps",
    "This session overlaps {names} at the same place. It can still be saved.",
  ),
  cancelled: msg("admin.session.cancelled", "Cancelled"),
  cancelledHelp: msg(
    "admin.session.cancelled_help",
    "It stays in the programme, marked as cancelled, and favorites get no reminder for it.",
  ),
  cancelledSince: msg("admin.session.cancelled_since", "Cancelled on {when}."),
  postponed: msg("admin.session.postponed", "Postponed"),
  postponedHelp: msg(
    "admin.session.postponed_help",
    "It stays in the programme, marked as postponed, and favorites get no reminder for it.",
  ),
  postponedSince: msg("admin.session.postponed_since", "Postponed on {when}."),
  tickets: msg("admin.session.tickets", "Tickets"),
  ticketsHelp: msg(
    "admin.session.tickets_help",
    "Shown with the session. The ticket button leads to its first Tickets link.",
  ),
};

/**
 * The "Cancelled" and "Postponed" switches of a session: one on sets its instant to now and clears
 * the other's, off clears it.
 */
export function sessionCancelledRow(timeZone: string): CustomRow {
  return {
    covers: ["cancelledAt", "postponedAt"],
    render: ({ values, set, disabled }) => {
      const at = (name: string) =>
        typeof values[name] === "string" ? (values[name] as string) : undefined;
      const turn = (name: string, other: string) => (on: boolean) => {
        set(name, on ? new Date().toISOString() : undefined);
        if (on) set(other, undefined);
      };
      return (
        <div className="grid gap-2 sm:grid-cols-2">
          <SessionMark
            at={at("cancelledAt")}
            turn={turn("cancelledAt", "postponedAt")}
            disabled={disabled}
            timeZone={timeZone}
            label={T.cancelled}
            help={T.cancelledHelp}
            since={T.cancelledSince}
          />
          <SessionMark
            at={at("postponedAt")}
            turn={turn("postponedAt", "cancelledAt")}
            disabled={disabled}
            timeZone={timeZone}
            label={T.postponed}
            help={T.postponedHelp}
            since={T.postponedSince}
          />
        </div>
      );
    },
  };
}

function SessionMark({
  at,
  turn,
  disabled,
  timeZone,
  label,
  help,
  since,
}: {
  at: string | undefined;
  turn: (on: boolean) => void;
  disabled: boolean;
  timeZone: string;
  label: MessageDescriptor;
  help: MessageDescriptor;
  since: MessageDescriptor;
}) {
  const t = useT();
  const f = useFormat();
  const id = useId();
  return (
    <div className="flex items-start gap-3 rounded-md border p-3">
      <Switch
        id={id}
        checked={at !== undefined}
        disabled={disabled}
        onCheckedChange={turn}
        className="mt-0.5"
      />
      <div className="text-sm">
        <label htmlFor={id} className="block font-medium">
          {t(label)}
        </label>
        <span className="block text-xs text-muted-foreground">
          {t(help)}
          {at ? <> {t(since, { when: f.dateTime(at, timeZone) })}</> : null}
        </span>
      </div>
    </div>
  );
}

/** Fields of a session's tickets, in this order, under the "Tickets" heading. */
const TICKET_FIELDS = [
  "priceMin",
  "priceMax",
  "currency",
  "availability",
  "onSaleAt",
  "minimumAge",
];

/** The session's price, availability, sales date and minimum age, under a heading. */
export function sessionTicketsRow(fields: FieldDesc[], locales: string[], t: Translate): CustomRow {
  const byName = new Map(fields.map((f) => [f.name, f]));
  return headedRow(
    TICKET_FIELDS.flatMap((n) => byName.get(n) ?? []),
    t(T.tickets),
    t(T.ticketsHelp),
    locales,
  );
}

type Mode = "timed" | "day" | "none";

/** `id` is the session's, null for a new one. */
export function sessionTimingRow(
  fields: FieldDesc[],
  locales: string[],
  locale: string,
  id: string | null,
): CustomRow {
  const byName = new Map(fields.map((f) => [f.name, f]));
  return {
    covers: ["startsAt", "endsAt", "doorsAt", "day"],
    // A mode that was chosen and left empty would save as "not scheduled yet" without a word.
    validate: (values): FormErrors => {
      if (values.__timing === "timed" && isEmpty(values.startsAt))
        return { startsAt: { message: M.required } };
      if (values.__timing === "day" && isEmpty(values.day)) return { day: { message: M.required } };
      return {};
    },
    render: ({ values, set, errors, disabled }) => (
      <SessionTiming
        values={values}
        set={set}
        errors={errors}
        disabled={disabled}
        startsAt={byName.get("startsAt")!}
        endsAt={byName.get("endsAt")!}
        doorsAt={byName.get("doorsAt")!}
        day={byName.get("day")!}
        locales={locales}
        locale={locale}
        id={id}
      />
    ),
  };
}

/**
 * The sessions at the form's place whose times overlap the form's, from the days around its own
 * (one ending after midnight included). None without a time or a place, or when it is cancelled or
 * postponed.
 */
function useOverlaps(values: Record<string, unknown>, id: string | null): Resource[] {
  const { org } = useOrg();
  const ctx = useOptionalEventCtx();
  const edition = ctx?.edition;
  const rules = {
    timeZone: edition?.timeZone ?? "UTC",
    dayStartsAt: edition?.dayStartsAt ?? DAY_STARTS_AT_DEFAULT,
  };
  const placeId = typeof values.placeId === "string" ? values.placeId : null;
  const day =
    edition && placeId && typeof values.startsAt === "string"
      ? sessionDay(values, rules.timeZone, rules.dayStartsAt)
      : null;
  const q = useQuery({
    queryKey: contentKeys.sessionOverlaps(org.id, edition?.id, placeId, day),
    queryFn: () =>
      listAll(resourceApi("sessions").list, {
        edition: edition!.id,
        place: placeId,
        from: addDays(day!, -1),
        to: addDays(day!, 1),
      }),
    enabled: day !== null,
    staleTime: 30_000,
  });
  if (day === null || !q.data) return [];
  const self = { ...values, id: id ?? "", updatedAt: "", createdAt: "" } as Resource;
  return overlapping(self, q.data, rules);
}

function SessionTiming({
  values,
  set,
  errors,
  disabled,
  startsAt,
  endsAt,
  doorsAt,
  day,
  locales,
  locale,
  id,
}: Parameters<CustomRow["render"]>[0] & {
  startsAt: FieldDesc;
  endsAt: FieldDesc;
  doorsAt: FieldDesc;
  day: FieldDesc;
  locales: string[];
  locale: string;
  id: string | null;
}) {
  const t = useT();
  const f = useFormat();
  const name = useId();
  // Nothing ties a session to its edition's dates, so a wrong year or month only gets a warning.
  const ctx = useOptionalEventCtx();
  const edition = ctx?.edition;
  const overlaps = useOverlaps(values, id);
  const title = useSessionTitle(overlaps.length > 0);
  /** Another session as the warning names it: its name and its time. */
  const named = (s: Resource) => {
    const zone = edition?.timeZone;
    const start = f.time(String(s.startsAt), zone);
    return t(T.overlap, {
      name: title(s) || s.id,
      time: typeof s.endsAt === "string" ? `${start}–${f.time(s.endsAt, zone)}` : start,
    });
  };
  const outside =
    edition && outsideEdition(values, edition)
      ? sessionDay(values, edition.timeZone, edition.dayStartsAt)
      : null;
  const mode: Mode =
    values.startsAt !== undefined
      ? "timed"
      : values.day !== undefined
        ? "day"
        : ((values.__timing as Mode | undefined) ?? "none");
  const choose = (m: Mode) => {
    if (m === mode) return;
    const kept: Record<string, unknown> = { ...(values.__kept as object | undefined) };
    if (mode === "timed") {
      Object.assign(kept, {
        startsAt: values.startsAt,
        endsAt: values.endsAt,
        doorsAt: values.doorsAt,
      });
    }
    if (mode === "day") kept.day = values.day;
    set("__kept", kept);
    set("startsAt", m === "timed" ? kept.startsAt : undefined);
    set("endsAt", m === "timed" ? kept.endsAt : undefined);
    set("doorsAt", m === "timed" ? kept.doorsAt : undefined);
    set("day", m === "day" ? kept.day : undefined);
    set("__timing", m);
  };
  const options: { value: Mode; label: string; help: string }[] = [
    { value: "timed", label: t(T.timed), help: t(T.timedHelp) },
    { value: "day", label: t(T.day), help: t(T.dayHelp) },
    { value: "none", label: t(T.none), help: t(T.noneHelp) },
  ];
  return (
    <fieldset className="flex min-w-0 flex-col gap-4">
      <legend className="mb-1.5 text-sm font-medium">{t(T.legend)}</legend>
      <div className="grid gap-2 sm:grid-cols-3">
        {options.map((o) => (
          <label
            key={o.value}
            className={cn(
              "flex cursor-pointer items-start gap-2.5 rounded-md border border-input bg-surface px-3 py-2.5 text-sm transition-[border-color,background-color,box-shadow] duration-150 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60",
              mode === o.value
                ? "border-primary bg-accent/50 shadow-[0_0_0_1px_var(--primary)]"
                : "hover:bg-muted",
            )}
          >
            <input
              type="radio"
              name={name}
              value={o.value}
              checked={mode === o.value}
              disabled={disabled}
              onChange={() => choose(o.value)}
              className="mt-0.5 size-4 shrink-0 accent-primary"
            />
            <span>
              <span className="block font-medium">{o.label}</span>
              <span className="mt-0.5 block text-[0.8125rem] leading-snug text-muted-foreground">
                {o.help}
              </span>
            </span>
          </label>
        ))}
      </div>
      {mode === "timed" ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <FieldRow
            field={startsAt}
            value={values.startsAt}
            onChange={(v) => set("startsAt", v)}
            error={errors.startsAt}
            locales={locales}
            locale={locale}
            disabled={disabled}
          />
          <FieldRow
            field={endsAt}
            value={values.endsAt}
            onChange={(v) => set("endsAt", v)}
            error={errors.endsAt}
            locales={locales}
            locale={locale}
            disabled={disabled}
          />
          <FieldRow
            field={doorsAt}
            value={values.doorsAt}
            onChange={(v) => set("doorsAt", v)}
            error={errors.doorsAt}
            locales={locales}
            locale={locale}
            disabled={disabled}
          />
        </div>
      ) : null}
      {mode === "day" ? (
        <FieldRow
          field={day}
          value={values.day}
          onChange={(v) => set("day", v)}
          error={errors.day}
          locales={locales}
          locale={locale}
          disabled={disabled}
        />
      ) : null}
      {outside && edition?.startsOn && edition.endsOn ? (
        <Alert tone="warning">
          {t(T.outside, {
            day: f.date(outside),
            first: f.date(edition.startsOn),
            last: f.date(edition.endsOn),
          })}
        </Alert>
      ) : null}
      {overlaps.length ? (
        <Alert tone="warning">{t(T.overlaps, { names: f.list(overlaps.map(named)) })}</Alert>
      ) : null}
    </fieldset>
  );
}

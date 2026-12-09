/**
 * The "Books sessions" part of an `edition` type's form (A9): a pass or a pack whose holder books
 * sessions from the pass's page. Its rules are the session types it books, in order (a booking
 * takes the first the session sells that has seats left), how many bookings it holds (empty: any
 * number), whether its sessions may overlap, and when booking closes before a session.
 *
 * Said in place: bookings are free, and the rules are read when a holder books, so a change
 * reaches passes already sold.
 */
import { msg } from "@openodeon/i18n";
import { BOOKING_CLOSES_MAX, PASS_USES_MAX, type BookingRules } from "@openodeon/schema";
import { Alert, Button, Field, Input, Select } from "@openodeon/ui";
import { useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, X } from "lucide-react";
import { useState } from "react";
import { useOrg } from "../auth/session.tsx";
import { pickText, useEventCtx } from "../content/context.tsx";
import type { CustomRow, Values } from "../forms/schema-form.tsx";
import type { FormErrors } from "../forms/validate.ts";
import { useT } from "../i18n/i18n.tsx";
import { allTypesQuery } from "./queries.ts";
import { FieldCheckbox } from "./shared.tsx";

export const TB = {
  books: msg("field.ticketType.booking.label", "Books sessions"),
  booksHelp: msg(
    "admin.tickets.booking.books_help",
    "For a pass or a pack, such as five films: its holder books sessions from the pass's page, one ticket per session.",
  ),
  free: msg(
    "admin.tickets.booking.free",
    "Bookings are free: a booking takes no payment. The rules apply when a holder books, so a change here reaches passes already sold, a lower number of bookings included.",
  ),
  types: msg("field.bookingRules.ticketTypeIds.label", "Books sessions sold as"),
  typesHelp: msg(
    "admin.tickets.booking.types_help",
    "Session ticket types, in order: a booking takes the first one the session sells that has seats left.",
  ),
  add: msg("admin.tickets.booking.add", "Add a session type"),
  noSessionTypes: msg(
    "admin.tickets.booking.no_session_types",
    "The edition has no session ticket type yet. Add one, such as Adult, and name it in the sessions' price lists.",
  ),
  up: msg("admin.tickets.booking.up", "Move {name} up"),
  down: msg("admin.tickets.booking.down", "Move {name} down"),
  remove: msg("admin.tickets.booking.remove", "Remove {name}"),
  typesRequired: msg("admin.tickets.booking.types_required", "Choose at least one session type."),
  maxUses: msg("field.bookingRules.maxUses.label", "Bookings"),
  maxUsesHelp: msg(
    "admin.tickets.booking.max_uses_help",
    "How many sessions it books, 5 for a five-film pack. Empty: a pass that books any number. A cancelled booking gives its use back.",
  ),
  maxUsesInvalid: msg(
    "admin.tickets.booking.max_uses_invalid",
    "Enter a whole number from 1 to {max}, or leave it empty.",
  ),
  anyNumber: msg("admin.tickets.booking.any_number", "Any number"),
  overlap: msg("field.bookingRules.allowOverlap.label", "Books sessions that overlap"),
  overlapHelp: msg(
    "admin.tickets.booking.overlap_help",
    "Off, two bookings cannot be at the same time; sessions back to back are fine.",
  ),
  closes: msg("field.bookingRules.closesBefore.label", "Booking closes (minutes before)"),
  closesHelp: msg(
    "admin.tickets.booking.closes_help",
    "Booking and cancelling a booking close this many minutes before the session starts. Empty: at its start.",
  ),
  closesInvalid: msg(
    "admin.tickets.booking.closes_invalid",
    "Enter a whole number of minutes from 0 to {max}, or leave it empty.",
  ),
  minutes: msg("admin.tickets.booking.minutes", "minutes"),
};

const intOf = (raw: string, min: number, max: number): number | null | undefined => {
  const v = raw.trim();
  if (v === "") return undefined;
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
};

/** The row of the type's form: shown for an `edition` type only. */
export const bookingRow: CustomRow = {
  covers: ["booking"],
  validate: (values): FormErrors => {
    const b = values.booking as BookingRules | undefined;
    if (values.scope !== "edition" || !b) return {};
    if (values.__bookingInvalid === "maxUses")
      return { booking: { message: TB.maxUsesInvalid, values: { max: PASS_USES_MAX } } };
    if (values.__bookingInvalid === "closesBefore")
      return { booking: { message: TB.closesInvalid, values: { max: BOOKING_CLOSES_MAX } } };
    return b.ticketTypeIds.length ? {} : { booking: { message: TB.typesRequired } };
  },
  render: ({ values, set, errors, disabled }) =>
    values.scope === "edition" ? (
      <BookingFields values={values} set={set} error={errors.booking} disabled={disabled} />
    ) : null,
};

function BookingFields({
  values,
  set,
  error,
  disabled,
}: {
  values: Values;
  set: (name: string, value: unknown) => void;
  error: FormErrors[string] | undefined;
  disabled: boolean;
}) {
  const t = useT();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const types = useQuery(allTypesQuery(org.id, ctx.edition!.id));
  const rules = values.booking as BookingRules | undefined;
  const [uses, setUses] = useState(rules?.maxUses === undefined ? "" : String(rules.maxUses));
  const [closes, setCloses] = useState(
    rules?.closesBefore === undefined ? "" : String(rules.closesBefore),
  );
  const sessionTypes = (types.data ?? []).filter((x) => x.scope === "session");
  const nameOf = (id: string) =>
    pickText(sessionTypes.find((x) => x.id === id)?.name, ctx.locales) ?? id;
  const put = (next: BookingRules | undefined) => set("booking", next);
  const patch = (p: Partial<BookingRules>) => {
    const next = { ...rules!, ...p };
    for (const k of Object.keys(next) as (keyof BookingRules)[])
      if (next[k] === undefined) delete next[k];
    put(next);
  };
  const chosen = rules?.ticketTypeIds ?? [];
  const move = (i: number, by: number) => {
    const next = [...chosen];
    const [x] = next.splice(i, 1);
    next.splice(i + by, 0, x!);
    patch({ ticketTypeIds: next });
  };
  const usesBad = intOf(uses, 1, PASS_USES_MAX) === null;
  const closesBad = intOf(closes, 0, BOOKING_CLOSES_MAX) === null;
  return (
    <fieldset className="flex flex-col gap-4 rounded-lg border p-4" data-testid="booking-rules">
      <Field label={t(TB.books)} help={t(TB.booksHelp)} inline>
        <FieldCheckbox
          checked={rules !== undefined}
          disabled={disabled}
          onChange={(on) => {
            set("__bookingInvalid", undefined);
            setUses("");
            setCloses("");
            put(on ? { ticketTypeIds: [] } : undefined);
          }}
        />
      </Field>
      {rules ? (
        <>
          <Alert tone="info">{t(TB.free)}</Alert>
          <Field
            label={t(TB.types)}
            help={t(TB.typesHelp)}
            error={error && !usesBad && !closesBad ? t(error.message, error.values) : undefined}
            group
          >
            <div className="flex flex-col gap-2">
              {chosen.length ? (
                <ol className="flex flex-col gap-1">
                  {chosen.map((id, i) => (
                    <li
                      key={id}
                      className="flex items-center gap-2 rounded-md border bg-surface px-2 py-1 text-sm"
                    >
                      <span className="w-5 text-end text-muted-foreground tabular-nums">
                        {i + 1}.
                      </span>
                      <span className="min-w-0 flex-1 truncate">{nameOf(id)}</span>
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        disabled={disabled || i === 0}
                        aria-label={t(TB.up, { name: nameOf(id) })}
                        onClick={() => move(i, -1)}
                      >
                        <ArrowUp aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        disabled={disabled || i === chosen.length - 1}
                        aria-label={t(TB.down, { name: nameOf(id) })}
                        onClick={() => move(i, 1)}
                      >
                        <ArrowDown aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        disabled={disabled}
                        aria-label={t(TB.remove, { name: nameOf(id) })}
                        onClick={() => patch({ ticketTypeIds: chosen.filter((x) => x !== id) })}
                      >
                        <X aria-hidden="true" />
                      </Button>
                    </li>
                  ))}
                </ol>
              ) : null}
              {sessionTypes.length === 0 && !types.isLoading ? (
                <p className="text-sm text-muted-foreground">{t(TB.noSessionTypes)}</p>
              ) : sessionTypes.some((x) => !chosen.includes(x.id)) ? (
                <Select
                  aria-label={t(TB.add)}
                  value=""
                  disabled={disabled}
                  className="w-auto min-w-56"
                  onChange={(e) =>
                    e.target.value && patch({ ticketTypeIds: [...chosen, e.target.value] })
                  }
                >
                  <option value="">{t(TB.add)}</option>
                  {sessionTypes
                    .filter((x) => !chosen.includes(x.id))
                    .map((x) => (
                      <option key={x.id} value={x.id}>
                        {pickText(x.name, ctx.locales) ?? x.id}
                      </option>
                    ))}
                </Select>
              ) : null}
            </div>
          </Field>
          <Field
            label={t(TB.maxUses)}
            help={usesBad ? undefined : t(TB.maxUsesHelp)}
            error={usesBad ? t(TB.maxUsesInvalid, { max: PASS_USES_MAX }) : undefined}
          >
            <Input
              type="number"
              inputMode="numeric"
              min={1}
              max={PASS_USES_MAX}
              step={1}
              className="w-32"
              placeholder={t(TB.anyNumber)}
              disabled={disabled}
              value={uses}
              onChange={(e) => {
                setUses(e.target.value);
                const n = intOf(e.target.value, 1, PASS_USES_MAX);
                set("__bookingInvalid", n === null ? "maxUses" : undefined);
                if (n !== null) patch({ maxUses: n });
              }}
            />
          </Field>
          <Field label={t(TB.overlap)} help={t(TB.overlapHelp)} inline>
            <FieldCheckbox
              checked={rules.allowOverlap === true}
              disabled={disabled}
              onChange={(v) => patch({ allowOverlap: v ? true : undefined })}
            />
          </Field>
          <Field
            label={t(TB.closes)}
            help={closesBad ? undefined : t(TB.closesHelp)}
            error={closesBad ? t(TB.closesInvalid, { max: BOOKING_CLOSES_MAX }) : undefined}
          >
            <span className="inline-flex items-center gap-2">
              <Input
                type="number"
                inputMode="numeric"
                min={0}
                max={BOOKING_CLOSES_MAX}
                step={1}
                className="w-32"
                placeholder="0"
                disabled={disabled}
                value={closes}
                onChange={(e) => {
                  setCloses(e.target.value);
                  const n = intOf(e.target.value, 0, BOOKING_CLOSES_MAX);
                  set("__bookingInvalid", n === null ? "closesBefore" : undefined);
                  if (n !== null) patch({ closesBefore: n });
                }}
              />
              <span className="text-sm text-muted-foreground">{t(TB.minutes)}</span>
            </span>
          </Field>
        </>
      ) : null}
    </fieldset>
  );
}

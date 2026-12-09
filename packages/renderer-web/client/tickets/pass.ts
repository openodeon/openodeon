/**
 * A pass that books sessions (A9), on its ticket page: its bookings that are not cancelled, each a
 * ticket of its session with its QR code; with the pass's manage token, a way to cancel each while
 * booking is open, and the sessions it can book, by day, each with why it cannot when it cannot.
 * Booking and cancelling answer the pass's page, which is drawn again in place.
 */
import { ticketWhen } from "../../src/ticket-dates.ts";
import { busy, call, CallError, fill, h, isBusy } from "./ui.ts";

export interface PassSession {
  id: string;
  label?: string;
  title?: string;
  startsAt?: string;
  endsAt?: string;
  placeName?: string;
  cancelled: boolean;
}

export interface PassBookings {
  uses: number;
  maxUses?: number;
  usesLeft?: number;
  allowOverlap: boolean;
  closesBefore: number;
  bookings: { id: string; sessionId?: string; state: string }[];
  sessions: PassSession[];
}

interface Bookable {
  session: PassSession;
  state:
    | "bookable"
    | "booked"
    | "cancelled"
    | "closed"
    | "notOpen"
    | "noUsesLeft"
    | "overlaps"
    | "soldOut";
  conflict?: { title?: string; startsAt?: string };
  opensAt?: string;
  closesAt?: string;
}

export interface PassContext<P> {
  /** The pass's ticket endpoint, `.../tickets/{token}`. */
  url: string;
  locale: string;
  timeZone: string;
  strings: Record<string, string>;
  manage: boolean;
  say: { say(text: string): void; alert(...content: (Node | string)[]): void; clear(): void };
  /** A booking's card, with a cancel button when it has one. */
  card(booking: P, sessions: PassSession[], cancel: HTMLButtonElement | null): HTMLElement;
  /** Draws the pass's page again from an answer. */
  redraw(page: unknown): void;
}

const format = (
  locale: string,
  timeZone: string,
  opts: Intl.DateTimeFormatOptions,
  iso: string,
) => {
  try {
    return new Intl.DateTimeFormat(locale, { ...opts, timeZone }).format(new Date(iso));
  } catch {
    return iso;
  }
};

/** What a refusal of a booking or a cancellation says. */
function refusal(s: Record<string, string>, e: unknown, when: (iso: string) => string): string {
  if (!(e instanceof CallError)) return s.failed!;
  if (e.status === 0) return s.offline!;
  const d = e.details as Record<string, unknown>;
  switch (e.code) {
    case "already_booked":
      return s.bookFailedAlready!;
    case "booking_overlap": {
      const c = (d.conflict ?? {}) as { title?: string; startsAt?: string };
      const name = [c.title, c.startsAt ? when(c.startsAt) : undefined].filter(Boolean).join(", ");
      return fill(s.sessionOverlaps!, { session: name });
    }
    case "no_uses_left":
      return s.sessionNoUses!;
    case "booking_closed":
      return s.sessionClosed!;
    case "booking_not_open":
      return fill(s.sessionNotOpen!, { date: when(String(d.opensAt ?? "")) });
    case "sold_out":
      return s.sessionSoldOut!;
    case "session_cancelled":
      return s.sessionCancelled!;
    case "booking_checked_in":
      return s.bookFailedCheckedIn!;
    case "ticket_cancelled":
    case "ticket_blocked":
    case "not_a_pass":
    case "order_not_paid":
      return s.bookFailedPass!;
    case "product_disabled":
    case "session_not_bookable":
      return s.bookFailedUnavailable!;
    case "rate_limited":
      return fill(s.bookFailedRate!, {
        minutes: Math.max(1, Math.ceil((e.retryAfter ?? 60) / 60)),
      });
    case "sales_busy":
      return s.busy ?? s.failed!;
    default:
      return s.failed!;
  }
}

/** The pass's bookings and, with its manage token, the sessions it books. */
export function passSection<P extends { id: string; sessionId?: string; state: string }>(
  ctx: PassContext<P>,
  pass: PassBookings,
): HTMLElement[] {
  const s = ctx.strings;
  const when = (iso: string) => ticketWhen(ctx.locale, ctx.timeZone, iso);
  const nameOf = (x: PassSession) =>
    [x.title ?? x.label, x.startsAt ? when(x.startsAt) : undefined].filter(Boolean).join(", ");

  async function act(button: HTMLButtonElement, run: () => Promise<unknown>, done: string) {
    if (isBusy(button)) return;
    busy(button, true, s.booking);
    ctx.say.clear();
    try {
      ctx.redraw(await run());
      ctx.say.say(done);
    } catch (e) {
      busy(button, false);
      ctx.say.alert(refusal(s, e, when));
    }
  }

  // Its bookings that stand, each by its session's start: a cancelled one is gone.
  const open = (sessionId: string | undefined) => {
    const x = pass.sessions.find((y) => y.id === sessionId);
    if (!x?.startsAt) return !!x;
    return Date.parse(x.startsAt) - pass.closesBefore * 60_000 > Date.now();
  };
  const bookings = pass.bookings.filter((b) => b.state !== "cancelled") as unknown as P[];
  const cards = bookings.map((b) => {
    const session = pass.sessions.find((x) => x.id === b.sessionId);
    const label = session ? nameOf(session) : "";
    const cancel =
      ctx.manage && b.state === "valid" && open(b.sessionId)
        ? h(
            "button",
            {
              type: "button",
              class: "tp-ghost tp-noprint",
              "aria-label": fill(s.cancelBookingOf!, { session: label }),
            },
            s.cancelBooking!,
          )
        : null;
    cancel?.addEventListener("click", () => {
      if (!window.confirm(`${fill(s.cancelBookingOf!, { session: label })}?`)) return;
      void act(
        cancel,
        () => call(`${ctx.url}/bookings/${encodeURIComponent(b.id)}`, { method: "DELETE" }),
        fill(s.bookingCancelled!, { session: label }),
      );
    });
    return ctx.card(b, pass.sessions, cancel);
  });
  const uses =
    pass.maxUses !== undefined
      ? fill(s.passUsesLeft!, { left: pass.usesLeft ?? 0, max: pass.maxUses })
      : s.passUnlimited!;
  const mine = h(
    "section",
    { class: "tp-card", "aria-labelledby": "tp-bookings-title" },
    h("h2", { id: "tp-bookings-title", tabindex: "-1" }, s.passBookings!),
    h("p", { class: "tp-muted" }, uses, pass.allowOverlap ? null : ` ${s.passNoOverlap!}`),
    cards.length
      ? h("div", { class: "tp-bookings" }, cards)
      : h("p", { class: "tp-muted" }, s.passNoBookings!),
  );
  if (!ctx.manage) return [mine];

  // The sessions it books, by day, loaded after the page.
  const list = h(
    "section",
    { class: "tp-card tp-noprint", "aria-labelledby": "tp-bookable-title", "aria-busy": "true" },
    h("h2", { id: "tp-bookable-title" }, s.passSessions!),
    h("p", { class: "tp-muted" }, s.loading ?? ""),
  );
  void (async () => {
    let answer: { sessions: Bookable[] };
    try {
      answer = await call<{ sessions: Bookable[] }>(
        `${ctx.url}/sessions?locale=${encodeURIComponent(ctx.locale)}`,
      );
    } catch (e) {
      list.removeAttribute("aria-busy");
      list.replaceChildren(list.firstChild!, h("p", { class: "tp-note" }, refusal(s, e, when)));
      return;
    }
    const days = new Map<string, Bookable[]>();
    for (const x of answer.sessions.filter((y) => y.state !== "booked")) {
      const day = x.session.startsAt
        ? ticketWhen(ctx.locale, ctx.timeZone, x.session.startsAt, false)
        : "";
      days.set(day, [...(days.get(day) ?? []), x]);
    }
    let n = 0;
    // A day each, folded but the first: a pass of a long festival lists hundreds of sessions.
    const groups = [...days].map(([day, items]) => {
      const id = `tp-day-${n++}`;
      return h(
        day ? "details" : "section",
        { class: "tp-day", open: Boolean(day) && n === 1 },
        day ? h("summary", {}, h("h3", { id }, day)) : null,
        h(
          "ul",
          { class: "tp-list" },
          items.map((x) => {
            const time = x.session.startsAt
              ? format(ctx.locale, ctx.timeZone, { timeStyle: "short" }, x.session.startsAt)
              : undefined;
            const title = x.session.title ?? x.session.label ?? "";
            const state =
              x.state === "cancelled"
                ? s.sessionCancelled!
                : x.state === "closed"
                  ? s.sessionClosed!
                  : x.state === "notOpen"
                    ? fill(s.sessionNotOpen!, { date: when(x.opensAt ?? "") })
                    : x.state === "noUsesLeft"
                      ? s.sessionNoUses!
                      : x.state === "overlaps"
                        ? fill(s.sessionOverlaps!, {
                            session: [
                              x.conflict?.title,
                              x.conflict?.startsAt ? when(x.conflict.startsAt) : undefined,
                            ]
                              .filter(Boolean)
                              .join(", "),
                          })
                        : x.state === "soldOut"
                          ? s.sessionSoldOut!
                          : x.closesAt
                            ? fill(s.closesAt!, { date: when(x.closesAt) })
                            : null;
            const button =
              x.state === "bookable"
                ? h(
                    "button",
                    {
                      type: "button",
                      class: "tp-ghost",
                      "aria-label": fill(s.bookSession!, { session: nameOf(x.session) }),
                    },
                    s.book!,
                  )
                : null;
            button?.addEventListener("click", () =>
              act(
                button,
                () =>
                  call(`${ctx.url}/bookings?locale=${encodeURIComponent(ctx.locale)}`, {
                    method: "POST",
                    body: { sessionId: x.session.id },
                  }),
                fill(s.booked!, { session: nameOf(x.session) }),
              ),
            );
            return h(
              "li",
              { class: "tp-type", "data-state": x.state },
              h(
                "div",
                {},
                h("span", { class: "tp-type-name" }, title),
                h(
                  "p",
                  { class: "tp-type-meta" },
                  [time, x.session.placeName].filter(Boolean).join(" · "),
                ),
              ),
              button,
              state ? h("p", { class: "tp-type-state", "data-state": x.state }, state) : null,
            );
          }),
        ),
      );
    });
    list.removeAttribute("aria-busy");
    list.replaceChildren(
      list.firstChild!,
      ...(groups.length ? groups : [h("p", { class: "tp-muted" }, s.passNoSessions!)]),
    );
  })();
  return [mine, list];
}

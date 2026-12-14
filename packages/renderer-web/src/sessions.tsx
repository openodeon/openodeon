/**
 * What every view of a session shares: where it leads, what it names, its ticket link, its price
 * and its status.
 *
 * - A session has no page. It leads to its first activity's page, else its first headliner's,
 *   else nowhere (`sessionPath`): a session named by its label alone is not a link.
 * - A session that names no activity and no participant is a marker in the day ("Doors open"),
 *   not something on (`sessionIsLabelOnly`): every view draws it lighter than the others, with a
 *   regular title and no fill, whether or not the others are links.
 * - Its title is derived by the server (`presentSession`): its first activity's title, else its
 *   headliners' names, else its label. A row says beside it its label when the label is not the
 *   title, what the title leaves out (`sessionWith`), and how many times its first activity is on
 *   in the edition (`activitySessionCount`) when that is more than once.
 * - Its minimum age is its own, else the highest of its activities' (`sessionMinimumAge`).
 * - Its ticket link is its first link of kind `tickets`. A session that sells natively (its item's
 *   `sellsNatively`) leads to the checkout instead until its sale ends, which puts it in the
 *   basket, and its link is never used. A cancelled session has no ticket button, and a sold-out one says so in its place.
 * - Its price is `priceMin` alone or the range up to `priceMax`, in its currency, formatted for the
 *   page's locale; `priceMin` 0 with no `priceMax` is "Free".
 * - Its status is one label: cancelled, else postponed, else sold out, else few tickets left.
 */
import {
  sessionHeadliners,
  type ActivityItem,
  type Link,
  type ParticipantItem,
  type SessionBilling,
  type SessionItem,
} from "@openodeon/schema";
import { sessionPath } from "./links.ts";
import { sellsAtCheckout, sessionCheckoutHref } from "./ticketing.ts";
import { messages } from "./messages.ts";
import type { RenderContext, SiteData } from "./types.ts";
import { href } from "./url.ts";

type LinkContext = Pick<RenderContext, "site" | "pages" | "data" | "locale" | "event" | "preview">;

/** The address a session leads to, or null (see above). */
export function sessionHref(ctx: LinkContext, item: SessionItem): string | null {
  const path = sessionPath(ctx, item);
  return path === null ? null : href(ctx, path);
}

/** Whether a session names nothing but its label: no activity and no participant (see above). */
export function sessionIsLabelOnly(
  item: Pick<SessionItem, "activityIds" | "participants">,
): boolean {
  return !item.activityIds?.length && !item.participants?.length;
}

/** The activities a session names that its edition serves, in the session's order. */
export function sessionActivities(
  ctx: Pick<RenderContext, "data">,
  item: Pick<SessionItem, "activityIds">,
): ActivityItem[] {
  return (item.activityIds ?? []).flatMap((id) => ctx.data.get("activities", id) ?? []);
}

/** The participants a session names that its edition serves, in order, with their billing. */
export function sessionParticipants(
  ctx: Pick<RenderContext, "data">,
  item: Pick<SessionItem, "participants">,
): { participant: ParticipantItem; billing: SessionBilling }[] {
  return (item.participants ?? []).flatMap((p) => {
    const participant = ctx.data.get("participants", p.participantId);
    return participant ? [{ participant, billing: p.billing }] : [];
  });
}

/**
 * The ids of every participant a session has on, in order without repeats: those it names, then
 * those of its activities. What a participant's days and page read.
 */
export function sessionParticipantIds(
  ctx: Pick<RenderContext, "data">,
  item: Pick<SessionItem, "participants" | "activityIds">,
): string[] {
  return [
    ...new Set([
      ...(item.participants ?? []).map((p) => p.participantId),
      ...sessionActivities(ctx, item).flatMap((a) =>
        (a.participants ?? []).map((p) => p.participantId),
      ),
    ]),
  ];
}

/**
 * The names a session's title leaves out, in order: what a row says after "with". Named by its
 * first activity, that is its other activities and its participants; by its headliners, its
 * support acts. Never its label, which a row shows on its own. A name that is the title itself (an
 * activity named after its artist) is left out, and a name is said once.
 */
export function sessionWith(ctx: Pick<RenderContext, "data">, item: SessionItem): string[] {
  // A name the title already says, or one said before, says nothing more.
  return [...new Set(withNames(ctx, item))].filter((n) => n !== item.title);
}

function withNames(ctx: Pick<RenderContext, "data">, item: SessionItem): string[] {
  const activities = sessionActivities(ctx, item);
  const people = sessionParticipants(ctx, item);
  const names = (list: { participant: ParticipantItem }[]) => list.map((p) => p.participant.name);
  if (activities.length) return [...activities.slice(1).map((a) => a.title), ...names(people)];
  const headliners = new Set(sessionHeadliners(people));
  return names(people.filter((p) => !headliners.has(p)));
}

/** The sessions of the edition that name each activity, by start. */
export function sessionsByActivity(ctx: Pick<RenderContext, "data">): Map<string, SessionItem[]> {
  const out = new Map<string, SessionItem[]>();
  for (const s of ctx.data.query({ source: "sessions", sort: "start" }) as SessionItem[]) {
    for (const id of new Set(s.activityIds ?? [])) {
      const list = out.get(id);
      if (list) list.push(s);
      else out.set(id, [s]);
    }
  }
  return out;
}

const counts = new WeakMap<SiteData, Map<string, number>>();

/** How many sessions of the edition `ctx` is in name an activity, cancelled ones included. */
export function activitySessionCount(ctx: Pick<RenderContext, "data">, activityId: string): number {
  let byActivity = counts.get(ctx.data);
  if (!byActivity) {
    byActivity = new Map();
    for (const s of ctx.data.query({ source: "sessions" }) as SessionItem[]) {
      for (const id of new Set(s.activityIds ?? [])) {
        byActivity.set(id, (byActivity.get(id) ?? 0) + 1);
      }
    }
    counts.set(ctx.data, byActivity);
  }
  return byActivity.get(activityId) ?? 0;
}

/**
 * How many times a session's first activity is on in the edition, when more than once: what a
 * row says beside its title. Undefined otherwise.
 */
export function sessionTimes(
  ctx: Pick<RenderContext, "data">,
  item: SessionItem,
): number | undefined {
  const first = sessionActivities(ctx, item)[0];
  const count = first ? activitySessionCount(ctx, first.id) : 0;
  return count > 1 ? count : undefined;
}

/** The minimum age a session shows: its own, else the highest of its activities'. */
export function sessionMinimumAge(
  ctx: Pick<RenderContext, "data">,
  item: SessionItem,
): number | undefined {
  if (item.minimumAge !== undefined) return item.minimumAge;
  const ages = sessionActivities(ctx, item).flatMap((a) => a.minimumAge ?? []);
  return ages.length ? Math.max(...ages) : undefined;
}

/** Names joined as the page's locale lists things: "A, B and C". */
export function listText(ctx: Pick<RenderContext, "locale">, names: readonly string[]): string {
  try {
    return new Intl.ListFormat(ctx.locale, { type: "conjunction" }).format(names);
  } catch {
    return new Intl.ListFormat("en", { type: "conjunction" }).format(names);
  }
}

/**
 * What a schedule row says under its title, each part its own string: its label when the title is
 * not the label itself, its place (when the row shows it), the names its title leaves out
 * ("with …") and how many times its first activity is on.
 */
export function sessionLine(
  ctx: RenderContext,
  item: SessionItem,
  place: string | undefined,
): string[] {
  const names = sessionWith(ctx, item);
  const times = sessionTimes(ctx, item);
  return [
    ...(item.label && item.label !== item.title ? [item.label] : []),
    ...(place ? [place] : []),
    ...(names.length ? [ctx.t(messages.sessionWithNames, { names: listText(ctx, names) })] : []),
    ...(times ? [ctx.t(messages.sessionTimes, { count: times })] : []),
  ];
}

/** The session's first `tickets` link. */
export function ticketLink(item: Pick<SessionItem, "links">): Link | undefined {
  return item.links?.find((l) => l.kind === "tickets");
}

/** "Free", "€25", "€25 – €35"; empty without a price. */
export function priceText(
  ctx: Pick<RenderContext, "locale" | "t">,
  item: Pick<SessionItem, "priceMin" | "priceMax" | "currency">,
): string {
  const { priceMin: min, priceMax: max, currency } = item;
  if (min === undefined) return "";
  if (min === 0 && max === undefined) return ctx.t(messages.sessionFree);
  const whole = Number.isInteger(min) && (max === undefined || Number.isInteger(max));
  try {
    const format = new Intl.NumberFormat(ctx.locale, {
      ...(currency ? { style: "currency", currency } : {}),
      ...(whole ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : {}),
    });
    return max === undefined || max === min ? format.format(min) : format.formatRange(min, max);
  } catch {
    // A locale or a currency `Intl` refuses: the numbers and the code as stored.
    const n = max === undefined || max === min ? `${min}` : `${min}–${max}`;
    return currency ? `${n} ${currency}` : n;
  }
}

export type SessionStatus = "cancelled" | "postponed" | "soldOut" | "fewLeft";

/** The one status label a session shows, or undefined. */
export function sessionStatus(item: SessionItem): SessionStatus | undefined {
  if (item.cancelledAt) return "cancelled";
  if (item.postponedAt) return "postponed";
  if (item.availability === "soldOut") return "soldOut";
  if (item.availability === "fewLeft") return "fewLeft";
  return undefined;
}

const STATUS_LABELS = {
  cancelled: messages.sessionCancelled,
  postponed: messages.sessionPostponed,
  soldOut: messages.sessionSoldOut,
  fewLeft: messages.sessionFewLeft,
} as const;

/**
 * A session's status as a label, `data-status` naming it for the stylesheet. `ticketShown`: a
 * `TicketButton` beside it already says "Sold out".
 */
export function StatusBadge({
  ctx,
  item,
  class: cls,
  ticketShown,
}: {
  ctx: RenderContext;
  item: SessionItem;
  class: string;
  ticketShown?: boolean;
}) {
  const status = sessionStatus(item);
  return status && !(ticketShown && status === "soldOut") ? (
    <span class={cls} data-status={status}>
      {ctx.t(STATUS_LABELS[status])}
    </span>
  ) : null;
}

/**
 * The ticket button of a session: the checkout when it sells natively, else its `tickets` link;
 * "Sold out" in its place when sold out, and nothing when cancelled or without a link.
 */
export function TicketButton({
  ctx,
  item,
  class: cls,
}: {
  ctx: RenderContext;
  item: SessionItem;
  class: string;
}) {
  if (item.cancelledAt) return null;
  if (item.availability === "soldOut") {
    return (
      <span class={`${cls} is-sold-out`} aria-disabled="true">
        {ctx.t(messages.sessionSoldOut)}
      </span>
    );
  }
  if (item.sellsNatively) {
    // Its `tickets` link is not used: once its sale ends, it has no ticket button.
    return sellsAtCheckout(ctx, item) ? (
      <a class={cls} href={sessionCheckoutHref(ctx, item.id)} data-odeon-checkout-session={item.id}>
        {ctx.t(messages.sessionTickets)}
      </a>
    ) : null;
  }
  const link = ticketLink(item);
  return link ? (
    <a class={cls} href={link.url} rel="noopener">
      {link.label || ctx.t(messages.sessionTickets)}
    </a>
  ) : null;
}

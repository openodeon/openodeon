/**
 * `lineup@1`: the participants of the block's data query, in the order the query gives them
 * (`sort: "rank"` puts the headliners first).
 *
 * - `grid`: cards with the picture on top. A headliner (rank 1) takes a double card.
 * - `list`: names as a poster wall, sized by rank.
 * - `directory`: compact rows with a thumbnail, in columns, for a whole lineup.
 *
 * `groupByTagKind` puts them under a heading per tag of that kind, in the tags' order. A
 * participant goes under the first of its tags, and those with none under "Other". `showDays`
 * adds the festival days each one is on, read from the sessions that name them or one of their
 * activities (a set before `dayStartsAt` belongs to the day before, as `sessionDay` says). A name
 * links to the participant's page when the site has detail pages for participants.
 *
 * Finding someone in a long lineup: `filterByTagKind` and `filterByDay` add visitor filters
 * (`filters.tsx`), in that order, the tag filter named by `filterLabel` (else the kind read as
 * words): options that are links to this page with `?tag=` or `?day=`, and `search` a box the
 * client runtime shows. Past `DAY_CHIPS_MAX` days the day options are months (`?day=2027-07`).
 * Every participant is rendered, the ones the picks leave out `hidden`, so the runtime filters in
 * place and a page without it still filters through the links. A name that leads to a participant's
 * page opens it in the block's quick view when the runtime is there.
 *
 * Promos of the `lineup` slot go through the list, where the core places them: before a row of
 * the cards or the directory, before a group when the lineup is grouped. The wall of names is one
 * composition, so it takes one promo, above it (or above each group's wall, by group). While a
 * pick leaves a participant out, only the promo above the list stays.
 *
 * A query that resolves to nothing renders nothing, the heading included.
 */
import {
  DAY_CHIPS_MAX,
  lineupBlock,
  monthOf,
  msg,
  tagKindLabel,
  type ParticipantItem,
  type SessionItem,
} from "@openodeon/schema";
import { groupPromo, listParts } from "../promo-view.tsx";
import { sessionParticipantIds } from "../sessions.tsx";
import { sessionDay } from "../time.ts";
import type { RenderContext } from "../types.ts";
import { defineBlockRenderer } from "./contract.ts";
import { messages as shared } from "../messages.ts";
import {
  BlockHeading,
  cx,
  detailHref,
  FilterEmpty,
  Filters,
  listFilters,
  mediaImage,
  MediaImage,
  queryItems,
  QuickView,
  tagGroups,
  tagOptions,
  type TagGroup,
} from "./helpers.tsx";
import { dayFilterOptions, tagIds } from "../page-query.ts";
import { lineupCss } from "./lineup.css.ts";

const messages = {
  other: msg("site.block.lineup.other", "Other"),
  search: msg("site.block.lineup.search", "Search the lineup"),
};

/**
 * The festival days (`YYYY-MM-DD`) each participant is on, in order: of the sessions that name
 * them and of those that name an activity they take part in.
 */
function playingDays(ctx: RenderContext): Map<string, string[]> {
  const days = new Map<string, string[]>();
  for (const session of ctx.data.query({ source: "sessions", sort: "start" }) as SessionItem[]) {
    const day = sessionDay(ctx.format, session);
    if (!day) continue;
    for (const id of sessionParticipantIds(ctx, session)) {
      const list = days.get(id) ?? [];
      if (!list.includes(day)) list.push(day);
      days.set(id, list.sort());
    }
  }
  return days;
}

/** A calendar date as a short weekday in the page's locale: "Fri". */
function weekdays(ctx: RenderContext): (day: string) => string {
  let format: Intl.DateTimeFormat | undefined;
  try {
    format = new Intl.DateTimeFormat(ctx.locale, { weekday: "short", timeZone: "UTC" });
  } catch {
    // A locale `Intl` does not know: the date as it is.
  }
  return (day) => format?.format(new Date(`${day}T00:00:00Z`)) ?? day;
}

interface EntryProps {
  ctx: RenderContext;
  item: ParticipantItem;
  /** The days to show, already as `<time>` elements. Absent without `showDays`. */
  days: (item: ParticipantItem) => unknown;
  /** What the visitor filters read, and `hidden` when the request's pick leaves the item out. */
  attrs: Record<string, string | boolean | undefined>;
}

const initial = (name: string) => Array.from(name.trim())[0] ?? "";

function Name({ ctx, item, card }: { ctx: RenderContext; item: ParticipantItem; card?: boolean }) {
  const to = detailHref(ctx, "participants", item);
  return to ? (
    <a href={to} data-card-link={card ? "" : undefined} data-odeon-quick="">
      {item.name}
    </a>
  ) : (
    <>{item.name}</>
  );
}

/** A participant as a card or a directory row: the picture, or the first letter of the name. */
function Card({ ctx, item, days, attrs, thumb }: EntryProps & { thumb: boolean }) {
  const headliner = !thumb && item.rank === 1;
  return (
    <li
      class={cx(thumb ? "lineup-row" : "lineup-card", headliner && "lineup-headliner")}
      data-card=""
      {...attrs}
    >
      {mediaImage(ctx, item.imageId) ? (
        <MediaImage
          ctx={ctx}
          id={item.imageId}
          class="lineup-image"
          // The name is beside it.
          decorative
          {...(thumb
            ? { ratio: 1, width: 96, sizes: "3rem" }
            : {
                ratio: 3 / 4,
                width: headliner ? 480 : 240,
                sizes: headliner
                  ? "(min-width: 720px) 30vw, 100vw"
                  : "(min-width: 720px) 20vw, 50vw",
              })}
        />
      ) : (
        <span class="lineup-ph" aria-hidden="true">
          {initial(item.name)}
        </span>
      )}
      <span class="lineup-text">
        <span class="lineup-name">
          <Name ctx={ctx} item={item} card />
        </span>
        {days(item)}
      </span>
    </li>
  );
}

/**
 * The participants under their groups, and whether promos go before groups: always for the wall
 * of names, which a promo never cuts, and for a lineup with group headings.
 */
function lineupGroups(
  ctx: RenderContext,
  items: ParticipantItem[],
  kind: string | undefined,
  variant: string,
): { groups: TagGroup<ParticipantItem>[]; byGroup: boolean } {
  const groups = tagGroups(ctx, items, kind, ctx.t(messages.other));
  return { groups, byGroup: variant === "list" || groups.some((g) => g.label) };
}

export default defineBlockRenderer({
  definition: lineupBlock,
  css: lineupCss,
  reads: ["tags", "sessions", "activities"],
  query: ({ scope, props }) => ({
    picks: {
      ...(props.filterByTagKind ? { tag: tagIds(scope, props.filterByTagKind) } : {}),
      ...(props.filterByDay ? { day: dayFilterOptions(scope) } : {}),
    },
  }),
  promo: ({ ctx, props, variant }) => {
    const items = queryItems(ctx, "participants", props.query, { sort: "rank" });
    const { groups, byGroup } = lineupGroups(ctx, items, props.groupByTagKind, variant);
    return byGroup
      ? { slot: "lineup", groups: groups.map((g) => g.items.length) }
      : { slot: "lineup", rows: items.length };
  },
  render: ({ ctx, block, props, variant }) => {
    const items = queryItems(ctx, "participants", props.query, { sort: "rank" });
    if (items.length === 0) return null;
    const playing = props.showDays || props.filterByDay ? playingDays(ctx) : undefined;
    const weekday = weekdays(ctx);
    const days = (item: ParticipantItem) => {
      const list = props.showDays ? playing?.get(item.id) : undefined;
      return list?.length ? (
        <span class="lineup-days">
          {list.map((day, i) => (
            <>
              {i > 0 ? " · " : null}
              <time datetime={day}>{weekday(day)}</time>
            </>
          ))}
        </span>
      ) : null;
    };

    // The visitor filters: what the block offers, what the request picked, what each item holds.
    const tags = tagOptions(ctx, items, props.filterByTagKind);
    const allDays = props.filterByDay
      ? [...new Set(items.flatMap((item) => playing?.get(item.id) ?? []))].sort()
      : [];
    // Past `DAY_CHIPS_MAX` days, a chip per month: `?day=` then holds a month.
    const byMonth = allDays.length > DAY_CHIPS_MAX;
    const dayOptions = byMonth
      ? [...new Set(allDays.map(monthOf))].map((month) => ({
          value: month,
          label: ctx.format.monthLabel(month),
        }))
      : allDays.map((day) => ({ value: day, label: ctx.format.dateLabel(day) }));
    const playsOn = (item: ParticipantItem) => {
      const list = playing?.get(item.id);
      return byMonth && list ? [...new Set(list.map(monthOf))] : list;
    };
    const tagIds = new Set(tags.map((t) => t.value));
    const list = listFilters(ctx, items, [
      {
        param: "tag",
        name: props.filterLabel || tagKindLabel(props.filterByTagKind ?? ""),
        options: tags,
        values: (item) => item.tagIds?.filter((id) => tagIds.has(id)),
      },
      { param: "day", name: ctx.t(shared.filterDay), options: dayOptions, values: playsOn },
    ]);
    const filtered = list.filters.length > 0 || props.search === true;
    const attrs = (item: ParticipantItem) => (filtered ? list.attrs(item, item.name) : {});
    const shown = (item: ParticipantItem) => !filtered || list.keeps(item);

    // Without any rank the wall has one size, the middle one.
    const ranked = items.some((item) => item.rank !== undefined);
    const size = (item: ParticipantItem) => (ranked ? Math.min(item.rank ?? 3, 3) : 2);
    const quick = items.some((item) => detailHref(ctx, "participants", item));
    const { groups, byGroup } = lineupGroups(ctx, items, props.groupByTagKind, variant);
    const shownCount = filtered ? list.kept : items.length;
    // A few of the lineup on another page's way to all of it: cards of one size.
    const preview = !filtered && props.query?.limit !== undefined;
    const searchId = `lineup-search-${block.id}`;
    return (
      <section
        class={cx("band lineup", `lineup-${variant}`, preview && "lineup-preview")}
        data-odeon-filtered={filtered ? "" : undefined}
      >
        <div class="wrap">
          <BlockHeading text={props.heading} />
          {filtered ? (
            <Filters
              ctx={ctx}
              list={list}
              search={props.search ? { id: searchId, label: ctx.t(messages.search) } : undefined}
            />
          ) : null}
          {groups.map((group, index) => (
            <>
              {byGroup
                ? groupPromo(ctx, block.id, "lineup", index, shownCount, items.length)
                : null}
              <div
                class="lineup-set"
                data-odeon-filter-group={filtered ? "" : undefined}
                hidden={filtered && !group.items.some(shown) ? true : undefined}
              >
                {group.label ? <h3 class="lineup-group">{group.label}</h3> : null}
                {variant === "list" ? (
                  <ul class="lineup-names">
                    {group.items.map((item) => (
                      <li class={`lineup-rank-${size(item)}`} {...attrs(item)}>
                        <Name ctx={ctx} item={item} />
                        {props.showDays && playing?.has(item.id) ? " " : null}
                        {days(item)}
                      </li>
                    ))}
                  </ul>
                ) : (
                  (byGroup
                    ? [{ promo: null, rows: group.items }]
                    : listParts(ctx, block.id, "lineup", group.items, shownCount)
                  ).map((part) => (
                    <>
                      {part.promo}
                      <ul class={variant === "directory" ? "lineup-index" : "lineup-cards"}>
                        {part.rows.map((item) => (
                          <Card
                            ctx={ctx}
                            item={item}
                            days={days}
                            attrs={attrs(item)}
                            thumb={variant === "directory"}
                          />
                        ))}
                      </ul>
                    </>
                  ))
                )}
              </div>
            </>
          ))}
          {filtered ? <FilterEmpty ctx={ctx} list={list} /> : null}
          {quick ? <QuickView ctx={ctx} /> : null}
        </div>
      </section>
    );
  },
});

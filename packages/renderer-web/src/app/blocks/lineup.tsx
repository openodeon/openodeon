/**
 * `lineup@1` in the app (`LineupBlockView`, `LineupBlock.swift`): the participants of the block's
 * query, in its order.
 *
 * - `grid`: pictures with names, two to a row (`ParticipantCard`); a headliner (rank 1) spans the
 *   row, unless everyone is one.
 * - `list`: names as a poster wall, sized by rank (`PosterLayout`, `PosterName`).
 * - `directory`: compact rows with a thumbnail in one card (`ParticipantRow`).
 *
 * `groupByTagKind` puts them under a heading per tag of that kind, the rest under "Other".
 * `showDays` adds when each one plays under the name of a card or a row: the next performance's
 * day, start and stage, else the festival days of their sessions. `search` adds a search field,
 * `filterByTagKind` (named `filterLabel`) and `filterByDay` the filters (months past
 * `DAY_CHIPS_MAX` days), drawn as the app opens them, nothing picked (`VisitorFilters`). A
 * participant opens a detail screen in the app: here it is drawn and leads nowhere.
 *
 * Promos of the `lineup` slot go through the list as on the website: before a row of the grid
 * (headliners first, as drawn) or of the directory, before a group when grouped, and one above
 * the poster wall.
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
import { sessionParticipantIds } from "../../sessions.tsx";
import { sessionDay } from "../../time.ts";
import type { FeedItems } from "../../types.ts";
import type { AppContext } from "../contract.ts";
import { defineAppBlock } from "../contract.ts";
import { alpha, SUBTLE_FILL } from "../css.ts";
import { appMessages } from "../messages.ts";
import { appGroupPromo, appListParts } from "../promo.tsx";
import {
  Card,
  cx,
  FavoriteHeart,
  GroupHeading,
  Heading,
  Icon,
  initials,
  MediaFill,
  queryItems,
  shortDays,
  sp,
  tagOptions,
  text,
  VisitorFilters,
  type FilterOption,
  type VisitorFilter,
} from "../ui.tsx";

const messages = {
  other: msg("app.lineup.other", "Other"),
  search: msg("app.lineup.search", "Search by name"),
};

/** A participant's timed session (`Performance`). */
interface Performance {
  start: number;
  end: number;
  startsAt: string;
  day: string;
  placeId?: string | undefined;
}

/** When everyone plays, from the edition's sessions by start (`playingDays`, `performances`). */
function playing(ctx: AppContext) {
  const days = new Map<string, string[]>();
  const performances = new Map<string, Performance[]>();
  for (const s of ctx.data.query({ source: "sessions", sort: "start" }) as SessionItem[]) {
    const ids = sessionParticipantIds(ctx, s);
    const day = sessionDay(ctx.format, s);
    if (day) {
      for (const id of ids) {
        const list = days.get(id) ?? [];
        if (!list.includes(day)) days.set(id, [...list, day].sort());
      }
    }
    const start = s.startsAt ? Date.parse(s.startsAt) : Number.NaN;
    // A cancelled session is no performance: it is never someone's next one.
    if (Number.isNaN(start) || s.cancelledAt) continue;
    const end = s.endsAt ? Date.parse(s.endsAt) : Number.NaN;
    const p: Performance = {
      start,
      end: Number.isNaN(end) ? start : end,
      startsAt: s.startsAt!,
      day: ctx.format.festivalDay(start),
      placeId: s.placeId ?? undefined,
    };
    for (const id of ids) performances.set(id, [...(performances.get(id) ?? []), p]);
  }
  for (const list of performances.values()) list.sort((a, b) => a.start - b.start);
  return { days, performances };
}

interface Group {
  key: string;
  label: string;
  items: ParticipantItem[];
}

/** The participants under the first of their tags of `kind`, in the tags' order (`groups`). */
function groupsOf(ctx: AppContext, items: ParticipantItem[], kind: string | undefined): Group[] {
  if (!kind) return [{ key: "", label: "", items }];
  const tags = ctx.data.query({
    source: "tags",
    filter: { kind },
    sort: "position",
  }) as FeedItems["tags"][];
  const ids = new Set(tags.map((t) => t.id));
  const byTag = new Map<string, ParticipantItem[]>();
  for (const p of items) {
    const first = p.tagIds?.find((id) => ids.has(id)) ?? "";
    byTag.set(first, [...(byTag.get(first) ?? []), p]);
  }
  if (byTag.size === 1 && byTag.has("")) return [{ key: "", label: "", items }];
  const out: Group[] = tags.flatMap((tag) => {
    const held = byTag.get(tag.id);
    return held ? [{ key: tag.id, label: tag.name, items: held }] : [];
  });
  const rest = byTag.get("");
  if (rest) out.push({ key: "", label: ctx.t(messages.other), items: rest });
  return out;
}

interface EntryProps {
  ctx: AppContext;
  item: ParticipantItem;
  subtitle: string;
}

function ParticipantCard({ ctx, item, subtitle, large }: EntryProps & { large?: boolean }) {
  return (
    <li class={cx("oa-lineup-card", large && "oa-lineup-card-large")}>
      <span class="oa-lineup-picture">
        <MediaFill
          ctx={ctx}
          id={item.imageId}
          seed={item.id}
          class="oa-lineup-image"
          widths={[240, 480, 720, 960]}
          sizes={large ? "100vw" : "50vw"}
        >
          <span class="oa-lineup-initials">{initials(item.name)}</span>
        </MediaFill>
        <span class="oa-lineup-heart">
          <FavoriteHeart ctx={ctx} item={`participant:${item.id}`} onImage />
        </span>
      </span>
      <span class="oa-lineup-texts">
        <span class="oa-lineup-name">{item.name}</span>
        {subtitle ? <span class="oa-lineup-sub">{subtitle}</span> : null}
      </span>
    </li>
  );
}

function ParticipantRow({ ctx, item, subtitle }: EntryProps) {
  return (
    <li class="oa-lineup-row">
      <MediaFill
        ctx={ctx}
        id={item.imageId}
        seed={item.id}
        class="oa-lineup-thumb"
        widths={[96, 192]}
        sizes="48px"
      >
        <span class="oa-lineup-thumb-initials">{initials(item.name)}</span>
      </MediaFill>
      <span class="oa-lineup-texts">
        <span class="oa-lineup-row-name">{item.name}</span>
        {subtitle ? <span class="oa-lineup-sub">{subtitle}</span> : null}
      </span>
      <FavoriteHeart ctx={ctx} item={`participant:${item.id}`} />
    </li>
  );
}

const css = `
.oa-lineup{display:flex;flex-direction:column;gap:${sp(12)}}
.oa-lineup-search{display:flex;align-items:center;gap:10px;min-block-size:44px;margin-inline:var(--inset);padding-inline:12px;border-radius:var(--radius-small);background:${SUBTLE_FILL}}
.oa-lineup-search>svg{font-size:19px;color:var(--muted)}
.oa-lineup-search>input{flex:1;min-inline-size:0;margin:0;padding:0;border:0;outline:0;border-radius:0;background:none;-webkit-appearance:none;appearance:none;font-family:inherit;${text("body")};color:var(--text)}
.oa-lineup-search>input::placeholder{color:${alpha("var(--text)", 26)};opacity:1}
.oa-lineup-search>input::-webkit-search-decoration,.oa-lineup-search>input::-webkit-search-cancel-button{-webkit-appearance:none;display:none}
.oa-lineup-groups{display:flex;flex-direction:column;gap:${sp(18)}}
.oa-lineup-group{display:flex;flex-direction:column;gap:8px}
.oa-lineup-group>.oa-group-heading{padding-inline:calc(var(--inset) + 4px);line-height:18px}
.oa-lineup-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px 12px;align-items:start;padding-inline:var(--inset)}
.oa-lineup-card{display:flex;flex-direction:column;gap:8px;min-inline-size:0}
.oa-lineup-card-large{grid-column:1/-1}
.oa-lineup-picture{position:relative;display:block}
.oa-lineup-image{aspect-ratio:1;border-radius:var(--radius)}
.oa-lineup-card-large .oa-lineup-image{aspect-ratio:16/10}
.oa-lineup-initials,.oa-lineup-thumb-initials{position:absolute;inset:0;display:grid;place-items:center;color:#fff}
.oa-lineup-initials{font-family:ui-rounded,'SF Pro Rounded',system-ui,sans-serif;font-size:32px;font-weight:700;color:rgb(255 255 255/.95)}
.oa-lineup-card-large .oa-lineup-initials{font-size:48px}
.oa-lineup-heart{position:absolute;inset-block-start:2px;inset-inline-end:2px}
.oa-lineup-texts{display:flex;flex-direction:column;gap:2px;min-inline-size:0}
.oa-lineup-card>.oa-lineup-texts{padding-inline:2px}
.oa-lineup-name{${text("headline")};color:var(--text);display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
.oa-lineup-card-large .oa-lineup-name{${text("title3", "bold")}}
.oa-lineup-sub{${text("subheadline")};color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.oa-lineup-rows{margin-inline:var(--inset)}
.oa-lineup-row{position:relative;display:flex;align-items:center;gap:14px;padding-block:8px;padding-inline:14px 4px}
.oa-lineup-row:not([hidden])~.oa-lineup-row:not([hidden]){border-block-start:1px solid transparent}
.oa-lineup-row:not([hidden])~.oa-lineup-row:not([hidden])::before{content:"";position:absolute;inset-block-start:-1px;inset-inline:76px 0;block-size:1px;background:${alpha("var(--border)", 80)}}
.oa-lineup-thumb{inline-size:48px;block-size:48px;flex:none;border-radius:50%}
.oa-lineup-thumb-initials{${text("headline", "bold")}}
.oa-lineup-row>.oa-lineup-texts{flex:1;margin-inline-end:-6px}
.oa-lineup-row-name{${text("body", "semibold")};color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.oa-lineup-poster{display:flex;flex-wrap:wrap;align-items:flex-start;gap:6px;padding-inline:var(--inset)}
.oa-lineup-poster>li{padding-block:2px;max-inline-size:100%;${text("headline", "semibold")};color:var(--text)}
.oa-lineup-poster>.oa-lineup-rank-2{${text("title3", "bold")}}
.oa-lineup-poster>.oa-lineup-rank-1{${text("title", "heavy")};color:var(--primary-text)}
`;

/** Whether promos go before groups: always for the poster wall, and for a grouped lineup. */
const byGroup = (groups: Group[], variant: string) =>
  variant === "list" || groups.some((g) => g.label);

/** A group's participants as the grid draws them: headliners first, unless everyone is one. */
function gridOrder(list: ParticipantItem[]): { ordered: ParticipantItem[]; stand: boolean } {
  const top = list.filter((p) => p.rank === 1);
  const stand = top.length < list.length;
  return { ordered: stand ? [...top, ...list.filter((p) => p.rank !== 1)] : list, stand };
}

export default defineAppBlock({
  definition: lineupBlock,
  css,
  reads: ["tags", "sessions", "places", "activities"],
  promo: ({ ctx, props, variant }) => {
    const items = queryItems(ctx, "participants", props.query, { sort: "rank" });
    const groups = groupsOf(ctx, items, props.groupByTagKind);
    return byGroup(groups, variant)
      ? { slot: "lineup", groups: groups.map((g) => g.items.length) }
      : { slot: "lineup", rows: items.length };
  },
  render: ({ ctx, block, props, variant }) => {
    const items = queryItems(ctx, "participants", props.query, { sort: "rank" });
    if (items.length === 0) return null;
    const when = props.showDays || props.filterByDay ? playing(ctx) : undefined;
    const shortDay = shortDays(ctx);

    const subtitle = (p: ParticipantItem): string => {
      if (!props.showDays || !when) return "";
      const all = when.performances.get(p.id);
      const next = all?.find((x) => x.end > ctx.now.getTime()) ?? all?.at(-1);
      if (next) {
        const place = next.placeId ? ctx.data.get("places", next.placeId)?.name : undefined;
        return [shortDay(next.day), ctx.format.time(next.startsAt), place]
          .filter(Boolean)
          .join(" · ");
      }
      return (when.days.get(p.id) ?? []).map(shortDay).join(" · ");
    };

    // The filters the block offers, in their order, as the app opens them: nothing picked.
    const allDays = props.filterByDay
      ? [...new Set(items.flatMap((p) => when?.days.get(p.id) ?? []))].sort()
      : [];
    // Past `DAY_CHIPS_MAX` days, an option per month (`LineupModel.dayOptions`).
    const dayOptions: FilterOption[] =
      allDays.length > DAY_CHIPS_MAX
        ? [...new Set(allDays.map(monthOf))].map((m) => ({
            value: m,
            label: ctx.format.monthLabel(m),
          }))
        : allDays.map((day) => ({ value: day, label: shortDay(day) }));
    const filters: VisitorFilter[] = [
      {
        name: props.filterLabel || tagKindLabel(props.filterByTagKind ?? ""),
        options: tagOptions(ctx, items, props.filterByTagKind),
      },
      { name: ctx.t(appMessages.filterDay), options: dayOptions },
    ];
    const entry = (p: ParticipantItem) => ({ ctx, item: p, subtitle: subtitle(p) });

    const groups = groupsOf(ctx, items, props.groupByTagKind);
    const grouped = byGroup(groups, variant);
    /** The list cut where promos go, when they go through it rather than before groups. */
    const parts = (rows: ParticipantItem[]) =>
      grouped ? [{ promo: null, rows }] : appListParts(ctx, block.id, "lineup", rows);
    const grid = (list: ParticipantItem[]) => {
      // Headliners take the whole width, ahead of the rest. When everyone is one, nobody does.
      const { ordered, stand } = gridOrder(list);
      return parts(ordered).map((part) => (
        <>
          {part.promo}
          <ul class="oa-lineup-grid">
            {part.rows.map((p) => (
              <ParticipantCard {...entry(p)} large={stand && p.rank === 1} />
            ))}
          </ul>
        </>
      ));
    };
    const directory = (list: ParticipantItem[]) =>
      parts(list).map((part) => (
        <>
          {part.promo}
          <Card class="oa-lineup-rows">
            <ul>
              {part.rows.map((p) => (
                <ParticipantRow {...entry(p)} />
              ))}
            </ul>
          </Card>
        </>
      ));
    const poster = (list: ParticipantItem[]) => (
      <ul class="oa-lineup-poster">
        {list.map((p) => {
          const rank = p.rank ?? 3;
          return (
            <li
              class={rank <= 1 ? "oa-lineup-rank-1" : rank === 2 ? "oa-lineup-rank-2" : undefined}
            >
              {p.name}
            </li>
          );
        })}
      </ul>
    );

    return (
      <section class="oa-lineup">
        <Heading text={props.heading} />
        {props.search ? (
          <label class="oa-lineup-search" role="search">
            <Icon name="magnifyingglass" />
            <input
              type="search"
              placeholder={ctx.t(messages.search)}
              aria-label={ctx.t(messages.search)}
              autocomplete="off"
              autocapitalize="off"
              spellcheck={false}
            />
          </label>
        ) : null}
        <VisitorFilters filters={filters} />
        <div class="oa-lineup-groups">
          {groups.map((g, index) => (
            <>
              {grouped ? appGroupPromo(ctx, block.id, "lineup", index) : null}
              <div class="oa-lineup-group">
                {g.label ? <GroupHeading text={g.label} /> : null}
                {variant === "list"
                  ? poster(g.items)
                  : variant === "directory"
                    ? directory(g.items)
                    : grid(g.items)}
              </div>
            </>
          ))}
        </div>
      </section>
    );
  },
});

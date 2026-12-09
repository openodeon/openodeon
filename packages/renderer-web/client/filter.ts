/**
 * Visitor filters of the lineup, the schedule and the activities (CONTRACT.md, "Visitor
 * filters"). A block marked `data-odeon-filtered` renders every item, with the values it holds for
 * each filter, and options that are links to the page with the pick changed (`?type=a,b`): the
 * server hides what the picks leave out and writes the counts, so the filters work without this
 * file. The runtime takes a click on an option in place: it toggles the value, then hides and
 * shows the items, the groups left empty and the empty state, writes each option's state, count
 * and address, each control's label, the status line, and the picks into the address without a
 * new history entry, so a reload or a shared link shows the same thing.
 *
 * An item holds its tags in `data-odeon-tags` (which `tag` and every `tag.<kind>` read), its days
 * in `data-odeon-days`, its types in `data-odeon-types` and its places in `data-odeon-places`. The
 * rules (`filterKeeps`, `filterCounts`, `writeFilterPick`) are the schema's own.
 *
 * A promo through the list is the first one only while a pick leaves an item out, and none once
 * nothing matches, as the server renders it for a pick.
 *
 * The search box is rendered `hidden` and shown here. It matches names without case or accents,
 * and its text is `?q=` in the address, which the server does not read.
 *
 * A pick is the page's, as in the address: every block that offers the value follows it, and a
 * block that does not shows everything. A filter whose parameter the server also renders by
 * (the timetable's day, `data-odeon-param`) keeps its links.
 *
 * Every filter of the bar, in place or on the server (the agenda's), is a `<details>`: opening one
 * closes the others, focuses its first option where it is a bottom sheet, and Escape or "Show N
 * results" close it and give the focus back to its control. Its own search field narrows its
 * options. Text with a number is written from the plural forms the server puts on the element
 * (`data-one`, `data-other`, ..., `#` for the number): the runtime holds no text.
 */
import {
  filterCounts,
  filterKeeps,
  writeFilterPick,
  type FilterItemValues,
} from "../../schema/src/filters.ts";
import { all, closest, documentOf, isPlainClick, once, quoted, type Root } from "./dom.ts";
import {
  FILTER_ATTR,
  FILTER_BADGE,
  FILTER_CLEAR,
  FILTER_CLEAR_ALL,
  FILTER_COUNT,
  FILTER_DAYS_ATTR,
  FILTER_EMPTY,
  FILTER_END_ATTR,
  FILTER_FIND,
  FILTER_FOOT,
  FILTER_GROUP,
  FILTER_ITEM,
  FILTER_LABEL,
  FILTER_MENU,
  FILTER_NAME_ATTR,
  FILTER_NAME_ON_MENU_ATTR,
  FILTER_OPTION,
  FILTER_OPTION_TEXT,
  FILTER_PLACES_ATTR,
  FILTER_RESULTS,
  FILTER_SEARCH,
  FILTER_SHEET_MEDIA,
  FILTER_SHOW,
  FILTER_STATUS,
  FILTER_TAGS_ATTR,
  FILTER_TYPES_ATTR,
  FILTER_VALUE_ATTR,
  FILTERED,
  FILTERS,
  FILTER_UNDIMMED,
  LOCALE_ATTR,
  PROMO,
  SERVER_PARAM_ATTR,
} from "./hooks.ts";

/** A filter's parameter: `tag`, `day`, `type`, `place` or `tag.<kind>`. */
const PARAM = /^(tag|day|type|place|tag\.[a-z0-9]+(-[a-z0-9]+)*)$/;

/** The attribute of an item that holds the values a parameter reads. */
function valuesAttr(param: string): string {
  if (param === "day") return FILTER_DAYS_ATTR;
  if (param === "type") return FILTER_TYPES_ATTR;
  if (param === "place") return FILTER_PLACES_ATTR;
  return FILTER_TAGS_ATTR;
}

interface Picks {
  /** The values picked per parameter, in the options' order; absent or empty, every item. */
  params: Map<string, string[]>;
  q: string;
}

/** Text as the search compares it: no case, no accents, no outer space. */
export function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

const picks = new WeakMap<Document, Picks>();

/** For tests: forget the picks of a document, as a new page load does. */
export function forget(doc: Document): void {
  picks.delete(doc);
}

const paramOf = (el: Element) => el.closest(`[${FILTER_ATTR}]`)?.getAttribute(FILTER_ATTR) ?? "";
const valueOf = (a: Element) => a.getAttribute(FILTER_VALUE_ATTR) ?? "";

/** The picks of a document: at first what the server rendered and the address's `q`. */
function picksOf(doc: Document): Picks {
  let state = picks.get(doc);
  if (state) return state;
  const params = new Map<string, string[]>();
  for (const a of all(doc, `${FILTERED} ${FILTER_OPTION}[aria-checked="true"]`)) {
    const param = paramOf(a);
    if (!PARAM.test(param)) continue;
    const list = params.get(param) ?? [];
    if (!list.includes(valueOf(a))) list.push(valueOf(a));
    params.set(param, list);
  }
  let q = "";
  try {
    q = new URL(doc.location.href).searchParams.get("q") ?? "";
  } catch {
    // An address that is not a URL holds no search.
  }
  state = { params, q };
  picks.set(doc, state);
  return state;
}

/**
 * The address with the picks in it, `change` over them (a parameter's pick as written, empty for
 * none, and `q`), or null where the document has none to write.
 */
function address(doc: Document, state: Picks, change: Record<string, string> = {}): string | null {
  let url: URL;
  try {
    url = new URL(doc.location.href);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol)) return null;
  const params: Record<string, string> = { q: state.q };
  for (const [key, values] of state.params) params[key] = values.join(",");
  for (const [key, value] of Object.entries({ ...params, ...change })) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  // A page of a list belongs to the picks it was made under.
  url.searchParams.delete("page");
  return url.pathname + url.search.replaceAll("%2C", ",");
}

function remember(doc: Document, state: Picks): void {
  const url = address(doc, state);
  if (!url) return;
  try {
    // Replaced, not pushed: a visitor should not step back through every pick to leave the page.
    doc.defaultView?.history.replaceState(doc.defaultView.history.state, "", url);
  } catch {
    // A sandboxed frame keeps its address.
  }
}

/** Writes `n` into the plural form of `el` for the page's locale. */
function counted(doc: Document, el: Element, n: number): string {
  const html = doc.documentElement;
  const locale = html.getAttribute(LOCALE_ATTR) ?? html.lang;
  let category = "other";
  let number = String(n);
  try {
    category = new Intl.PluralRules(locale).select(n);
    number = new Intl.NumberFormat(locale).format(n);
  } catch {
    // A locale `Intl` does not know: the other form, Western digits.
  }
  const form = el.getAttribute(`data-${category}`) ?? el.getAttribute("data-other") ?? "#";
  return form.replace("#", number);
}

const write = (el: Element | null | undefined, text: string) => {
  if (el && el.textContent !== text) el.textContent = text;
};

const setAttr = (el: Element, name: string, value: string | null) => {
  if (value === null) el.removeAttribute(name);
  else if (el.getAttribute(name) !== value) el.setAttribute(name, value);
};

interface BlockFilter {
  param: string;
  el: Element;
  options: HTMLAnchorElement[];
  values: string[];
}

function filtersOf(block: Element): BlockFilter[] {
  return all(block, `[${FILTER_ATTR}]`).flatMap((el) => {
    const param = el.getAttribute(FILTER_ATTR) ?? "";
    if (!PARAM.test(param)) return [];
    const options = all<HTMLAnchorElement>(el, `a[${FILTER_VALUE_ATTR}]`);
    return [{ param, el, options, values: options.map(valueOf) }];
  });
}

const words = (el: Element, attr: string) => (el.getAttribute(attr) ?? "").split(" ");

/** The pick of a filter in a block: the page's, kept to what the block offers. */
const pickOf = (state: Picks, f: BlockFilter) =>
  f.values.filter((v) => state.params.get(f.param)?.includes(v));

function apply(doc: Document): void {
  const state = picksOf(doc);
  for (const block of all(doc, FILTERED)) {
    const filters = filtersOf(block);
    const picked: Record<string, string[]> = {};
    for (const f of filters) picked[f.param] = pickOf(state, f);

    const input = block.querySelector<HTMLInputElement>(`${FILTER_SEARCH} input`);
    if (input && input.value !== state.q && doc.activeElement !== input) input.value = state.q;
    const q = input ? fold(state.q) : "";

    const items = all(block, FILTER_ITEM);
    const values = new Map<Element, FilterItemValues>();
    const searched: FilterItemValues[] = [];
    for (const item of items) {
      const held = Object.fromEntries(
        filters.map((f) => [f.param, words(item, valuesAttr(f.param))]),
      );
      values.set(item, held);
      const found =
        q === "" || fold(item.getAttribute(FILTER_NAME_ATTR) ?? item.textContent ?? "").includes(q);
      item.hidden = !found;
      if (found) searched.push(held);
    }
    let kept = 0;
    for (const item of items) {
      if (!item.hidden) item.hidden = !filterKeeps(values.get(item)!, picked);
      if (!item.hidden) kept++;
    }
    const counts = filterCounts(
      Object.fromEntries(filters.map((f) => [f.param, f.values])),
      searched,
      picked,
    );

    for (const group of all(block, FILTER_GROUP))
      group.hidden = !all(group, FILTER_ITEM).some((item) => !item.hidden);
    for (const empty of all(block, FILTER_EMPTY)) empty.hidden = kept > 0;
    // A promo stays above the list; the others would stand among rows a pick took away.
    all<HTMLElement>(block, PROMO).forEach((promo, i) => {
      promo.hidden = kept === 0 || (i > 0 && kept < items.length);
    });

    const narrowed = q !== "" || filters.some((f) => picked[f.param]!.length > 0);
    for (const status of all(block, FILTER_STATUS)) {
      const line = status.firstElementChild as HTMLElement | null;
      // Nothing kept: the empty state says so, with its own "Clear all".
      if (line) line.hidden = !narrowed || kept === 0;
      const results = status.querySelector(FILTER_RESULTS);
      if (results) write(results, counted(doc, results, kept));
    }
    for (const button of all(block, FILTER_SHOW)) write(button, counted(doc, button, kept));
    const clearAll = address(doc, state, {
      ...Object.fromEntries(filters.map((f) => [f.param, ""])),
      ...(input ? { q: "" } : {}),
    });
    for (const a of all(block, FILTER_CLEAR_ALL)) if (clearAll) a.setAttribute("href", clearAll);

    const dims = !block.querySelector(FILTER_UNDIMMED);
    for (const f of filters) {
      const pick = picked[f.param]!;
      for (const a of f.options) {
        const value = valueOf(a);
        const on = pick.includes(value);
        setAttr(a, "aria-checked", on ? "true" : "false");
        const count = a.querySelector(FILTER_COUNT);
        const n = counts[f.param]?.[value] ?? 0;
        if (count) write(count, String(n));
        const off = dims && count !== null && n === 0 && !on;
        setAttr(a, "aria-disabled", off ? "true" : null);
        const next = on ? pick.filter((v) => v !== value) : [...pick, value];
        const to = off ? null : address(doc, state, { [f.param]: writeFilterPick(next, f.values) });
        setAttr(a, "href", to);
      }
      if (f.el.matches(FILTER_MENU)) menu(doc, state, f, pick);
    }
  }
}

/** A filter of the bar: its control's label, badge and name, and its "Clear". */
function menu(doc: Document, state: Picks, f: BlockFilter, pick: string[]): void {
  const name = f.el.getAttribute(FILTER_NAME_ON_MENU_ATTR) ?? "";
  const one = pick.length === 1 ? f.options.find((a) => valueOf(a) === pick[0]) : undefined;
  const oneLabel = one ? (one.querySelector(FILTER_OPTION_TEXT) ?? one).textContent?.trim() : "";
  write(f.el.querySelector(FILTER_LABEL), oneLabel || name);
  const badge = f.el.querySelector<HTMLElement>(FILTER_BADGE);
  if (badge) {
    badge.hidden = pick.length < 2;
    write(badge, String(pick.length));
  }
  const summary = f.el.querySelector("summary");
  if (summary)
    setAttr(
      summary,
      "aria-label",
      pick.length === 0
        ? name
        : oneLabel
          ? `${name}, ${oneLabel}`
          : counted(doc, summary, pick.length),
    );
  const clear = f.el.querySelector(FILTER_CLEAR);
  if (clear) {
    setAttr(clear, "aria-disabled", pick.length ? null : "true");
    setAttr(clear, "href", pick.length ? address(doc, state, { [f.param]: "" }) : null);
  }
}

/** Whether the server renders by this parameter somewhere on the page: its links are followed. */
const server = (doc: Document, param: string) =>
  doc.querySelector(`[${SERVER_PARAM_ATTR}=${quoted(param)}]`) !== null;

function close(details: HTMLDetailsElement, focus: boolean): void {
  details.open = false;
  if (focus) details.querySelector<HTMLElement>("summary")?.focus();
}

function onClick(doc: Document, e: MouseEvent): void {
  const show = closest<HTMLButtonElement>(e.target, FILTER_SHOW);
  if (show) {
    const details = show.closest<HTMLDetailsElement>(FILTER_MENU);
    if (details) close(details, true);
    return;
  }
  const link = closest<HTMLAnchorElement>(
    e.target,
    `${FILTER_OPTION}, ${FILTER_CLEAR}, ${FILTER_CLEAR_ALL}`,
  );
  const block = link?.closest(FILTERED);
  if (!link || !block) return;
  if (link.getAttribute("aria-disabled") === "true") {
    e.preventDefault();
    return;
  }
  if (!isPlainClick(e)) return;
  const state = picksOf(doc);
  if (link.matches(FILTER_CLEAR_ALL)) {
    const params = filtersOf(block).map((f) => f.param);
    if (params.some((p) => server(doc, p))) return;
    e.preventDefault();
    // Kept empty, not forgotten: the address loses them too.
    for (const p of params) state.params.set(p, []);
    const input = block.querySelector<HTMLInputElement>(`${FILTER_SEARCH} input`);
    if (input) {
      state.q = "";
      input.value = "";
    }
  } else {
    const f = filtersOf(block).find((x) => x.el === link.closest(`[${FILTER_ATTR}]`));
    if (!f || server(doc, f.param)) return;
    e.preventDefault();
    if (link.matches(FILTER_CLEAR)) state.params.set(f.param, []);
    else {
      const value = valueOf(link);
      const pick = pickOf(state, f);
      const next = pick.includes(value) ? pick.filter((v) => v !== value) : [...pick, value];
      state.params.set(
        f.param,
        f.values.filter((v) => next.includes(v)),
      );
    }
  }
  remember(doc, state);
  apply(doc);
}

function onToggle(doc: Document, e: Event): void {
  const details = e.target as HTMLDetailsElement;
  if (!(details instanceof HTMLElement) || !details.matches(FILTER_MENU) || !details.open) return;
  for (const other of all<HTMLDetailsElement>(doc, `${FILTER_MENU}[open]`))
    if (other !== details) other.open = false;
  const view = doc.defaultView;
  const sheet = view?.matchMedia?.(FILTER_SHEET_MEDIA).matches ?? false;
  // A popover that would leave the screen opens towards the other side of its control.
  details.removeAttribute(FILTER_END_ATTR);
  const panel = details.querySelector("summary")?.nextElementSibling;
  if (!sheet && panel && view) {
    const box = panel.getBoundingClientRect();
    if (box.right > view.innerWidth || box.left < 0) details.setAttribute(FILTER_END_ATTR, "");
  }
  if (sheet)
    details.querySelector<HTMLElement>(`${FILTER_OPTION}:not([aria-disabled]), input`)?.focus();
}

function onKey(doc: Document, e: KeyboardEvent): void {
  if (e.key === "Escape") {
    const details =
      closest<HTMLDetailsElement>(e.target, `${FILTER_MENU}[open]`) ??
      doc.querySelector<HTMLDetailsElement>(`${FILTER_MENU}[open]`);
    if (!details) return;
    e.preventDefault();
    close(details, true);
  } else if (e.key === " ") {
    // An option is a checkbox: Space toggles it, as Enter follows it.
    const option = closest<HTMLAnchorElement>(e.target, `${FILTER_OPTION}[role="checkbox"]`);
    if (!option) return;
    e.preventDefault();
    option.click();
  }
}

function onInput(doc: Document, e: Event): void {
  const find = closest<HTMLInputElement>(e.target, `${FILTER_FIND} input`);
  if (find) {
    const q = fold(find.value);
    const details = find.closest(FILTER_MENU);
    for (const a of details ? all(details, FILTER_OPTION) : []) {
      const row = (a.parentElement?.tagName === "LI" ? a.parentElement : a) as HTMLElement;
      row.hidden = q !== "" && !fold(a.textContent ?? "").includes(q);
    }
    return;
  }
  const input = closest<HTMLInputElement>(e.target, `${FILTER_SEARCH} input`);
  if (!input) return;
  const state = picksOf(doc);
  state.q = input.value;
  remember(doc, state);
  apply(doc);
}

export function enhance(root: Root): void {
  const doc = documentOf(root);
  if (!doc.querySelector(`${FILTERED}, ${FILTERS}`)) return;
  if (once("filter", doc)) {
    doc.addEventListener("click", (e) => onClick(doc, e));
    doc.addEventListener("keydown", (e) => onKey(doc, e));
    doc.addEventListener("input", (e) => onInput(doc, e));
    // `toggle` does not bubble.
    doc.addEventListener("toggle", (e) => onToggle(doc, e), true);
  }
  for (const el of all(doc, `${FILTER_SEARCH}, ${FILTER_FIND}, ${FILTER_FOOT}`)) el.hidden = false;
  apply(doc);
}

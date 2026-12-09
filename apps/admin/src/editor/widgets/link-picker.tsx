/**
 * The link picker: a dialog that asks where a link leads. The kinds of link the field takes are
 * listed on one side (a page or a screen, a form, each kind of item, an address), and what the
 * chosen kind offers on the other: a list to search, whose rows mark what will not show yet (a
 * page that is not part of the next publish, a form that is not published), or a field for a web
 * address, an email address or a phone number.
 *
 * A row is the whole choice: choosing it gives the link and closes the dialog. An address is
 * checked first, and one typed without its scheme gets `https://`. The link's label is not asked
 * here: it is a text of the form, translated like the others.
 */
import {
  isPublic,
  LINK_TARGET_ENTITIES,
  linkTargetSchema,
  type LinkTarget,
  type LinkTargetEntity,
  type LinkTargetKind,
} from "@openodeon/schema";
import { Badge, Button, Dialog, Field, Input, Skeleton, cn } from "@openodeon/ui";
import {
  CalendarClock,
  Check,
  ClipboardList,
  FileText,
  Globe,
  Mail,
  MapPin,
  Newspaper,
  Phone,
  Search,
  Smartphone,
  Ticket,
  TriangleAlert,
  Users,
  type LucideIcon,
} from "lucide-react";
import {
  Fragment,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { pickText, useLookup } from "../../content/context.tsx";
import { W } from "../../forms/widget.ts";
import { useT } from "../../i18n/i18n.tsx";
import { useDebounced } from "../../lists/debounce.ts";
import { PAGE_NOT_IN_NEXT } from "../status.ts";
import { useEditorField } from "./context.ts";
import { DETAIL_KEY, LK, useEntityKindLabel, useEntityOptions, usePages } from "./link-data.ts";

/** What the picker lists on its side: a kind of link, an `entity` link as each kind of item. */
export type LinkChoice = Exclude<LinkTargetKind, "entity"> | LinkTargetEntity;

type AddressKind = "url" | "email" | "phone";

/** The choices in the order they are listed, a rule between the groups. */
const GROUPS: readonly (readonly LinkChoice[])[] = [
  ["page", "screen", "form"],
  ["participant", "activity", "session", "place", "article"],
  ["url", "email", "phone"],
];

export const CHOICE_ICON: Record<LinkChoice, LucideIcon> = {
  page: FileText,
  screen: Smartphone,
  form: ClipboardList,
  participant: Users,
  activity: Ticket,
  session: CalendarClock,
  place: MapPin,
  article: Newspaper,
  url: Globe,
  email: Mail,
  phone: Phone,
};

const isEntity = (c: LinkChoice): c is LinkTargetEntity =>
  (LINK_TARGET_ENTITIES as readonly string[]).includes(c);
const isAddress = (c: LinkChoice): c is AddressKind =>
  c === "url" || c === "email" || c === "phone";

/** The choice a link is listed under. */
export const choiceOf = (l: Partial<LinkTarget> | undefined): LinkChoice | undefined =>
  l?.kind === "entity" ? l.entity : l?.kind;

/** The name of each choice: a kind of link, or a kind of item. */
export function useChoiceLabel() {
  const t = useT();
  const entity = useEntityKindLabel();
  return (c: LinkChoice) => (isEntity(c) ? entity(c) : t(LK[c]));
}

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();

/** What the picker says where a kind has nothing to list, in place of its own words. */
export type LinkPickerEmpty = Partial<Record<LinkChoice, string>>;

export function LinkPickerDialog({
  open,
  onOpenChange,
  title,
  kinds,
  value,
  empty,
  onPick,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** "Choose a link" unless the dialog adds one to a list. */
  title?: string;
  /** The kinds of link offered. */
  kinds: readonly LinkTargetKind[];
  /** The link there is now: the dialog opens on its kind, with its target marked. */
  value: Partial<LinkTarget> | undefined;
  empty?: LinkPickerEmpty | undefined;
  /**
   * The link chosen, without a label, and the name of what it leads to when it has one (a page's
   * title, an item's name). The one who opened the dialog closes it.
   */
  onPick: (link: LinkTarget, name?: string) => void;
}) {
  const t = useT();
  return (
    <Dialog open={open} onOpenChange={onOpenChange} size="xl" title={title ?? t(LK.pickerTitle)}>
      {open ? <PickerBody kinds={kinds} value={value} empty={empty} onPick={onPick} /> : null}
    </Dialog>
  );
}

function PickerBody({
  kinds,
  value,
  empty,
  onPick,
}: {
  kinds: readonly LinkTargetKind[];
  value: Partial<LinkTarget> | undefined;
  empty: LinkPickerEmpty | undefined;
  onPick: (link: LinkTarget, name?: string) => void;
}) {
  const t = useT();
  const id = useId();
  const label = useChoiceLabel();
  const groups = useMemo(
    () =>
      GROUPS.map((g) => g.filter((c) => kinds.includes(isEntity(c) ? "entity" : c))).filter(
        (g) => g.length > 0,
      ),
    [kinds],
  );
  const choices = groups.flat();
  const stored = choiceOf(value);
  const [choice, setChoice] = useState<LinkChoice | undefined>(
    stored && choices.includes(stored) ? stored : choices[0],
  );
  // The pane's field takes the focus when the dialog opens and when a kind is clicked, not when
  // the arrow keys walk the kinds.
  const [grab, setGrab] = useState(true);
  const tabs = useRef<HTMLDivElement>(null);
  const walk = (e: KeyboardEvent) => {
    const d =
      e.key === "ArrowDown" || e.key === "ArrowRight"
        ? 1
        : e.key === "ArrowUp" || e.key === "ArrowLeft"
          ? -1
          : 0;
    const to =
      e.key === "Home"
        ? choices[0]
        : e.key === "End"
          ? choices.at(-1)
          : d && choice
            ? choices[(choices.indexOf(choice) + d + choices.length) % choices.length]
            : undefined;
    if (!to) return;
    e.preventDefault();
    setGrab(false);
    setChoice(to);
    tabs.current?.querySelector<HTMLElement>(`[data-choice="${to}"]`)?.focus();
  };
  if (!choice) return null;
  const pane = { value, onPick, autoFocus: grab, empty: empty?.[choice] };
  return (
    <div
      // Flush with the dialog's edges, and as tall whatever the kind lists.
      className="-mx-6 -mb-6 grid h-[min(30rem,calc(90vh-7rem))] min-h-0 grid-rows-[auto_minmax(0,1fr)] border-t sm:grid-cols-[13rem_minmax(0,1fr)] sm:grid-rows-1"
    >
      <div
        ref={tabs}
        role="tablist"
        aria-label={t(LK.pickerKinds)}
        aria-orientation="vertical"
        onKeyDown={walk}
        className="flex gap-1 overflow-x-auto border-b bg-background p-2 sm:flex-col sm:overflow-x-visible sm:overflow-y-auto sm:border-e sm:border-b-0 sm:p-3"
      >
        {groups.map((group, g) => (
          <Fragment key={group[0]}>
            {g > 0 ? (
              <div role="none" className="mx-2.5 my-1.5 hidden h-px shrink-0 bg-border sm:block" />
            ) : null}
            {group.map((c) => {
              const Icon = CHOICE_ICON[c];
              const on = c === choice;
              return (
                <button
                  key={c}
                  type="button"
                  role="tab"
                  id={`${id}-tab-${c}`}
                  data-choice={c}
                  aria-selected={on}
                  aria-controls={`${id}-pane`}
                  tabIndex={on ? 0 : -1}
                  onClick={() => {
                    setGrab(true);
                    setChoice(c);
                  }}
                  className={cn(
                    "flex h-9 shrink-0 items-center gap-2.5 rounded-md px-2.5 text-start text-sm whitespace-nowrap text-muted-foreground transition-[background-color,color,box-shadow] duration-150 hover:text-foreground",
                    on &&
                      "bg-surface font-medium text-foreground shadow-[0_0_0_1px_var(--border-strong)]",
                  )}
                >
                  <Icon className="size-4 shrink-0" aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate">{label(c)}</span>
                  {c === stored ? (
                    // Where the link there is now leads.
                    <span
                      className="hidden size-1.5 shrink-0 rounded-full bg-foreground sm:block"
                      title={t(LK.current)}
                    >
                      <span className="sr-only">{t(LK.current)}</span>
                    </span>
                  ) : null}
                </button>
              );
            })}
          </Fragment>
        ))}
      </div>
      <div
        role="tabpanel"
        id={`${id}-pane`}
        aria-labelledby={`${id}-tab-${choice}`}
        className="flex min-h-0 min-w-0 flex-col"
      >
        {choice === "page" ? (
          <PagesPane key={choice} {...pane} />
        ) : choice === "screen" ? (
          <ScreensPane key={choice} {...pane} />
        ) : choice === "form" ? (
          <FormsPane key={choice} {...pane} />
        ) : isAddress(choice) ? (
          <AddressPane key={choice} kind={choice} {...pane} />
        ) : (
          <ItemsPane key={choice} entity={choice} {...pane} />
        )}
      </div>
    </div>
  );
}

interface PaneProps {
  value: Partial<LinkTarget> | undefined;
  onPick: (link: LinkTarget, name?: string) => void;
  autoFocus: boolean;
  empty: string | undefined;
}

interface Row {
  id: string;
  label: string;
  /** Under the label, in the code face: a page's path. */
  hint?: string;
  /** Why a link to it will not show yet. */
  mark?: string;
}

function PagesPane({ value, onPick, autoFocus, empty }: PaneProps) {
  const t = useT();
  const ctx = useEditorField();
  const { pages, isLoading } = usePages(ctx.pages);
  const rows = useMemo(() => {
    const locales = [ctx.locale, ...ctx.locales];
    return pages.map((p): Row => {
      const slug = pickText(p.slug, locales);
      return {
        id: p.id,
        label: pickText(p.title, locales) ?? p.id,
        ...(slug ? { hint: `/${slug}` } : {}),
        ...(p.status !== "published" ? { mark: t(PAGE_NOT_IN_NEXT) } : {}),
      };
    });
  }, [pages, ctx.locale, ctx.locales, t]);
  return (
    <RowList
      rows={rows}
      loading={isLoading}
      selected={value?.kind === "page" ? value.pageId : undefined}
      empty={empty ?? t(LK.noPages)}
      autoFocus={autoFocus}
      onPick={(pageId, name) => onPick({ kind: "page", pageId }, name)}
    />
  );
}

function ScreensPane({ value, onPick, autoFocus, empty }: PaneProps) {
  const t = useT();
  const ctx = useEditorField();
  const rows = useMemo(() => {
    const locales = [ctx.locale, ...ctx.locales];
    return (ctx.screens ?? []).map((s): Row => ({
      id: s.id,
      label: pickText(s.title, locales) ?? s.id,
    }));
  }, [ctx.screens, ctx.locale, ctx.locales]);
  return (
    <RowList
      rows={rows}
      selected={value?.kind === "screen" ? value.screenId : undefined}
      empty={empty ?? t(LK.noScreens)}
      autoFocus={autoFocus}
      onPick={(screenId, name) => onPick({ kind: "screen", screenId }, name)}
    />
  );
}

function FormsPane({ value, onPick, autoFocus, empty }: PaneProps) {
  const t = useT();
  const forms = useLookup("form");
  const rows = useMemo(
    () =>
      forms.items.map((f): Row => ({
        id: f.id,
        label: String(f.name ?? f.id),
        ...(f.key ? { hint: `/form/${String(f.key)}` } : {}),
        ...(isPublic(f as never) ? {} : { mark: t(LK.formDraft) }),
      })),
    [forms.items, t],
  );
  return (
    <RowList
      rows={rows}
      loading={forms.isLoading}
      selected={value?.kind === "form" ? value.formId : undefined}
      empty={empty ?? t(LK.noForms)}
      autoFocus={autoFocus}
      onPick={(formId, name) => onPick({ kind: "form", formId }, name)}
    />
  );
}

function ItemsPane({
  entity,
  value,
  onPick,
  autoFocus,
  empty,
}: PaneProps & { entity: LinkTargetEntity }) {
  const t = useT();
  const ctx = useEditorField();
  const [query, setQuery] = useState("");
  const found = useEntityOptions(entity, useDebounced(query));
  const rows = useMemo(
    () => found.options.map((o): Row => ({ id: o.value, label: o.label })),
    [found.options],
  );
  const key = DETAIL_KEY[entity];
  // Only the website has detail pages to miss.
  const noDetail = ctx.inEditor && ctx.surface !== "app" && key && !ctx.detailPages?.[key];
  return (
    <RowList
      rows={rows}
      loading={found.loading}
      selected={value?.kind === "entity" && value.entity === entity ? value.id : undefined}
      empty={empty ?? t(LK.noItems)}
      autoFocus={autoFocus}
      query={query}
      onQuery={setQuery}
      note={noDetail ? t(LK.warnDetail) : undefined}
      onPick={(id, name) => onPick({ kind: "entity", entity, id }, name)}
    />
  );
}

/**
 * A search box over a list of rows, driven from the box: the arrow keys move, Enter chooses. The
 * rows are filtered here by what is typed, unless the search is the caller's (`onQuery`).
 */
function RowList({
  rows,
  loading = false,
  selected,
  empty,
  autoFocus,
  query: givenQuery,
  onQuery,
  note,
  onPick,
}: {
  rows: readonly Row[];
  loading?: boolean;
  selected: string | undefined;
  /** What to say when there is nothing to list. */
  empty: string;
  autoFocus: boolean;
  query?: string;
  onQuery?: (query: string) => void;
  /** A warning about every row, over the list. */
  note?: string | undefined;
  /** The row chosen, with its label. */
  onPick: (id: string, label: string) => void;
}) {
  const t = useT();
  const id = useId();
  const [ownQuery, setOwnQuery] = useState("");
  const query = givenQuery ?? ownQuery;
  const [active, setActive] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const shown = useMemo(() => {
    const q = fold(query.trim());
    if (onQuery || !q) return rows;
    return rows.filter((r) => fold(`${r.label} ${r.hint ?? ""}`).includes(q));
  }, [rows, query, onQuery]);
  const reveal = (i: number) =>
    list.current?.querySelector(`[data-index="${i}"]`)?.scrollIntoView?.({ block: "nearest" });
  // The list opens on the row of the link there is now.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || loading) return;
    opened.current = true;
    const i = selected ? rows.findIndex((r) => r.id === selected) : -1;
    if (i > 0) {
      setActive(i);
      reveal(i);
    }
  }, [loading, rows, selected]);
  const at = Math.min(active, shown.length - 1);
  const current = shown[at];
  const move = (d: number) => {
    if (!shown.length) return;
    const n = (at + d + shown.length) % shown.length;
    setActive(n);
    reveal(n);
  };
  return (
    <>
      <div className="relative p-3 pb-2">
        <Search
          className="pointer-events-none absolute start-6 top-[1.875rem] size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          // Not `type="search"`: the browser's own clear mark is not the admin's.
          type="text"
          inputMode="search"
          enterKeyHint="go"
          role="combobox"
          aria-expanded="true"
          aria-controls={`${id}-list`}
          aria-activedescendant={current ? `${id}-${current.id}` : undefined}
          aria-autocomplete="list"
          aria-label={t(W.search)}
          placeholder={t(W.search)}
          autoComplete="off"
          autoFocus={autoFocus}
          className="ps-9"
          value={query}
          onChange={(e) => {
            setActive(0);
            if (onQuery) onQuery(e.target.value);
            else setOwnQuery(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              move(1);
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              move(-1);
            } else if (e.key === "Enter") {
              e.preventDefault();
              if (current && !loading) onPick(current.id, current.label);
            }
          }}
        />
      </div>
      {note ? (
        <div className="px-3 pb-2">
          <Warning>{note}</Warning>
        </div>
      ) : null}
      <ul
        ref={list}
        id={`${id}-list`}
        role="listbox"
        aria-busy={loading}
        className="min-h-0 flex-1 overflow-y-auto px-3 pb-3"
      >
        {loading ? (
          Array.from({ length: 6 }, (_, i) => (
            <li key={i} role="presentation" className="px-2.5 py-2.5">
              <Skeleton
                className={cn("h-4", i % 3 === 0 ? "w-2/5" : i % 3 === 1 ? "w-3/5" : "w-1/2")}
              />
            </li>
          ))
        ) : shown.length === 0 ? (
          <li
            role="presentation"
            className="px-6 py-12 text-center text-sm text-pretty text-muted-foreground"
          >
            {query.trim() ? t(LK.noMatch, { query: query.trim() }) : empty}
          </li>
        ) : (
          shown.map((r, i) => (
            <li
              key={r.id}
              id={`${id}-${r.id}`}
              data-index={i}
              role="option"
              aria-selected={r.id === selected}
              // The focus stays in the search box.
              onMouseDown={(e) => e.preventDefault()}
              onMouseMove={() => setActive(i)}
              onClick={() => onPick(r.id, r.label)}
              className={cn(
                "flex min-h-10 cursor-default scroll-my-1 items-center gap-3 rounded-md px-2.5 py-1.5 text-sm",
                i === at && "bg-muted",
              )}
            >
              <span className="min-w-0 flex-1">
                <span className={cn("block truncate", r.id === selected && "font-medium")}>
                  {r.label}
                </span>
                {r.hint ? (
                  <span className="block truncate font-mono text-xs text-muted-foreground">
                    {r.hint}
                  </span>
                ) : null}
              </span>
              {r.mark ? <Badge tone="warning">{r.mark}</Badge> : null}
              {r.id === selected ? <Check className="size-4 shrink-0" aria-hidden="true" /> : null}
            </li>
          ))
        )}
      </ul>
    </>
  );
}

const ADDRESS: Record<
  AddressKind,
  { help: keyof typeof LK; bad: keyof typeof LK; placeholder: string }
> = {
  url: { help: "urlHelp", bad: "badUrl", placeholder: "https://" },
  email: { help: "emailHelp", bad: "badEmail", placeholder: "" },
  phone: { help: "phoneHelp", bad: "badPhone", placeholder: "+" },
};

/** An address as it is stored: trimmed, a web address with `https://` when it names no scheme. */
export function typedAddress(kind: AddressKind, typed: string): string {
  const v = typed.trim();
  if (kind !== "url" || !v) return v;
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(v) ? v : `https://${v}`;
}

/** The link to a typed address, or null when it is not one. */
export function addressLink(kind: AddressKind, typed: string): LinkTarget | null {
  const link = { kind, [kind]: typedAddress(kind, typed) };
  const parsed = linkTargetSchema.safeParse(link);
  if (!parsed.success) return null;
  // A single word is a valid host, and never what was meant.
  if (kind === "url" && !/[.:]/.test(new URL(parsed.data.url!).host)) return null;
  return parsed.data;
}

function AddressPane({
  kind,
  value,
  onPick,
  autoFocus,
}: Omit<PaneProps, "empty"> & { kind: AddressKind }) {
  const t = useT();
  const spec = ADDRESS[kind];
  const [typed, setTyped] = useState(value?.kind === kind ? (value[kind] ?? "") : "");
  const [bad, setBad] = useState(false);
  return (
    <form
      noValidate
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        // The dialog is drawn outside the form it was opened from, and is still inside it for React.
        e.stopPropagation();
        const link = addressLink(kind, typed);
        if (link) onPick(link);
        else setBad(true);
      }}
    >
      <div className="flex-1 overflow-y-auto p-5">
        <Field
          label={t(LK[kind])}
          help={t(LK[spec.help])}
          error={bad ? t(LK[spec.bad]) : undefined}
        >
          <Input
            // Not `type="url"`: an address is taken without its scheme.
            type={kind === "url" ? "text" : kind === "email" ? "email" : "tel"}
            inputMode={kind === "url" ? "url" : kind === "email" ? "email" : "tel"}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            autoFocus={autoFocus}
            placeholder={spec.placeholder || undefined}
            value={typed}
            onChange={(e) => {
              setTyped(e.target.value);
              setBad(false);
            }}
          />
        </Field>
      </div>
      <div className="flex justify-end border-t p-3">
        <Button type="submit" disabled={!typed.trim()}>
          {t(LK.use)}
        </Button>
      </div>
    </form>
  );
}

export function Warning({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-1.5 text-xs text-warning" role="note">
      <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}

/**
 * The command menu: every screen the person may open, in every section, then the editions of the
 * event and the organization's events, filtered as they type. Opened by Mod+K anywhere in the shell
 * (`useCommandShortcut`) and by the search button at the top of the sidebar (`CommandTrigger`).
 *
 * A dialog holding a combobox: focus stays in the search box, the arrow keys move the active
 * option (`aria-activedescendant`), Enter opens it, Escape closes the dialog and focus goes back to
 * what had it.
 */
import { msg } from "@openodeon/i18n";
import { cn, Dialog, Tooltip, useOpener } from "@openodeon/ui";
import { useNavigate } from "@tanstack/react-router";
import { CalendarDays, CalendarRange, Search, type LucideIcon } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { editionDays, isVenue } from "../content/context.tsx";
import { useFormat } from "../i18n/format.ts";
import { useI18n, useT } from "../i18n/i18n.tsx";
import type { Nav } from "./layout.tsx";
import { NAV_AREA_META, NAV_AREAS, NAV_GROUP_LABELS, NAV_GROUPS } from "./nav.ts";
import { editionName, editionTarget, eventName, eventTarget } from "./scope.ts";

export const CM = {
  open: msg("admin.shell.command.open", "Go to…"),
  openShort: msg("admin.shell.command.open_short", "Go to… ({shortcut})"),
  title: msg("admin.shell.command.title", "Go to"),
  placeholder: msg("admin.shell.command.placeholder", "Search screens, editions and events"),
  editions: msg("admin.shell.command.editions", "Editions"),
  events: msg("admin.shell.command.events", "Events"),
  current: msg("admin.shell.command.current", "Current"),
  empty: msg("admin.shell.command.empty", "Nothing matches “{query}”."),
  move: msg("admin.shell.command.move", "Move"),
  choose: msg("admin.shell.command.choose", "Open"),
  close: msg("admin.shell.command.close", "Close"),
};

/** Whether the shortcut is ⌘K (Apple systems) or Ctrl+K, for the hints. */
const apple = () =>
  typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/.test(navigator.userAgent);
const shortcutText = () => (apple() ? "⌘K" : "Ctrl K");

interface Option {
  id: string;
  label: string;
  /** Shown after the label, muted: a group of entries, an edition's dates, an event's slug. */
  hint?: string;
  /** The hint is a slug: monospace. */
  hintCode?: boolean;
  /** The heading of the option's group. */
  group: string;
  icon: LucideIcon;
  to: string;
  current?: boolean;
}

/** Folded for matching: lower case, without accents. */
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();

/** The options whose label, group or hint holds every word typed, in their order. */
function filter(options: Option[], query: string): Option[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return options;
  return options.filter((o) => {
    const text = fold([o.label, o.group, o.hint ?? ""].join(" "));
    return words.every((w) => text.includes(w));
  });
}

/** What the menu offers, in the sidebar's order: the screens by section, the editions, the events. */
function useOptions(nav: Nav): Option[] {
  const t = useT();
  const f = useFormat();
  const { locale } = useI18n();
  const { scope, p, usable, current } = nav;
  const locales = [locale, scope.defaultLocale];
  const names = scope.events.map((e) => eventName(e, locales) || undefined);
  const screens = NAV_AREAS.flatMap((area) => {
    const inArea = usable.filter((i) => i.area === area);
    return [undefined, ...NAV_GROUPS].flatMap((g) =>
      inArea
        .filter((i) => i.group === g)
        .map<Option>((i) => ({
          id: `screen:${i.id}`,
          label: t(i.label),
          hint: g ? t(NAV_GROUP_LABELS[g]) : undefined,
          group: t(NAV_AREA_META[area].label),
          icon: i.icon,
          to: i.to(p),
          current: current?.id === i.id,
        })),
    );
  });
  // A venue's one edition is the event: the events below lead to it.
  const editions =
    scope.event && !isVenue(scope.event)
      ? scope.editions.map<Option>((e) => {
          const days = editionDays(e);
          return {
            id: `edition:${e.id}`,
            label: editionName(e, locales),
            hint: days ? f.dateRange(...days) : undefined,
            group: t(CM.editions),
            icon: CalendarDays,
            to: editionTarget(p, current, e.id),
            current: e.id === scope.edition?.id,
          };
        })
      : [];
  const events = scope.events.map<Option>((e, i) => ({
    id: `event:${e.id}`,
    label: names[i] ?? e.slug,
    hint: names[i] ? e.slug : undefined,
    hintCode: true,
    group: t(CM.events),
    icon: CalendarRange,
    to: eventTarget(p.org, e.slug),
    current: e.id === scope.event?.id,
  }));
  return [...screens, ...editions, ...events];
}

/**
 * Whether a modal layer other than the command menu is open: a dialog, an alert or a menu (the
 * drawer of the sidebar is not one: the menu may open over it). The shortcut then does nothing.
 */
function otherLayerOpen(): boolean {
  return Boolean(
    document.querySelector(
      [
        '[role="dialog"][data-state="open"]',
        '[role="alertdialog"][data-state="open"]',
        '[role="menu"][data-state="open"]',
        '[aria-modal="true"]:not(#shell-sidebar)',
      ].join(", "),
    ),
  );
}

/** Whether a key press is Mod+K, whatever the keyboard's layout. */
function isModK(e: KeyboardEvent): boolean {
  if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return false;
  // A layout without Latin letters (Cyrillic, Greek…) names the key by its own letter.
  return /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() === "k" : e.code === "KeyK";
}

/** Mod+K opens the menu, and closes it when it is open; not while another dialog or menu is open. */
export function useCommandShortcut(open: boolean, setOpen: (open: boolean) => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !isModK(e)) return;
      if (open) {
        e.preventDefault();
        setOpen(false);
      } else if (!otherLayerOpen()) {
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, setOpen]);
}

/**
 * The button that opens the menu: a search box at the top of the section's column, an icon in
 * the collapsed rail.
 */
export function CommandTrigger({
  onOpen,
  compact = false,
}: {
  onOpen: () => void;
  compact?: boolean;
}) {
  const t = useT();
  const shortcut = shortcutText();
  if (compact) {
    const label = t(CM.openShort, { shortcut });
    return (
      <Tooltip content={label}>
        <button
          type="button"
          onClick={onOpen}
          aria-label={t(CM.open)}
          aria-haspopup="dialog"
          aria-keyshortcuts="Meta+K Control+K"
          className="mx-auto flex size-10 items-center justify-center rounded-full text-rail-muted transition-colors hover:bg-rail-hover hover:text-rail-foreground"
        >
          <Search className="size-5" aria-hidden="true" />
        </button>
      </Tooltip>
    );
  }
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-haspopup="dialog"
      aria-keyshortcuts="Meta+K Control+K"
      className="flex h-9 w-full items-center gap-2 rounded-full border border-transparent bg-foreground/6 ps-3 pe-2 text-sm text-muted-foreground transition-colors hover:bg-foreground/9 hover:text-foreground"
    >
      <Search className="size-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate text-start">{t(CM.open)}</span>
      {/* No hint on a touch screen, which has no keyboard to press it on. */}
      <kbd
        className="shrink-0 rounded-full border bg-surface px-1.5 font-mono text-[0.625rem] leading-4 max-lg:hidden"
        aria-hidden="true"
      >
        {shortcut}
      </kbd>
    </button>
  );
}

export function CommandMenu({
  nav,
  open,
  onOpenChange,
  onChosen,
}: {
  nav: Nav;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** After a destination is chosen, before going there. */
  onChosen?: () => void;
}) {
  const t = useT();
  // Opened from state, without a trigger of its own: focus goes back to what had it (the search
  // button, or wherever Mod+K was pressed) when that is still on the page, as `ConfirmDialog` does.
  const opener = useOpener(open);
  useEffect(() => {
    if (open) return;
    if (opener instanceof HTMLElement && opener.isConnected && opener !== document.body)
      opener.focus();
  }, [open, opener]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t(CM.title)} size="lg">
      {/* Mounted with the dialog: each opening starts with an empty search. */}
      {open ? (
        <CommandBody
          nav={nav}
          onChosen={() => {
            onOpenChange(false);
            onChosen?.();
          }}
        />
      ) : null}
    </Dialog>
  );
}

function CommandBody({ nav, onChosen }: { nav: Nav; onChosen: () => void }) {
  const t = useT();
  const id = useId();
  const navigate = useNavigate();
  const options = useOptions(nav);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const shown = useMemo(() => filter(options, query), [options, query]);
  const at = Math.min(active, shown.length - 1);
  const current = shown[at];
  const optionId = (i: number) => `${id}-option-${i}`;
  const groups = useMemo(() => {
    const out: { name: string; items: { option: Option; index: number }[] }[] = [];
    shown.forEach((option, index) => {
      const last = out.at(-1);
      if (last?.name === option.group) last.items.push({ option, index });
      else out.push({ name: option.group, items: [{ option, index }] });
    });
    return out;
  }, [shown]);
  const move = (d: number) => {
    if (!shown.length) return;
    const n = (at + d + shown.length) % shown.length;
    setActive(n);
    document.getElementById(optionId(n))?.scrollIntoView?.({ block: "nearest" });
  };
  const choose = (o: Option | undefined) => {
    if (!o) return;
    onChosen();
    void navigate({ to: o.to });
  };
  return (
    <div className="-mx-6 -mb-6 flex flex-col border-t">
      <div className="flex items-center gap-2.5 border-b px-6">
        <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <input
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls={`${id}-list`}
          aria-activedescendant={current ? optionId(at) : undefined}
          aria-autocomplete="list"
          aria-label={t(CM.placeholder)}
          // Before the dialog's close button, which would otherwise take focus.
          autoFocus
          placeholder={t(CM.placeholder)}
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
            list.current?.scrollTo?.({ top: 0 });
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              move(1);
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              move(-1);
            } else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              choose(current);
            }
          }}
          className="h-11 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
        />
      </div>
      {/* A fixed height: the dialog does not jump while the list shrinks under the search. */}
      <div
        ref={list}
        id={`${id}-list`}
        role="listbox"
        aria-label={t(CM.title)}
        className="h-[min(22rem,50dvh)] overflow-y-auto p-4"
      >
        {shown.length === 0 ? (
          <p className="px-2 py-8 text-center text-sm text-muted-foreground">
            {t(CM.empty, { query: query.trim() })}
          </p>
        ) : (
          groups.map((g, gi) => (
            <div
              key={`${gi}-${g.name}`}
              role="group"
              aria-labelledby={`${id}-group-${gi}`}
              className="mb-2 last:mb-0"
            >
              <div
                id={`${id}-group-${gi}`}
                className="ui-label px-2 pt-2 pb-1.5"
                aria-hidden="true"
              >
                {g.name}
              </div>
              {g.items.map(({ option: o, index }) => {
                const Icon = o.icon;
                return (
                  <div
                    key={o.id}
                    id={optionId(index)}
                    role="option"
                    aria-selected={index === at}
                    data-active={index === at || undefined}
                    // Focus stays in the search box.
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => choose(o)}
                    onMouseMove={() => {
                      if (index !== at) setActive(index);
                    }}
                    className="flex cursor-default items-center gap-2.5 rounded-sm px-2 py-2 text-sm data-[active]:bg-muted data-[active]:text-foreground"
                  >
                    <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <span className="min-w-0 truncate">
                      <bdi>{o.label}</bdi>
                    </span>
                    {o.hint ? (
                      <span
                        className={cn(
                          "min-w-0 shrink truncate text-xs text-muted-foreground",
                          o.hintCode && "font-mono",
                        )}
                      >
                        {o.hint}
                      </span>
                    ) : null}
                    {o.current ? (
                      <span className="ms-auto shrink-0 text-xs text-muted-foreground">
                        {t(CM.current)}
                      </span>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ))
        )}
      </div>
      <div
        className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t px-6 py-3 text-xs text-muted-foreground max-lg:hidden"
        aria-hidden="true"
      >
        <Hint keys="↑ ↓">{t(CM.move)}</Hint>
        <Hint keys="↵">{t(CM.choose)}</Hint>
        <Hint keys="Esc">{t(CM.close)}</Hint>
      </div>
    </div>
  );
}

function Hint({ keys, children }: { keys: string; children: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <kbd className="rounded-sm border bg-muted px-1 font-mono text-[0.6875rem]">{keys}</kbd>
      {children}
    </span>
  );
}

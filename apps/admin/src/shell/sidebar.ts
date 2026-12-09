/**
 * Whether the sidebar's section navigation (the wide list beside the rail) is collapsed, at desktop
 * width. One state for the whole admin, outside React, so the shell's toggle and a screen that
 * needs the room (the site and app editors) read and set the same thing without a provider.
 *
 * Until the person chooses, it follows the window: expanded from 1280px, collapsed below. A choice
 * is kept in this browser (`odeon.admin.sidebar`) and wins from then on. Below desktop width
 * (1024px) the sidebar is a drawer and this state changes nothing.
 */
import { useSyncExternalStore } from "react";

const KEY = "odeon.admin.sidebar";
/** From this width the section navigation is open unless the person closed it. */
const ROOMY = "(min-width: 1280px)";

type Choice = "collapsed" | "expanded";

function readChoice(): Choice | null {
  try {
    const v = localStorage.getItem(KEY);
    return v === "collapsed" || v === "expanded" ? v : null;
  } catch {
    return null;
  }
}

const media = () => (typeof window === "undefined" ? undefined : window.matchMedia?.(ROOMY));

/** What applies now: the kept choice, one made for this visit only, or the window's width. */
let choice: Choice | null = readChoice();
const listeners = new Set<() => void>();

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  const m = media();
  m?.addEventListener?.("change", onChange);
  return () => {
    listeners.delete(onChange);
    m?.removeEventListener?.("change", onChange);
  };
}

/** Whether the section navigation is collapsed. Outside a component; `useSidebarCollapsed` in one. */
export function isSidebarCollapsed(): boolean {
  // Without `matchMedia` (tests) the window counts as roomy.
  return choice ? choice === "collapsed" : media()?.matches === false;
}

/**
 * Collapses or expands the section navigation. `remember: false` changes it for this visit without
 * replacing the person's kept choice: for a screen that collapses it on its own to make room.
 */
export function setSidebarCollapsed(collapsed: boolean, { remember = true } = {}): void {
  choice = collapsed ? "collapsed" : "expanded";
  if (remember) {
    try {
      localStorage.setItem(KEY, choice);
    } catch {
      // Without storage the choice lasts until the page is reloaded.
    }
  }
  for (const l of listeners) l();
}

/**
 * `const [collapsed, setCollapsed] = useSidebarCollapsed()`: the state above, and
 * `setSidebarCollapsed` to change it. `setCollapsed` is the same function on every render.
 */
export function useSidebarCollapsed(): readonly [
  collapsed: boolean,
  setCollapsed: typeof setSidebarCollapsed,
] {
  const collapsed = useSyncExternalStore(subscribe, isSidebarCollapsed, () => false);
  return [collapsed, setSidebarCollapsed] as const;
}

/** Whether a media query matches, kept up to date. `fallback` applies without `matchMedia`. */
export function useMediaQuery(query: string, fallback = false): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const m = window.matchMedia?.(query);
      m?.addEventListener?.("change", onChange);
      return () => m?.removeEventListener?.("change", onChange);
    },
    () => window.matchMedia?.(query)?.matches ?? fallback,
    () => fallback,
  );
}

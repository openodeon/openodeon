import { createContext, useContext, type ReactNode } from "react";

/**
 * The few texts the components need of their own (screen reader labels, empty results, drag and
 * drop announcements). The package holds no user-facing string: the app passes them translated.
 */
export interface UiStrings {
  close: string;
  loading: string;
  noResults: string;
  dragHandle: string;
  moveUp: string;
  moveDown: string;
  dragInstructions: string;
  dragStart: (position: number, total: number) => string;
  dragOver: (position: number, total: number) => string;
  dragEnd: (position: number, total: number) => string;
  dragCancel: () => string;
}

// Symbols only, shown when no provider is mounted (component tests).
const fallback: UiStrings = {
  close: "×",
  loading: "…",
  noResults: "∅",
  dragHandle: "⋮⋮",
  moveUp: "↑",
  moveDown: "↓",
  dragInstructions: "",
  dragStart: (p, t) => `${p}/${t}`,
  dragOver: (p, t) => `${p}/${t}`,
  dragEnd: (p, t) => `${p}/${t}`,
  dragCancel: () => "",
};

const Ctx = createContext<UiStrings>(fallback);

export function UiStringsProvider({
  strings,
  children,
}: {
  strings: UiStrings;
  children: ReactNode;
}) {
  return <Ctx.Provider value={strings}>{children}</Ctx.Provider>;
}

export function useUiStrings(): UiStrings {
  return useContext(Ctx);
}

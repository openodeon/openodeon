/**
 * What the phone preview keeps while the organizer moves between the app screens: the screen it shows
 * outside the screens editor (a tab tapped in the phone on the navigation or theme screen). The locale and the moment are the block
 * editor's (`editor/state.tsx`).
 */
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";

/** A screen of the app, or the list of the More tab. */
export type PhoneView = { screenId: string } | { more: true };

interface PhoneState {
  /** What the phone shows outside the screens editor; null: the home screen. */
  view: PhoneView | null;
  setView(v: PhoneView | null): void;
}

const Ctx = createContext<PhoneState | null>(null);

export function PhoneStateProvider({ children }: { children: ReactNode }) {
  const [view, setView] = useState<PhoneView | null>(null);
  const value = useMemo(() => ({ view, setView }), [view]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function usePhoneState(): PhoneState {
  const s = useContext(Ctx);
  if (!s) throw new Error("usePhoneState outside the app screens");
  return s;
}

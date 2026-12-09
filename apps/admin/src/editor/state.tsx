/**
 * What the site screens share besides the draft: the selection (outline, inspector and preview),
 * the content locale (the preview's and the inspector's), and the preview's
 * moment and device. One store per site layout, so leaving the page editor for the theme keeps
 * them.
 */
import type { PreviewTarget } from "@openodeon/renderer-web/preview-messages";
import {
  createContext,
  useCallback,
  useContext,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { MomentChoice } from "./preview/engine.ts";

/** What is selected: a block, the header or the footer, the page itself, or nothing. */
export type Selection = PreviewTarget | { page: true } | null;

export const DEVICES = { desktop: 1280, tablet: 768, phone: 390 } as const;
export type Device = keyof typeof DEVICES;
/** A device the organizer picked, or `auto`: the widest one the pane shows legibly. */
export type DeviceChoice = Device | "auto";

/** The smallest scale a device frame is shown at before `auto` picks a narrower device. */
export const MIN_DEVICE_SCALE = 0.45;

/**
 * The device `auto` shows in a pane this wide: the widest whose frame keeps at least
 * `MIN_DEVICE_SCALE`, else the phone. An unmeasured pane (0) shows the desktop.
 */
export function fitDevice(paneWidth: number): Device {
  if (!paneWidth) return "desktop";
  const order: Device[] = ["desktop", "tablet", "phone"];
  return order.find((d) => paneWidth / DEVICES[d] >= MIN_DEVICE_SCALE) ?? "phone";
}

export interface EditorState {
  selection: Selection;
  /** The locale compiled, the feeds read and the inspector edits. */
  locale: string;
  moment: MomentChoice;
  device: DeviceChoice;
}

export class EditorStateStore {
  private state: EditorState;
  private readonly listeners = new Set<() => void>();

  constructor(initial: EditorState) {
    this.state = initial;
  }

  get = (): EditorState => this.state;

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  set(patch: Partial<EditorState>): void {
    const next = { ...this.state, ...patch };
    if (
      next.locale === this.state.locale &&
      next.moment === this.state.moment &&
      next.device === this.state.device &&
      sameSelection(next.selection, this.state.selection)
    )
      return;
    this.state = next;
    for (const l of this.listeners) l();
  }
}

export function sameSelection(a: Selection, b: Selection): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if ("page" in a || "page" in b) return "page" in a && "page" in b;
  return a.blockId === b.blockId && a.region === b.region;
}

const Ctx = createContext<EditorStateStore | null>(null);

export function EditorStateProvider({
  defaultLocale,
  children,
}: {
  defaultLocale: string;
  children: ReactNode;
}) {
  const [store] = useState(
    () =>
      new EditorStateStore({
        selection: null,
        locale: defaultLocale,
        moment: "auto",
        device: "auto",
      }),
  );
  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}

export function useEditorStateStore(): EditorStateStore {
  const s = useContext(Ctx);
  if (!s) throw new Error("useEditorStateStore outside the site screens");
  return s;
}

function useEditorValue<T>(pick: (s: EditorState) => T): T {
  const store = useEditorStateStore();
  return useSyncExternalStore(store.subscribe, () => pick(store.get()));
}

/** The selection shared by the outline, the inspector and the preview, and its setter. */
export function useSelection(): [Selection, (s: Selection) => void] {
  const store = useEditorStateStore();
  const selection = useEditorValue((s) => s.selection);
  return [selection, useCallback((s: Selection) => store.set({ selection: s }), [store])];
}

/** The content locale: the preview's and the inspector's. */
export function useContentLocale(): [string, (locale: string) => void] {
  const store = useEditorStateStore();
  const locale = useEditorValue((s) => s.locale);
  return [locale, useCallback((l: string) => store.set({ locale: l }), [store])];
}

/** The preview's moment and device (`auto` until the organizer picks one). */
export function usePreviewControls(): {
  moment: MomentChoice;
  device: DeviceChoice;
  setMoment(m: MomentChoice): void;
  setDevice(d: DeviceChoice): void;
} {
  const store = useEditorStateStore();
  const moment = useEditorValue((s) => s.moment);
  const device = useEditorValue((s) => s.device);
  return {
    moment,
    device,
    setMoment: useCallback((m: MomentChoice) => store.set({ moment: m }), [store]),
    setDevice: useCallback((d: DeviceChoice) => store.set({ device: d }), [store]),
  };
}

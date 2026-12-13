/**
 * The editor's side of the preview frame: when to render and what to post.
 *
 * - At most one render per animation frame and per 80 ms, always of the latest state.
 * - One render in flight at a time: the next waits for `odeon:rendered`, or 500 ms.
 * - HTML equal to the last one posted to this frame is not posted. Acknowledgements of older ids
 *   are ignored.
 * - The frame is sandboxed with an opaque origin: messages are posted with target `*` and taken
 *   only from the frame's own window.
 * - The frame element loads once. A second `load` means the document navigated: the pane replaces
 *   the element (`onReplace`) and this posts again into the new one. So does `odeon:render-error`,
 *   once; a second one in a row is reported (`onFrameError`).
 */
import {
  PREVIEW_ESCAPE,
  PREVIEW_OPEN,
  PREVIEW_READY,
  PREVIEW_RENDER,
  PREVIEW_RENDER_ERROR,
  PREVIEW_RENDERED,
  PREVIEW_REVEAL,
  PREVIEW_SCROLL,
  PREVIEW_SELECT,
  type PreviewTarget,
} from "@openodeon/renderer-web/preview-messages";

export const THROTTLE_MS = 80;
export const ACK_TIMEOUT_MS = 500;

export interface LivePreviewOptions {
  /** Renders the latest state; null when there is nothing to show yet. */
  render(): Promise<string | null>;
  /** A click in a block, the header or the footer. */
  onSelect?(target: PreviewTarget): void;
  /** A link to a path of the site was followed in the frame. */
  onOpen?(path: string, query: string): void;
  /** Escape that nothing in the page used. */
  onEscape?(): void;
  /** How far the app screen in the frame is scrolled, in CSS pixels. */
  onScroll?(y: number): void;
  /** The frame must be replaced by a fresh element (it navigated, or its morph threw once). */
  onReplace(): void;
  /** The morph threw twice in a row. */
  onFrameError?(message: string): void;
  /** A render was posted, or acknowledged. */
  onBusy?(busy: boolean): void;
  /** The render threw (a compile failure is the caller's to handle inside `render`). */
  onRenderError?(error: unknown): void;
  /** Timers, replaced in tests. */
  now?: () => number;
  frame?: (fn: () => void) => void;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
}

export class LivePreview {
  private element: HTMLIFrameElement | null = null;
  private loads = 0;
  private ready = false;
  private dirty = true;
  private queued = false;
  private lastRun = -Infinity;
  private seq = 0;
  private inFlight: { id: number; timer: unknown } | null = null;
  private lastHtml: string | null = null;
  private failures = 0;
  private running = false;
  private disposed = false;
  private readonly now: () => number;
  private readonly frame: (fn: () => void) => void;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (t: unknown) => void;

  private readonly o: LivePreviewOptions;

  constructor(o: LivePreviewOptions) {
    this.o = o;
    this.now = o.now ?? (() => performance.now());
    this.frame = o.frame ?? ((fn) => requestAnimationFrame(() => fn()));
    this.setTimer = o.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = o.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
  }

  /** Takes a new frame element: listens to its loads and its messages. */
  attach(element: HTMLIFrameElement): void {
    if (this.element === element) return;
    this.detachElement();
    this.element = element;
    this.loads = 0;
    this.ready = false;
    this.lastHtml = null;
    element.addEventListener("load", this.onLoad);
    element.ownerDocument.defaultView?.addEventListener("message", this.onMessage);
  }

  /** Something the preview shows changed. */
  invalidate(): void {
    this.dirty = true;
    this.schedule();
  }

  /** Scrolls the frame to a block or a region and outlines it; null clears the outline. */
  reveal(target: PreviewTarget | null): void {
    this.post({ type: PREVIEW_REVEAL, ...target });
  }

  dispose(): void {
    this.disposed = true;
    this.detachElement();
  }

  private detachElement() {
    if (!this.element) return;
    this.element.removeEventListener("load", this.onLoad);
    this.element.ownerDocument.defaultView?.removeEventListener("message", this.onMessage);
    this.element = null;
    this.ready = false;
    this.settle();
  }

  private readonly onLoad = () => {
    this.loads++;
    // The document navigated (it never should): start again in a fresh element.
    if (this.loads > 1) this.o.onReplace();
  };

  private readonly onMessage = (event: MessageEvent) => {
    if (!this.element || event.source !== this.element.contentWindow) return;
    const data = event.data as { type?: unknown; id?: unknown } & Record<string, unknown>;
    switch (data?.type) {
      case PREVIEW_READY:
        this.ready = true;
        this.lastHtml = null;
        this.invalidate();
        return;
      case PREVIEW_RENDERED:
        if (data.id === this.inFlight?.id) {
          this.failures = 0;
          this.settle();
        }
        return;
      case PREVIEW_RENDER_ERROR:
        if (data.id !== this.inFlight?.id) return;
        this.settle();
        this.failures++;
        if (this.failures >= 2) {
          this.failures = 0;
          this.o.onFrameError?.(typeof data.message === "string" ? data.message : "");
        } else {
          this.dirty = true;
          this.o.onReplace();
        }
        return;
      case PREVIEW_SELECT:
        if (typeof data.blockId === "string") this.o.onSelect?.({ blockId: data.blockId });
        else if (data.region === "header" || data.region === "footer")
          this.o.onSelect?.({ region: data.region });
        return;
      case PREVIEW_OPEN:
        if (typeof data.path === "string")
          this.o.onOpen?.(data.path, typeof data.query === "string" ? data.query : "");
        return;
      case PREVIEW_ESCAPE:
        this.o.onEscape?.();
        return;
      case PREVIEW_SCROLL:
        if (typeof data.y === "number") this.o.onScroll?.(data.y);
        return;
    }
  };

  private post(message: Record<string, unknown>) {
    if (!this.ready) return false;
    const target = this.element?.contentWindow;
    if (!target) return false;
    // The frame's origin is opaque and has no name to target.
    target.postMessage(message, "*");
    return true;
  }

  private settle() {
    if (!this.inFlight) return;
    this.clearTimer(this.inFlight.timer);
    this.inFlight = null;
    this.o.onBusy?.(false);
    if (this.dirty) this.schedule();
  }

  private schedule() {
    if (this.queued || this.inFlight || this.running || !this.ready || this.disposed) return;
    this.queued = true;
    const wait = Math.max(0, this.lastRun + THROTTLE_MS - this.now());
    this.setTimer(() => this.frame(() => void this.run()), wait);
  }

  private async run() {
    this.queued = false;
    if (!this.ready || this.inFlight || this.disposed) return;
    this.dirty = false;
    this.lastRun = this.now();
    this.running = true;
    let html: string | null = null;
    try {
      html = await this.o.render();
    } catch (error) {
      this.o.onRenderError?.(error);
    } finally {
      this.running = false;
    }
    if (html !== null && html !== this.lastHtml) {
      const id = ++this.seq;
      if (this.post({ type: PREVIEW_RENDER, id, html })) {
        this.lastHtml = html;
        this.inFlight = { id, timer: this.setTimer(() => this.settle(), ACK_TIMEOUT_MS) };
        this.o.onBusy?.(true);
        return;
      }
    }
    if (this.dirty) this.schedule();
  }
}

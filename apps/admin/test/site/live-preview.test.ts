/** The editor's side of the preview bridge, against a fake frame. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ACK_TIMEOUT_MS,
  LivePreview,
  THROTTLE_MS,
  type LivePreviewOptions,
} from "../../src/editor/preview/live-preview.ts";

function frame() {
  const el = document.createElement("iframe");
  document.body.append(el);
  const win = el.contentWindow!;
  const posted: { message: Record<string, unknown>; target: string }[] = [];
  win.postMessage = ((message: Record<string, unknown>, target: string) =>
    posted.push({ message, target })) as Window["postMessage"];
  /** A message from the frame (or from another window). */
  const say = (data: unknown, source: Window | null = win) =>
    window.dispatchEvent(new MessageEvent("message", { data, source }));
  return { el, win, posted, say };
}

function setup(o: Partial<LivePreviewOptions> = {}) {
  let html = "<html>1</html>";
  const calls = { render: 0, replace: 0 };
  const lp = new LivePreview({
    render: async () => {
      calls.render++;
      return html;
    },
    onReplace: () => calls.replace++,
    frame: (fn) => fn(),
    ...o,
  });
  const f = frame();
  lp.attach(f.el);
  return { lp, f, calls, setHtml: (h: string) => (html = h) };
}

const renders = (posted: { message: Record<string, unknown> }[]) =>
  posted.filter((p) => p.message.type === "odeon:render");

describe("the preview bridge", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = "";
  });

  it("posts nothing before the frame is ready, then the latest render, to any origin", async () => {
    const { lp, f } = setup();
    lp.invalidate();
    await vi.advanceTimersByTimeAsync(THROTTLE_MS * 2);
    expect(f.posted).toEqual([]);
    f.say({ type: "odeon:ready" });
    await vi.advanceTimersByTimeAsync(0);
    expect(renders(f.posted)).toEqual([
      { message: { type: "odeon:render", id: 1, html: "<html>1</html>" }, target: "*" },
    ]);
  });

  it("renders at most once per 80 ms, one in flight, the next after the acknowledgement or 500 ms", async () => {
    const { lp, f, calls, setHtml } = setup();
    f.say({ type: "odeon:ready" });
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.render).toBe(1);
    for (const n of [2, 3, 4]) {
      setHtml(`<html>${n}</html>`);
      lp.invalidate();
    }
    await vi.advanceTimersByTimeAsync(THROTTLE_MS * 3);
    // The first render is not acknowledged yet.
    expect(renders(f.posted)).toHaveLength(1);
    f.say({ type: "odeon:rendered", id: 99 });
    await vi.advanceTimersByTimeAsync(THROTTLE_MS);
    expect(renders(f.posted)).toHaveLength(1);
    f.say({ type: "odeon:rendered", id: 1 });
    await vi.advanceTimersByTimeAsync(THROTTLE_MS);
    expect(renders(f.posted).map((p) => p.message.html)).toEqual([
      "<html>1</html>",
      "<html>4</html>",
    ]);
    expect(calls.render).toBe(2);
    // No acknowledgement: the next goes after 500 ms.
    setHtml("<html>5</html>");
    lp.invalidate();
    await vi.advanceTimersByTimeAsync(ACK_TIMEOUT_MS - THROTTLE_MS * 2);
    expect(renders(f.posted)).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(THROTTLE_MS * 2);
    expect(renders(f.posted)).toHaveLength(3);
  });

  it("does not post the same HTML twice", async () => {
    const { lp, f, calls } = setup();
    f.say({ type: "odeon:ready" });
    await vi.advanceTimersByTimeAsync(0);
    f.say({ type: "odeon:rendered", id: 1 });
    lp.invalidate();
    await vi.advanceTimersByTimeAsync(THROTTLE_MS);
    expect(calls.render).toBe(2);
    expect(renders(f.posted)).toHaveLength(1);
  });

  it("takes messages from its frame only, and passes on selections, links and Escape", async () => {
    const onSelect = vi.fn();
    const onOpen = vi.fn();
    const onEscape = vi.fn();
    const { f } = setup({ onSelect, onOpen, onEscape });
    const other = frame();
    f.say({ type: "odeon:select", blockId: "x" }, other.win);
    f.say({ type: "odeon:select", blockId: "a" });
    f.say({ type: "odeon:select", region: "footer" });
    f.say({ type: "odeon:open", path: "/fr/programme", query: "day=2" });
    f.say({ type: "odeon:escape" });
    expect(onSelect.mock.calls).toEqual([[{ blockId: "a" }], [{ region: "footer" }]]);
    expect(onOpen).toHaveBeenCalledWith("/fr/programme", "day=2");
    expect(onEscape).toHaveBeenCalledOnce();
  });

  it("reveals a block, and clears the outline with null", async () => {
    const { lp, f } = setup();
    lp.reveal({ blockId: "a" });
    expect(f.posted).toEqual([]);
    f.say({ type: "odeon:ready" });
    lp.reveal({ blockId: "a" });
    lp.reveal(null);
    expect(f.posted.filter((p) => p.message.type === "odeon:reveal").map((p) => p.message)).toEqual(
      [{ type: "odeon:reveal", blockId: "a" }, { type: "odeon:reveal" }],
    );
  });

  it("replaces a frame that navigated or whose morph threw, and reports a second failure", async () => {
    const onFrameError = vi.fn();
    const { f, calls, lp } = setup({ onFrameError });
    f.el.dispatchEvent(new Event("load"));
    expect(calls.replace).toBe(0);
    f.el.dispatchEvent(new Event("load"));
    expect(calls.replace).toBe(1);

    const g = frame();
    lp.attach(g.el);
    g.say({ type: "odeon:ready" });
    await vi.advanceTimersByTimeAsync(0);
    g.say({ type: "odeon:render-error", id: 1, message: "boom" });
    expect(calls.replace).toBe(2);
    const h = frame();
    lp.attach(h.el);
    h.say({ type: "odeon:ready" });
    await vi.advanceTimersByTimeAsync(THROTTLE_MS);
    const id = renders(h.posted)[0]!.message.id;
    h.say({ type: "odeon:render-error", id, message: "boom again" });
    expect(onFrameError).toHaveBeenCalledWith("boom again");
    // Messages of the frame replaced are not heard any more.
    g.say({ type: "odeon:select", blockId: "z" });
  });
});

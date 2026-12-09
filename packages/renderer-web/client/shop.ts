/**
 * The ticket shop of the tickets block: `[data-odeon-shop="{provider}"]` around the
 * provider's checkout in an `<iframe>`. No script of a provider runs on the page, so the runtime
 * speaks the part of each one's protocol a checkout needs, in its place:
 *
 * - Notikumi's checkout runs the iframe-resizer child. It answers our init message with its
 *   size, and asks to be scrolled into view between steps.
 * - Weezevent's module posts `{ type, payload }` messages (resize, scroll, a redirect for
 *   payment, and questions that expect an answer), or `weezuniq{id}-{height}` strings (the older
 *   module). After payment the buyer comes back with `#weez_…` fragments, which go to the frame.
 *
 * A message counts only when it comes from a shop's own frame and from its provider's origin.
 * Nothing about the page is passed on but its origin and path, which Weezevent asks for. Without
 * the runtime the frame keeps its first height and scrolls.
 *
 * Neither provider documents these messages as an interface, and they can change. The tests pin
 * what is sent and accepted; nothing here has run against a live checkout. A change on a
 * provider's side shows as a frame that stops resizing, with the link under it still working.
 */
import { all, documentOf, motionAllowed, once, type Root } from "./dom.ts";
import { SHOP_ATTR, SHOP_FRAME } from "./hooks.ts";

export const NOTIKUMI_ORIGIN = "https://checkout.notikumi.com";
const SIZER = "[iFrameSizer]";
const MIN_HEIGHT = 300;
const MAX_HEIGHT = 20_000;

/** The iframe-resizer 4 init message: an id, then the parent's settings (the library's defaults). */
export function resizerInit(id: string): string {
  return `${SIZER}${id}:8:false:false:32:true:true:null:bodyOffset:null:null:0:false:parent:scroll:true`;
}

const SIZE_TYPES = new Set([
  "init",
  "autoResize",
  "interval",
  "mutationObserver",
  "resizeObserver",
  "resize",
  "resizeParent",
  "size",
  "reset",
  "resetPage",
]);

const clamp = (height: number) => Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.ceil(height)));

/** The height an iframe-resizer size message names, or null for any other message. */
export function resizerHeight(data: unknown): number | null {
  if (typeof data !== "string" || !data.startsWith(SIZER)) return null;
  const [, height, , type] = data.slice(SIZER.length).split(":");
  const h = Number.parseFloat(height ?? "");
  return type && SIZE_TYPES.has(type) && Number.isFinite(h) ? clamp(h) : null;
}

export const isWeezeventOrigin = (origin: string): boolean =>
  /^https:\/\/(?:[a-z0-9-]+\.)*weezevent\.com$/.test(origin);

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const providerOf = (frame: Element) => frame.closest(`[${SHOP_ATTR}]`)?.getAttribute(SHOP_ATTR);

const sized = new WeakSet<Element>();

function resize(frame: HTMLIFrameElement, height: number): void {
  frame.style.blockSize = `${clamp(height)}px`;
  sized.add(frame);
}

/** Notikumi's checkout may start its sizer after the frame loaded: say hello until it answers. */
function hello(frame: HTMLIFrameElement): void {
  if (providerOf(frame) !== "notikumi") return;
  for (const ms of [0, 1000, 3000]) {
    setTimeout(() => {
      if (!sized.has(frame))
        frame.contentWindow?.postMessage(resizerInit("odeon"), NOTIKUMI_ORIGIN);
    }, ms);
  }
}

function onMessage(doc: Document, event: MessageEvent): void {
  const win = doc.defaultView;
  if (!win || !event.source) return;
  const frame = all<HTMLIFrameElement>(doc, SHOP_FRAME).find(
    (f) => f.contentWindow === event.source,
  );
  if (!frame) return;
  const provider = providerOf(frame);
  const data = event.data as unknown;
  const behavior = motionAllowed(doc) ? "smooth" : "auto";
  const scrollTo = (offset: number) =>
    win.scrollTo({ top: win.scrollY + frame.getBoundingClientRect().top + offset, behavior });

  if (provider === "notikumi" && event.origin === NOTIKUMI_ORIGIN) {
    const height = resizerHeight(data);
    if (height !== null) resize(frame, height);
    else if (isRecord(data) && data.task === "___scroll_to_ntk_iframe")
      frame.scrollIntoView({ block: "start", behavior });
    return;
  }

  if (provider !== "weezevent" || !isWeezeventOrigin(event.origin)) return;
  if (typeof data === "string") {
    const [id, value] = data.split("-");
    if (data.startsWith("SCROLLIFRAME")) frame.scrollIntoView({ block: "start" });
    else if (data.startsWith("SCROLLFORM")) scrollTo(Number.parseFloat(value ?? "0") || 0);
    else if (id?.startsWith("weezuniq") && value) {
      const h = Number.parseFloat(value);
      if (Number.isFinite(h)) resize(frame, h);
    }
    return;
  }
  if (!isRecord(data)) return;
  const payload = isRecord(data.payload) ? data.payload : {};
  const reply = (message: Record<string, unknown>) =>
    frame.contentWindow?.postMessage(message, event.origin);
  switch (data.type) {
    case "resize":
      if (typeof payload.height === "number") resize(frame, payload.height);
      break;
    case "scroll":
      if (typeof payload.top === "number") scrollTo(payload.top);
      break;
    case "redirect":
      // The checkout leaves the page for payment, only ever to an https address.
      if (typeof payload.url === "string" && /^https:\/\//i.test(payload.url))
        win.location.assign(payload.url);
      break;
    case "parent-url":
      if (data.id)
        reply({
          id: data.id,
          origin: "parent-url",
          type: "piglet",
          payload: { parentUrl: win.location.origin + win.location.pathname },
        });
      break;
    case "piglet-info":
      if (data.id)
        reply({
          id: data.id,
          type: "piglet",
          payload: {
            version: "openodeon",
            features: ["redirect", "resize", "parent-url", "scroll"],
          },
        });
      break;
  }
}

export function enhance(root: Root): void {
  const doc = documentOf(root);
  const frames = all<HTMLIFrameElement>(doc, SHOP_FRAME);
  if (!frames.length) return;
  const win = doc.defaultView;
  if (win && once("shop", doc)) {
    win.addEventListener("message", (event) => onMessage(doc, event));
    // `load` does not bubble: caught on its way down.
    doc.addEventListener(
      "load",
      (event) => {
        const frame = event.target as Element | null;
        if (frame?.matches?.(SHOP_FRAME)) hello(frame as HTMLIFrameElement);
      },
      true,
    );
  }
  // Back from Weezevent's payment page: its state is in the address, and the module reads it.
  const back = (win?.location.hash ?? "").split("#").filter((part) => part.startsWith("weez_"));
  for (const frame of frames) {
    if (!once("shop-frame", frame)) continue;
    if (back.length && providerOf(frame) === "weezevent")
      frame.src = `${frame.src.split("#")[0]}#${back.join("#")}`;
    // A frame that loaded before the runtime ran gets its hello now.
    hello(frame);
  }
}

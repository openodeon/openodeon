/**
 * The messages between the site editor and its preview frame. All are `{ type, ... }`.
 * This module touches no DOM, so the admin imports it as `@openodeon/renderer-web/preview-messages`
 * and the frame's bundle (`client/bridge.ts`) shares it.
 *
 * | Type | Direction | Fields |
 * |---|---|---|
 * | `odeon:ready` | frame to editor | |
 * | `odeon:render` | editor to frame | `id`, `html` |
 * | `odeon:rendered` | frame to editor | `id` |
 * | `odeon:render-error` | frame to editor | `id`, `message` |
 * | `odeon:reveal` | editor to frame | `blockId` or `region`, or neither to clear the outline |
 * | `odeon:select` | frame to editor | `blockId` or `region` |
 * | `odeon:open` | frame to editor | `path`, `query` |
 * | `odeon:escape` | frame to editor | |
 * | `odeon:scroll` | frame to editor | `y` |
 *
 * The frame is sandboxed without `allow-same-origin`, so its origin is opaque: the editor posts
 * with target `*` and accepts messages only from the frame's `contentWindow`. The frame accepts
 * messages only from `window.parent`.
 */
export const PREVIEW_READY = "odeon:ready";
export const PREVIEW_RENDER = "odeon:render";
export const PREVIEW_RENDERED = "odeon:rendered";
export const PREVIEW_RENDER_ERROR = "odeon:render-error";
export const PREVIEW_REVEAL = "odeon:reveal";
export const PREVIEW_SELECT = "odeon:select";
export const PREVIEW_OPEN = "odeon:open";
export const PREVIEW_ESCAPE = "odeon:escape";
export const PREVIEW_SCROLL = "odeon:scroll";

/**
 * The path of a screen in the app's phone frame: `/screens/<id>`. A link to one is an
 * `odeon:open` of that path, with the picks of the screen (a schedule's day) in the query.
 */
export const APP_SCREEN_PATH = "/screens/";

export const PREVIEW_REGIONS = ["header", "footer"] as const;
export type PreviewRegion = (typeof PREVIEW_REGIONS)[number];

/** A block by its id in the page, or a part of the chrome. */
export type PreviewTarget =
  | { blockId: string; region?: undefined }
  | { region: PreviewRegion; blockId?: undefined };

/** The bridge listens. Sent once, when the frame's script has run. */
export interface PreviewReadyMessage {
  type: typeof PREVIEW_READY;
}
/** Morph the frame's document to this one. `html` is a whole document, `id` the editor's number for it. */
export interface PreviewRenderMessage {
  type: typeof PREVIEW_RENDER;
  id: number;
  html: string;
}
/** The frame shows the document of render `id`. */
export interface PreviewRenderedMessage {
  type: typeof PREVIEW_RENDERED;
  id: number;
}
/** Render `id` could not be applied. The frame is as it was, or partly updated. */
export interface PreviewRenderErrorMessage {
  type: typeof PREVIEW_RENDER_ERROR;
  id: number;
  message: string;
}
/** Scroll to a block or a region and outline it. With neither, the outline goes. */
export type PreviewRevealMessage = { type: typeof PREVIEW_REVEAL } & (
  | PreviewTarget
  | { blockId?: undefined; region?: undefined }
);
/** A click inside a block, the header or the footer. */
export type PreviewSelectMessage = { type: typeof PREVIEW_SELECT } & PreviewTarget;
/**
 * A link to a path of the site was followed. `path` is the link's path as the renderer wrote it
 * (preview base and locale prefix included), `query` its query string without the `?`.
 */
export interface PreviewOpenMessage {
  type: typeof PREVIEW_OPEN;
  path: string;
  query: string;
}
/** Escape was pressed and nothing in the page used it. */
export interface PreviewEscapeMessage {
  type: typeof PREVIEW_ESCAPE;
}

/**
 * How far an app screen is scrolled, in CSS pixels: sent when the frame's document is one
 * (`data-app-screen`), on each scroll and after each render. The phone's title bar reads it.
 */
export interface PreviewScrollMessage {
  type: typeof PREVIEW_SCROLL;
  y: number;
}

export type PreviewEditorMessage = PreviewRenderMessage | PreviewRevealMessage;
export type PreviewFrameMessage =
  | PreviewReadyMessage
  | PreviewRenderedMessage
  | PreviewRenderErrorMessage
  | PreviewSelectMessage
  | PreviewOpenMessage
  | PreviewEscapeMessage
  | PreviewScrollMessage;

const record = (data: unknown): Record<string, unknown> | null =>
  typeof data === "object" && data !== null ? (data as Record<string, unknown>) : null;

const isRegion = (value: unknown): value is PreviewRegion =>
  PREVIEW_REGIONS.includes(value as PreviewRegion);

const isTarget = (m: Record<string, unknown>): boolean =>
  typeof m.blockId === "string"
    ? m.region === undefined
    : m.blockId === undefined && isRegion(m.region);

export function isPreviewRenderMessage(data: unknown): data is PreviewRenderMessage {
  const m = record(data);
  return m?.type === PREVIEW_RENDER && typeof m.html === "string" && typeof m.id === "number";
}

export function isPreviewRevealMessage(data: unknown): data is PreviewRevealMessage {
  const m = record(data);
  if (m?.type !== PREVIEW_REVEAL) return false;
  return (m.blockId === undefined && m.region === undefined) || isTarget(m);
}

/** Whether `data` is a well-formed message of the frame. The editor checks the source besides. */
export function isPreviewFrameMessage(data: unknown): data is PreviewFrameMessage {
  const m = record(data);
  switch (m?.type) {
    case PREVIEW_READY:
    case PREVIEW_ESCAPE:
      return true;
    case PREVIEW_RENDERED:
      return typeof m.id === "number";
    case PREVIEW_RENDER_ERROR:
      return typeof m.id === "number" && typeof m.message === "string";
    case PREVIEW_SELECT:
      return isTarget(m);
    case PREVIEW_OPEN:
      return typeof m.path === "string" && typeof m.query === "string";
    case PREVIEW_SCROLL:
      return typeof m.y === "number";
    default:
      return false;
  }
}

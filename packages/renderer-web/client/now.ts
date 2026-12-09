/**
 * What is on now in a schedule. The server cannot say: a page is cached, and "now"
 * moves. The runtime reads each session's start and end from its `<time>` and marks the ones in
 * progress with `data-odeon-now`. On a timetable it draws a line at the current minute of the
 * ruler (`data-odeon-axis` is the ruler's start, `data-odeon-axis-minutes` its length) and, the
 * first time, brings the line into view. One clock per document, on the minute.
 */
import { all, documentOf, once, type Root } from "./dom.ts";
import {
  AXIS_ATTR,
  AXIS_MINUTES_ATTR,
  CANCELLED_ATTR,
  NOW_ATTR,
  NOW_LINE_CLASS,
  RUNTIME_ATTR,
  SESSION,
  TIME_END_ATTR,
} from "./hooks.ts";

const MINUTE = 60_000;

/** Whether `now` is inside a session: from its start, before its end. One without an end never is. */
export function isNow(start: number, end: number, now: number): boolean {
  return start <= now && now < end;
}

function tick(doc: Document, now: number): void {
  for (const el of all(doc, SESSION)) {
    const time = el.querySelector("time[datetime]");
    const start = Date.parse(time?.getAttribute("datetime") ?? "");
    const end = Date.parse(time?.getAttribute(TIME_END_ATTR) ?? "");
    if (!el.hasAttribute(CANCELLED_ATTR) && isNow(start, end, now)) el.setAttribute(NOW_ATTR, "");
    else el.removeAttribute(NOW_ATTR);
  }
  for (const scroll of all(doc, `[${AXIS_ATTR}]`)) {
    const start = Date.parse(scroll.getAttribute(AXIS_ATTR) ?? "");
    const minutes = Number(scroll.getAttribute(AXIS_MINUTES_ATTR));
    const at = (now - start) / MINUTE;
    let line = scroll.querySelector<HTMLElement>(`:scope > .${NOW_LINE_CLASS}`);
    if (!(at >= 0 && at <= minutes)) {
      line?.remove();
      continue;
    }
    if (!line) {
      line = doc.createElement("div");
      line.className = NOW_LINE_CLASS;
      line.setAttribute(RUNTIME_ATTR, "");
      line.setAttribute("aria-hidden", "true");
      scroll.append(line);
    }
    line.style.setProperty("--m", String(Math.floor(at)));
    if (once("now-scroll", scroll)) {
      // Sideways only, from where the line is drawn.
      const delta =
        line.getBoundingClientRect().left -
        scroll.getBoundingClientRect().left -
        scroll.clientWidth / 2;
      if (Number.isFinite(delta)) scroll.scrollLeft += delta;
    }
  }
}

export function enhance(root: Root, now: () => number = Date.now): void {
  const doc = documentOf(root);
  if (!doc.querySelector(`${SESSION} time[${TIME_END_ATTR}],[${AXIS_ATTR}]`)) return;
  tick(doc, now());
  if (!once("now", doc)) return;
  const wait = () => {
    setTimeout(
      () => {
        tick(doc, now());
        wait();
      },
      MINUTE - (now() % MINUTE) + 50,
    );
  };
  wait();
}

/**
 * The hero's video: `video[data-odeon-video]`, a silent loop behind the hero's text,
 * rendered without `autoplay` and with `preload="none"`, so nothing is fetched and nothing moves
 * until the runtime says so.
 *
 * The runtime plays it for a visitor who did not ask for less: motion is not off (the theme's,
 * or the device's "reduce motion"), the browser does not ask to save data, and the connection is
 * not a slow one. It pauses while the hero is out of view. While it plays the hero carries
 * `data-odeon-playing`, which fades the video in over the photo, and the hero's button pauses and
 * resumes it, as any content that moves for more than five seconds must allow. A visitor who
 * paused it is not overruled when the hero comes back into view.
 */
import { all, closest, documentOf, motionAllowed, once, type Root } from "./dom.ts";
import { PLAYING_ATTR, VIDEO, VIDEO_TOGGLE } from "./hooks.ts";

interface Connection {
  saveData?: boolean;
  effectiveType?: string;
}

/** Whether playing a background video suits this visitor: motion welcome, data not scarce. */
export function videoWelcome(doc: Document): boolean {
  if (!motionAllowed(doc)) return false;
  const connection = (doc.defaultView?.navigator as { connection?: Connection } | undefined)
    ?.connection;
  return !(connection?.saveData === true || /(^|-)2g$/.test(connection?.effectiveType ?? ""));
}

const stopped = new WeakSet<Element>();
const hero = (el: Element) => el.closest("section") ?? el.parentElement;
const toggleOf = (video: Element) => hero(video)?.querySelector<HTMLElement>(VIDEO_TOGGLE) ?? null;

function play(video: HTMLVideoElement): void {
  // Autoplay needs it set as a property: the attribute alone is not enough everywhere.
  video.muted = true;
  // A browser that refuses leaves the photo, which is fine.
  void Promise.resolve(video.play()).catch(() => {});
}

/** Shows the state of a video on its hero and on its button. */
function reflect(video: HTMLVideoElement): void {
  const playing = !video.paused && !video.ended;
  hero(video)?.toggleAttribute(PLAYING_ATTR, playing);
  const button = toggleOf(video);
  if (!button) return;
  // Shown once there is something to pause, and kept to resume it.
  if (playing) button.hidden = false;
  button.setAttribute("aria-pressed", String(!playing));
  const label = button.getAttribute(playing ? "data-pause-label" : "data-play-label");
  if (label) button.setAttribute("aria-label", label);
}

export function enhance(root: Root): void {
  const doc = documentOf(root);
  const videos = all<HTMLVideoElement>(doc, VIDEO);
  if (!videos.length) return;
  if (once("video", doc)) {
    // Media events do not bubble: caught on their way down.
    for (const type of ["playing", "pause", "ended"]) {
      doc.addEventListener(
        type,
        (e) => {
          const video = e.target as Element | null;
          if (video?.matches?.(VIDEO)) reflect(video as HTMLVideoElement);
        },
        true,
      );
    }
    doc.addEventListener("click", (e) => {
      const button = closest(e.target, VIDEO_TOGGLE);
      const video = button ? hero(button)?.querySelector<HTMLVideoElement>(VIDEO) : null;
      if (!video) return;
      if (video.paused) {
        stopped.delete(video);
        play(video);
      } else {
        stopped.add(video);
        video.pause();
      }
    });
  }
  if (!videoWelcome(doc)) return;
  const Observer = doc.defaultView?.IntersectionObserver;
  for (const video of videos) {
    if (!once("video-start", video)) continue;
    if (!Observer) {
      play(video);
      continue;
    }
    new Observer((entries) => {
      const visible = entries.some((entry) => entry.isIntersecting);
      if (visible && !stopped.has(video)) play(video);
      else if (!visible && !video.paused) video.pause();
    }).observe(video);
  }
}

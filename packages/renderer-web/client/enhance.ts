/**
 * The runtime's setup. `enhance` runs on load and again after the preview morph changed the DOM
 * (`odeon:enhance`). Every feature is idempotent: listeners are bound once per document and find
 * their elements when an event fires, and what a feature writes into the page (the banner, the
 * countdown) is written again from the current state.
 */
import { enhance as back, rememberPage } from "./back.ts";
import { enhance as basketLink } from "./basket-link.ts";
import { enhance as carousel } from "./carousel.ts";
import { enhance as countdown } from "./countdown.ts";
import { enhance as days } from "./days.ts";
import { documentOf, once, type Root } from "./dom.ts";
import { enhance as filter } from "./filter.ts";
import { enhance as forms } from "./forms.ts";
import { ENHANCE_EVENT, JS_CLASS } from "./hooks.ts";
import { enhance as languages } from "./languages.ts";
import { enhance as logos } from "./logos.ts";
import { enhance as map } from "./map.ts";
import { enhance as menu } from "./menu.ts";
import { enhance as now } from "./now.ts";
import { enhance as quick } from "./quick.ts";
import { enhance as shop } from "./shop.ts";
import { enhance as stepper } from "./stepper.ts";
import { enhance as video } from "./video.ts";
import { enhance as viewer } from "./viewer.ts";

const FEATURES = [
  menu,
  languages,
  back,
  forms,
  carousel,
  viewer,
  countdown,
  filter,
  quick,
  now,
  days,
  shop,
  video,
  map,
  logos,
  basketLink,
  stepper,
];

export function enhance(root: Root): void {
  for (const feature of FEATURES) {
    try {
      feature(root);
    } catch (error) {
      // One feature failing must not take the others with it. The error is still reported.
      setTimeout(() => {
        throw error;
      });
    }
  }
}

/** Starts the runtime on a document: once, however often it is called. */
export function start(doc: Document): void {
  if (!once("start", doc)) return;
  // CSS keys controls that need JavaScript (the menu button, carousel buttons) off this class.
  doc.documentElement.classList.add(JS_CLASS);
  enhance(doc);
  // After `enhance`: the back link has read the previous page before this one takes its place.
  rememberPage(doc);
  doc.addEventListener(ENHANCE_EVENT, (e) => {
    const root = (e as CustomEvent<{ root?: Root } | null>).detail?.root;
    enhance(root && documentOf(root) === doc ? root : doc);
  });
}

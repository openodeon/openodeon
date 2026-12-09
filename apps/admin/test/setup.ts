import { cleanup, configure } from "@testing-library/react";
import { afterEach } from "vitest";
import { forgetListViews } from "../src/lists/data-list.tsx";

// `findBy` and `waitFor` give up after one second by default, which a render takes on CI's
// runner while every other package's tests run beside it (vitest.config.ts, testTimeout).
configure({ asyncUtilTimeout: 5_000 });

afterEach(() => {
  cleanup();
  forgetListViews();
});

// jsdom lacks these; Radix and the layout read them.
if (!window.matchMedia) {
  window.matchMedia = (q: string) =>
    ({
      matches: false,
      media: q,
      addEventListener() {},
      removeEventListener() {},
      onchange: null,
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
}
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;
Element.prototype.scrollIntoView ??= () => {};
Element.prototype.hasPointerCapture ??= () => false;

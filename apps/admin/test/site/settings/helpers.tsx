/** What the settings screens' tests share. */
import { screen } from "@testing-library/react";
import { act } from "../fakes.tsx";

/** Makes the preview frame ready, as preview.js does, so the pane renders. */
export async function frameReady() {
  const frame = (await screen.findByTitle("Preview of the page")) as HTMLIFrameElement;
  await act(async () => {
    window.dispatchEvent(
      new MessageEvent("message", { data: { type: "odeon:ready" }, source: frame.contentWindow }),
    );
  });
}

// @vitest-environment jsdom
import { expect, it } from "vitest";
import { enhance } from "../enhance.ts";
import { load } from "./page.ts";

const LINKS = `<html><body><ul class="links">
<li><a id="a" href="https://a.example"><img class="link-logo" src="https://img.logo.dev/a.example" alt="">Website</a></li>
<li><a id="b" href="https://b.example"><img class="link-logo" src="https://img.logo.dev/b.example" alt="">Tickets</a></li>
<li><img id="other" src="/_/media/x" alt=""></li>
</ul></body></html>`;

it("removes a logo that failed to load, and no other image", () => {
  load(LINKS);
  enhance(document);
  enhance(document);
  document.querySelector("#a img")!.dispatchEvent(new Event("error"));
  document.querySelector("#other")!.dispatchEvent(new Event("error"));
  expect(document.querySelector("#a")!.innerHTML).toBe("Website");
  expect(document.querySelector("#b img")).not.toBeNull();
  expect(document.querySelector("#other")).not.toBeNull();
});

it("removes a logo that had failed before the runtime started", () => {
  load(LINKS);
  const failed = document.querySelector<HTMLImageElement>("#b img")!;
  Object.defineProperty(failed, "complete", { value: true });
  enhance(document);
  expect(document.querySelector("#b")!.innerHTML).toBe("Tickets");
  // One still loading stays.
  expect(document.querySelector("#a img")).not.toBeNull();
});

// Logos in the app's link list: before the label of a row to a web address, only with
// the install's logo.dev key and where pictures are live.
import { linkListBlock, type StoredBlock } from "@openodeon/schema";
import { expect, it } from "vitest";
import { renderAppBlock } from "../../src/app/index.ts";
import { stageContext } from "./harness.ts";

const block = {
  id: "l",
  type: linkListBlock.type,
  props: {
    items: [
      {
        id: "a",
        link: { kind: "url", url: "https://open.spotify.com/artist/1", label: { en: "Spotify" } },
      },
      { id: "b", link: { kind: "phone", phone: "+33 1 23 45 67 89" } },
    ],
  },
} as unknown as StoredBlock;

function row(more: Parameters<typeof stageContext>[2], token?: string, dark = false): string {
  const ctx = stageContext([block], { locale: "en", dark }, more);
  if (token) ctx.snapshot.logoDevToken = token;
  return renderAppBlock(ctx, ctx.screen!.blocks[0]!);
}

it("shows the logo of a web address's site before its label", () => {
  const html = row({ media: "live" }, "pk_test12345678");
  expect(html).toContain(
    '<img class="oa-linklist-logo" src="https://img.logo.dev/spotify.com?token=pk_test12345678&amp;size=64&amp;format=png&amp;theme=light&amp;fallback=404" alt="" referrerpolicy="no-referrer"/><span class="oa-linklist-title">Spotify</span>',
  );
  expect(html.match(/img\.logo\.dev/g)).toHaveLength(1);
  expect(row({ media: "live" }, "pk_test12345678", true)).toContain("theme=dark");
});

it("shows none without the install's key, nor where pictures are placeholders", () => {
  expect(row({ media: "live" })).not.toContain("logo.dev");
  expect(row({}, "pk_test12345678")).not.toContain("logo.dev");
});

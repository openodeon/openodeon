// Another edition on a screen of the app: a block whose query names one, and the feeds the
// screen reads.
import type { StoredBlock } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { appScreenFeeds, renderAppBlock, renderAppScreen } from "../../src/app/index.ts";
import { dataWithPast, GONE, PAST, PAST_EDITION } from "../past-edition.ts";
import { appSnapshot, STAGE_NOW, stageContext, stageInput } from "./harness.ts";

const lineupOf = (edition?: string): StoredBlock => ({
  id: "lineup",
  type: "lineup@1",
  props: { query: { source: "participants", sort: "position", ...(edition ? { edition } : {}) } },
});
const scheduleOf = (edition?: string): StoredBlock => ({
  id: "schedule",
  type: "schedule@1",
  props: { query: { source: "sessions", sort: "start", ...(edition ? { edition } : {}) } },
});

/** The stage with the 2025 edition listed by the snapshot and held by the data. */
function stage(blocks: StoredBlock[], held = true) {
  const input = stageInput(
    blocks,
    { locale: "en" },
    held ? { data: dataWithPast("en", STAGE_NOW) } : {},
  );
  input.snapshot.event.editions = { [PAST]: PAST_EDITION };
  return input;
}
const block = (b: StoredBlock, held = true) => {
  const input = stage([b], held);
  const ctx = stageContext([], { locale: "en" }, input);
  return renderAppBlock(ctx, input.snapshot.screens[0]!.blocks[0]!);
};

describe("a block of a screen whose query names another edition", () => {
  it("shows that edition's items, not this one's", () => {
    const past = block(lineupOf(PAST));
    expect(past).toContain("The Old Band");
    expect(past).toContain("Les Étoiles");
    expect(block(lineupOf())).not.toContain("The Old Band");
  });

  it("draws nothing for an edition the snapshot does not list, or whose feeds are not held", () => {
    expect(block(lineupOf(GONE))).toBe("");
    expect(block(lineupOf(PAST), false)).toBe("");
  });

  it("shows its sessions in that edition's time zone", () => {
    const html = block(scheduleOf(PAST));
    // 00:30 UTC on the 5th is 01:30 in London.
    expect(html).toContain("The Old Band");
    expect(html).toContain("Lake stage");
    expect(html).toContain("1:30 AM");
    expect(html).toContain("Times in United Kingdom Time");
  });

  it("is the screen's empty state when it is all the screen holds and the edition is not listed", () => {
    const input = stage([lineupOf(GONE)]);
    expect(renderAppScreen(input).layout).toBe("empty");
  });
});

describe("the feeds a screen reads", () => {
  const feeds = (blocks: StoredBlock[]) => {
    const snapshot = appSnapshot(blocks);
    snapshot.event.editions = { [PAST]: PAST_EDITION };
    return appScreenFeeds(snapshot, "golden");
  };

  it("names another edition's feeds `<feed>@<id>`, and those every edition shares once", () => {
    const read = feeds([lineupOf(PAST), scheduleOf(PAST)]);
    expect(read).toEqual(
      expect.arrayContaining([`participants@${PAST}`, `sessions@${PAST}`, `places@${PAST}`]),
    );
    expect(
      read.filter((f) => /^(tags|categories|media)/.test(f)).every((f) => !f.includes("@")),
    ).toBe(true);
  });

  it("reads no map of another edition, and nothing of one the snapshot does not list", () => {
    const places: StoredBlock = {
      id: "places",
      type: "places@1",
      variant: "map",
      props: { query: { source: "places", sort: "position", edition: PAST } },
    };
    const read = feeds([places, lineupOf(GONE)]);
    expect(read).toContain(`places@${PAST}`);
    expect(read.some((f) => f.startsWith("maps@") || f.startsWith("map-features@"))).toBe(false);
    expect(read.some((f) => f.endsWith(`@${GONE}`))).toBe(false);
  });
});

describe("a lineup's days", () => {
  it("count the sessions of the activities a participant takes part in", () => {
    const lineup: StoredBlock = {
      id: "lineup",
      type: "lineup@1",
      variant: "directory",
      props: { query: { source: "participants", sort: "position" }, showDays: true },
    };
    const input = stageInput([lineup], { locale: "en" });
    const html = renderAppBlock(
      stageContext([], { locale: "en" }, input),
      input.snapshot.screens[0]!.blocks[0]!,
    );
    // Léa Martin is in no session's participants, only in an activity's.
    expect(html).toContain('Léa Martin</span><span class="oa-lineup-sub">Fri 9 · 5:00 PM');
  });
});

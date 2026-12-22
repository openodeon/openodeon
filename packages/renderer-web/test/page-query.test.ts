// What a page keeps of the request's query: the parameters its blocks read, with values they know.
import type { BlockJson } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { pageQuery } from "../src/index.ts";
import { fixtureData, fixtureSnapshot, render } from "./harness.ts";

const ELECTRONIC = "7a900000-0000-4000-8000-000000000001";
const POP = "7a900000-0000-4000-8000-000000000002";

const withBlock = (type: string, variant: string | undefined, props: Record<string, unknown>) =>
  fixtureSnapshot("en", (s) => {
    s.pages![1]!.blocks = [{ id: "b", type, ...(variant ? { variant } : {}), props } as BlockJson];
  });

const kept = (snapshot: ReturnType<typeof fixtureSnapshot>, query: string, path = "/legal") =>
  decodeURIComponent(pageQuery(snapshot, path, fixtureData("en"), query).toString());

const sessions = { query: { source: "sessions", sort: "start" } };

describe("pageQuery", () => {
  it("keeps a day of a timetable, and nothing its page does not read", () => {
    const page = withBlock("schedule@1", "timetable", sessions);
    expect(kept(page, "day=2027-07-11&page=2&month=2027-07&tag=x&q=a")).toBe("day=2027-07-11");
    expect(kept(page, "day=2027-07-12")).toBe("");
    expect(kept(page, "day=2027-07")).toBe("");
    expect(kept(withBlock("schedule@1", "list", sessions), "day=2027-07-11")).toBe("");
  });

  it("keeps any real day of a calendar's months", () => {
    const page = withBlock("schedule@1", "calendar", sessions);
    expect(kept(page, "month=2027-07&day=2027-07-28")).toBe("day=2027-07-28&month=2027-07");
    expect(kept(page, "month=2031-01&day=2027-07-32")).toBe("");
  });

  it("cuts an agenda's page to those there are", () => {
    const page = withBlock("schedule@1", "agenda", { ...sessions, pageSize: 5 });
    const last = Math.ceil(fixtureData("en").list!("sessions").length / 5);
    expect(last).toBeGreaterThan(1);
    expect(kept(page, "page=2")).toBe("page=2");
    expect(kept(page, "page=2x")).toBe("page=2");
    expect(kept(page, "page=9999")).toBe(`page=${last}`);
    for (const junk of ["0", "1", "-3", "x"]) expect(kept(page, `page=${junk}`), junk).toBe("");
  });

  it("keeps the picks of filters that exist, in one order", () => {
    const page = withBlock("lineup@1", "grid", {
      query: { source: "participants" },
      filterByTagKind: "genre",
      filterByDay: true,
    });
    const both = kept(page, `tag=${ELECTRONIC},${POP}`);
    expect(both.split(",")).toHaveLength(2);
    expect(kept(page, `tag=${POP},junk,${ELECTRONIC},${POP}`)).toBe(both);
    expect(kept(page, "day=2027-07-10,2027-07-10,x&tag.genre=x")).toBe("day=2027-07-10");
    const kinds = withBlock("activities@1", "grid", {
      query: { source: "activities" },
      filterByTagKinds: [{ tagKind: "genre" }],
    });
    expect(kept(kinds, `tag.genre=${POP}&tag.mood=${POP}&tag=${POP}`)).toBe(`tag.genre=${POP}`);
  });

  it("keeps a form's outcome on any page, and its details only with a failure", () => {
    const page = withBlock("schedule@1", "list", sessions);
    expect(kept(page, "sent=contact&day=x")).toBe("sent=contact");
    expect(kept(page, "error=contact&reason=rate&fields=a:b")).toBe(
      "error=contact&fields=a:b&reason=rate",
    );
    expect(kept(page, "reason=rate&fields=a:b")).toBe("");
    expect(kept(page, "day=2027-07-11", "/legal/item")).toBe("");
  });

  it("is what renderSite renders from and keys by", () => {
    const snapshot = withBlock("schedule@1", "timetable", {
      ...sessions,
      filterByTagKind: "genre",
    });
    const plain = render("/legal", { snapshot });
    const junk = render("/legal", { snapshot, query: "tag=junk&day=junk&page=7" });
    expect(junk.html).toBe(plain.html);
    expect(junk.cacheQuery).toBe("");
    // The options are links a crawler does not follow; the days are.
    expect(plain.html).toMatch(/<a href="[^"]*\?tag=[^"]*" rel="nofollow" role="checkbox"/);
    expect(plain.html).toMatch(/<a href="[^"]*\?day=[^"]*" data-day=/);
  });
});

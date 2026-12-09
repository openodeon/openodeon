import { describe, expect, it } from "vitest";
import {
  STAT_COUNT_MAX,
  STAT_NONE,
  STATS_COUNTS_MAX,
  statCountFits,
  statsBodySchema,
} from "../src/index.ts";

const PARTNER = "00000000-0000-4000-8000-000000000001";

const body = (counts: unknown[], hour = "2026-07-03T18") => ({ v: 1, hours: [{ hour, counts }] });
const field = (b: unknown) => {
  const r = statsBodySchema.safeParse(b);
  return r.success ? null : r.error.issues[0]!.path.map(String).join(".");
};

describe("the vocabulary", () => {
  it("fits a kind to its metric and surface", () => {
    expect(statCountFits("app", "session", STAT_NONE)).toBe(true);
    expect(statCountFits("app", "session", "screen")).toBe(false);
    expect(statCountFits("app", "impression", "partner")).toBe(true);
    expect(statCountFits("app", "impression", STAT_NONE)).toBe(false);
    expect(statCountFits("app", "view", "article")).toBe(true);
    expect(statCountFits("app", "page_view", "page")).toBe(false);
    expect(statCountFits("web", "referrer", "utm")).toBe(true);
    expect(statCountFits("web", "push_open", "push")).toBe(false);
    expect(statCountFits("web", "page_view", "path")).toBe(true);
    expect(statCountFits("web", "visitor", "country")).toBe(true);
    // The apps count no visitor: installs and their platform come from the devices.
    expect(statCountFits("app", "visitor", "device")).toBe(false);
  });
});

describe("the stats body", () => {
  it("takes the ADR's example", () => {
    expect(
      field(
        body([
          { m: "session", n: 2, d: 1, f: 0 },
          { m: "session_seconds", n: 540 },
          { m: "impression", k: "partner", id: PARTNER, n: 3, d: 1, f: 1 },
          { m: "screen_view", k: "screen", id: "programme", n: 4 },
        ]),
      ),
    ).toBeNull();
  });

  it("refuses counts outside the vocabulary, with the field", () => {
    expect(field({ v: 2, hours: body([{ m: "session", n: 1 }]).hours })).toBe("v");
    expect(field(body([{ m: "page_view", k: "page", id: PARTNER, n: 1 }]))).toBe(
      "hours.0.counts.0.k",
    );
    expect(field(body([{ m: "impression", n: 1 }]))).toBe("hours.0.counts.0.m");
    expect(field(body([{ m: "impression", k: "partner", n: 1 }]))).toBe("hours.0.counts.0.id");
    expect(field(body([{ m: "session", k: "screen", id: "x", n: 1 }]))).toBe("hours.0.counts.0.k");
    expect(field(body([{ m: "nope", n: 1 }]))).toBe("hours.0.counts.0.m");
    expect(field(body([{ m: "session", n: 1, d: 2 }]))).toBe("hours.0.counts.0.d");
  });

  it("caps n, the ref id, the hour and the number of counts", () => {
    expect(field(body([{ m: "session", n: STAT_COUNT_MAX }]))).toBeNull();
    expect(field(body([{ m: "session", n: STAT_COUNT_MAX + 1 }]))).toBe("hours.0.counts.0.n");
    expect(field(body([{ m: "session_seconds", n: 14_400 }]))).toBeNull();
    expect(field(body([{ m: "view", k: "session", id: "x".repeat(65), n: 1 }]))).toBe(
      "hours.0.counts.0.id",
    );
    expect(field(body([{ m: "session", n: 1 }], "2026-07-03T24"))).toBe("hours.0.hour");
    expect(field(body([{ m: "session", n: 1 }], "2026-02-30T10"))).toBe("hours.0.hour");
    const many = Array.from({ length: 101 }, () => ({ m: "session", n: 1 }));
    expect(
      field({ v: 1, hours: [body(many).hours[0], body(many, "2026-07-03T19").hours[0]] }),
    ).toBe("hours");
    expect(field(body(many.slice(0, STATS_COUNTS_MAX / 2)))).toBeNull();
  });
});

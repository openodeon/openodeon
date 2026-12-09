import { expect, it } from "vitest";
import { byteRange } from "../../src/v1/media.ts";

it("reads one range of bytes: a-b, a- and -n, clamped to the file", () => {
  expect(byteRange("bytes=0-126", 1000)).toEqual({ start: 0, end: 126 });
  expect(byteRange("bytes=-10", 1000)).toEqual({ start: 990, end: 999 });
  expect(byteRange("bytes=995-", 1000)).toEqual({ start: 995, end: 999 });
  expect(byteRange("bytes=0-999999", 1000)).toEqual({ start: 0, end: 999 });
  expect(byteRange("bytes=-5000", 1000)).toEqual({ start: 0, end: 999 });
});

it("answers the whole file for no header, several ranges or another unit, and refuses one past the end", () => {
  for (const header of [undefined, "bytes=0-1,5-6", "items=0-1", "bytes=-", "bytes=9-3"]) {
    expect(byteRange(header, 1000), header).toBeNull();
  }
  expect(byteRange("bytes=1000-", 1000)).toBe("unsatisfiable");
  expect(byteRange("bytes=-0", 1000)).toBe("unsatisfiable");
});

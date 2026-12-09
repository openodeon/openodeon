// List search: parsing `q` and planning the lexemes.
import { describe, expect, it } from "vitest";
import { ServiceError } from "../src/errors.ts";
import { searchPlan, searchWords } from "../src/resources/search.ts";

describe("q", () => {
  it("splits on whitespace; empty or blank is no search; over 200 characters is refused", () => {
    expect(searchWords(undefined)).toBeNull();
    expect(searchWords("")).toBeNull();
    expect(searchWords(" \t\n ")).toBeNull();
    expect(searchWords("  Beyoncé   knowles ")).toEqual(["Beyoncé", "knowles"]);
    expect(searchWords("é".repeat(200))).toHaveLength(1);
    expect(() => searchWords("a".repeat(201))).toThrow(ServiceError);
  });

  it("plans words: unstemmed or stemmed, the last as a prefix, punctuation-only words dropped", () => {
    // [simple, english, french, ...] lexemes per word.
    const plan = searchPlan([
      [["the"], [], ["the"]],
      [["concerts"], ["concert"], ["concert"], ["concerts"]],
      [[], []],
      [["zur"], ["zur"]],
    ]);
    expect(plan).toEqual([
      [[{ lexeme: "the", prefix: false }]],
      [[{ lexeme: "concerts", prefix: false }], [{ lexeme: "concert", prefix: false }]],
      [[{ lexeme: "zur", prefix: true }]],
    ]);
    expect(searchPlan([[[], []]])).toBeNull();
    // A word the parser splits ("o'brien") needs all its lexemes.
    expect(searchPlan([[["brien", "o"], ["brien"]]])).toEqual([
      [
        [
          { lexeme: "brien", prefix: true },
          { lexeme: "o", prefix: true },
        ],
        [{ lexeme: "brien", prefix: false }],
      ],
    ]);
  });
});

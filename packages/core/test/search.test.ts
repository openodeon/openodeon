// List search: parsing `q` and planning the lexemes.
import { describe, expect, it } from "vitest";
import { searchPlan } from "../src/resources/search.ts";

describe("q", () => {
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

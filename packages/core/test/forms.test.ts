/**
 * Website forms without a database: the validation and challenge vectors, the address prefix and
 * the rate limits. The submit path, the resources and the export are tested through the server
 * (apps/server/test/v1/forms.test.ts).
 */
import { describe, expect, it } from "vitest";
import {
  challengeHash,
  checkFormChallenge,
  createFormRateLimiter,
  FORM_SENDER_LIMIT,
  FORM_SENDER_WINDOW_MS,
  hasLeadingZeroBits,
  issueFormChallenge,
  solveFormChallenge,
  validateSubmission,
  type FormFieldDef,
} from "../src/index.ts";

const option = (value: string) => ({ value });
const fields: FormFieldDef[] = [
  { key: "name", type: "text", required: true },
  { key: "email", type: "email", required: true },
  { key: "topic", type: "select", required: false, options: [option("Tickets"), option("Press")] },
  { key: "message", type: "textarea", required: false },
  { key: "newsletter", type: "checkbox", required: false },
];

const valid = {
  name: "Ann",
  email: "ann@example.com",
  topic: "Press",
  message: "Hi",
  newsletter: "yes",
};

describe("validateSubmission", () => {
  it("accepts a complete submission and returns typed data in field order", () => {
    const res = validateSubmission(fields, valid);
    expect(res.ok).toBe(true);
    expect(res.errors).toEqual([]);
    expect(Object.keys(res.data)).toEqual(["name", "email", "topic", "message", "newsletter"]);
    expect(res.data).toEqual({
      name: "Ann",
      email: "ann@example.com",
      topic: "Press",
      message: "Hi",
      newsletter: true,
    });
  });

  it("collects every error at once, with the codes the contract names", () => {
    const res = validateSubmission(
      fields,
      { email: "nope", topic: "Other" },
      { consentRequired: true },
    );
    expect(res.errors.map((e) => e.key)).toEqual(["name", "email", "topic", "_consent"]);
  });
});

const NOW = 1_800_000_000_000;
const FORM = "0b6a7a52-6d1b-4c55-9d3a-0d3e6e0a1b11";
const OTHER = "0b6a7a52-6d1b-4c55-9d3a-0d3e6e0a1b12";
// Few bits keep the vectors fast; one test solves the default difficulty.
const BITS = 8;

async function solved(formId = FORM, now = NOW, bits = BITS) {
  const { challenge } = await issueFormChallenge("secret", formId, bits, now);
  const solution = await solveFormChallenge(challenge, bits);
  if (!solution) throw new Error("no solution");
  return solution;
}

const split = (solution: string) => {
  const colon = solution.lastIndexOf(":");
  return { challenge: solution.slice(0, colon), n: Number(solution.slice(colon + 1)) };
};

describe("form challenge", () => {
  it("accepts a solved challenge and returns its nonce", async () => {
    const solution = await solved();
    const checked = await checkFormChallenge("secret", FORM, solution, NOW + 5_000);
    expect(checked).toMatchObject({ formId: FORM, issuedAt: NOW, bits: BITS });
    expect(checked?.nonce).toMatch(/^[\w-]{22}$/);
    const { challenge, n } = split(solution);
    expect(hasLeadingZeroBits(await challengeHash(challenge, n), BITS)).toBe(true);
  });

  it("rejects another form and another secret", async () => {
    const solution = await solved();
    expect(await checkFormChallenge("secret", OTHER, solution, NOW)).toBeNull();
    expect(await checkFormChallenge("other", FORM, solution, NOW)).toBeNull();
  });

  it("rejects a wrong answer, a tampered challenge and malformed values", async () => {
    const solution = await solved();
    const { challenge, n } = split(solution);
    // The next n that does not meet the difficulty.
    let wrong = n + 1;
    while (hasLeadingZeroBits(await challengeHash(challenge, wrong), BITS)) wrong++;
    expect(await checkFormChallenge("secret", FORM, `${challenge}:${wrong}`, NOW)).toBeNull();
    const [id, , nonce, bits, sig] = challenge.split(".");
    const tampered = `${id}.${NOW + 1}.${nonce}.${bits}.${sig}:${n}`;
    expect(await checkFormChallenge("secret", FORM, tampered, NOW)).toBeNull();
    for (const bad of [null, 42, "", "abc", `${challenge}`, `${challenge}:-1`, "x".repeat(600)]) {
      expect(await checkFormChallenge("secret", FORM, bad, NOW)).toBeNull();
    }
  });
});

describe("rate limits", () => {
  it("lets 5 posts per form and address prefix through in 10 minutes", () => {
    let t = NOW;
    const limiter = createFormRateLimiter(() => t);
    for (let i = 0; i < FORM_SENDER_LIMIT; i++) {
      expect(limiter.hit(FORM, "203.0.113.0")).toEqual({ ok: true });
    }
    t += 60_000;
    expect(limiter.hit(FORM, "203.0.113.0")).toEqual({
      ok: false,
      retryAfter: 540,
      flood: false,
    });
    // Another prefix, and another form, have their own count.
    expect(limiter.hit(FORM, "198.51.100.0")).toEqual({ ok: true });
    expect(limiter.hit(OTHER, "203.0.113.0")).toEqual({ ok: true });
    // The window ends 10 minutes after its first post.
    t = NOW + FORM_SENDER_WINDOW_MS;
    expect(limiter.hit(FORM, "203.0.113.0")).toEqual({ ok: true });
  });
});

describe("visibleFieldKeys", () => {
  const form: FormFieldDef[] = [
    { key: "name", type: "text", required: true },
    { key: "team", type: "select", options: [option("bar"), option("stage"), option("other")] },
    { key: "which", type: "text", required: true, showIf: { field: "team", in: ["other"] } },
    { key: "days", type: "multiselect", options: [option("fri"), option("sat"), option("sun")] },
    {
      key: "weekend_note",
      type: "info",
      showIf: { field: "days", in: ["sat", "sun"] },
    },
    { key: "driver", type: "checkbox" },
    { key: "car", type: "step", showIf: { field: "driver", in: ["yes"] } },
    { key: "seats", type: "number", required: true, min: 1 },
    { key: "trailer", type: "checkbox", showIf: { field: "seats", in: ["1"] } },
    { key: "no_car", type: "step", showIf: { field: "driver", in: ["no"] } },
    { key: "lift", type: "checkbox" },
    { key: "from", type: "text", required: true, showIf: { field: "lift", in: ["yes"] } },
    { key: "last", type: "step" },
    { key: "comment", type: "textarea" },
  ];

  it("a hidden field is not validated and not stored, required or not", () => {
    const base = { name: "Ann" };
    // `which` is required but hidden; `seats` is required in a hidden step; so is `from`.
    const res = validateSubmission(form, { ...base, which: "x", seats: "0", from: "Paris" });
    expect(res.ok).toBe(true);
    expect(res.data).toEqual({
      name: "Ann",
      team: "",
      days: [],
      driver: false,
      lift: false,
      comment: "",
    });
    // Shown, they are checked.
    expect(validateSubmission(form, { ...base, team: "other" }).errors).toEqual([
      { key: "which", code: "required" },
    ]);
    expect(validateSubmission(form, { ...base, driver: "yes", seats: "0" }).errors).toEqual([
      { key: "seats", code: "range" },
    ]);
    expect(validateSubmission(form, { ...base, lift: "yes" }).errors).toEqual([
      { key: "from", code: "required" },
    ]);
    const driver = validateSubmission(form, { ...base, driver: "yes", seats: "3", lift: "yes" });
    expect(driver).toMatchObject({ ok: true, data: { driver: true, seats: "3" } });
    expect(Object.keys(driver.data)).toEqual([
      "name",
      "team",
      "days",
      "driver",
      "seats",
      "comment",
    ]);
  });
});

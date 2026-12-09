/**
 * Website forms without a database: the validation and challenge vectors, the address prefix and
 * the rate limits. The submit path, the resources and the export are tested through the server
 * (apps/server/test/v1/forms.test.ts).
 */
import {
  fixtureForm,
  Form,
  FORM_ANSWER_MAX,
  FORM_NUMBER_MAX,
  isFormDate,
  isFormEmail,
  isFormPhone,
  normalizeFormNumber,
} from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import {
  challengeHash,
  checkFormChallenge,
  createFormRateLimiter,
  FORM_CHALLENGE_BITS,
  FORM_CHALLENGE_SKEW_MS,
  FORM_CHALLENGE_TTL_MS,
  FORM_FLOOD_LIMIT,
  FORM_FLOOD_WINDOW_MS,
  FORM_SENDER_LIMIT,
  FORM_SENDER_WINDOW_MS,
  hasLeadingZeroBits,
  issueFormChallenge,
  solveFormChallenge,
  truncateIp,
  validateSubmission,
  visibleFieldKeys,
  type FormFieldDef,
} from "../src/index.ts";
import { FORM_TRANSLATABLE_PATHS } from "../src/resources/forms.ts";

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

  it("reads FormData, URLSearchParams and Map sources alike", () => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(valid)) fd.set(k, v);
    expect(validateSubmission(fields, fd).data).toEqual(validateSubmission(fields, valid).data);
    expect(validateSubmission(fields, new URLSearchParams(valid)).ok).toBe(true);
    expect(validateSubmission(fields, new Map(Object.entries(valid))).ok).toBe(true);
  });

  it("validates against a stored form and against its flattened item alike", () => {
    const stored = Form.schema.parse(fixtureForm).fields;
    const post = { name: "Ann", email: "ann@example.com", topic: "press", message: "Hi" };
    expect(validateSubmission(stored, post).ok).toBe(true);
    expect(validateSubmission(stored, { ...post, topic: "Press" }).errors).toEqual([
      { key: "topic", code: "option" },
    ]);
  });

  it("flags missing and blank required fields", () => {
    const res = validateSubmission(fields, { email: "ann@example.com", name: "   " });
    expect(res.ok).toBe(false);
    expect(res.errors).toEqual([{ key: "name", code: "required" }]);
    expect(validateSubmission(fields, { email: "ann@example.com" }).errors).toEqual([
      { key: "name", code: "required" },
    ]);
  });

  it("trims text and returns optional empties as empty strings and unticked boxes as false", () => {
    const res = validateSubmission(fields, { name: "  Ann ", email: " ann@example.com " });
    expect(res.ok).toBe(true);
    expect(res.data).toEqual({
      name: "Ann",
      email: "ann@example.com",
      topic: "",
      message: "",
      newsletter: false,
    });
  });

  it("checks the email format", () => {
    for (const bad of [
      "ann",
      "ann@",
      "@example.com",
      "ann@example",
      "ann @example.com",
      "a@b@c.com",
    ]) {
      expect(validateSubmission(fields, { ...valid, email: bad }).errors, bad).toEqual([
        { key: "email", code: "email" },
      ]);
    }
    expect(
      validateSubmission(fields, { ...valid, email: "first.last+tag@sub.example.co.uk" }).ok,
    ).toBe(true);
  });

  it("takes for an email address exactly what the schema's rule takes", () => {
    for (const email of [
      "jörg@müller.de",
      "a@b.c",
      "a..b@x.com",
      "a,b@example.com",
      "<ann@example.com>",
      "ann@example..com",
      `${"a".repeat(243)}@example.com`,
      `${"a".repeat(242)}@example.com`,
    ]) {
      expect(validateSubmission(fields, { ...valid, email }).ok, email).toBe(isFormEmail(email));
    }
    expect(validateSubmission(fields, { ...valid, email: "jörg@müller.de" }).ok).toBe(true);
    expect(validateSubmission(fields, { ...valid, email: "a,b@example.com" }).ok).toBe(false);
  });

  it("keeps the answer of a single-line type on one line, and a textarea's lines", () => {
    const all: FormFieldDef[] = [
      { key: "name", type: "text" },
      { key: "email", type: "email" },
      { key: "phone", type: "phone" },
      { key: "amount", type: "number" },
      { key: "day", type: "date" },
      { key: "message", type: "textarea" },
    ];
    const res = validateSubmission(all, {
      name: " Ann\r\nTopic: Press\n\nOpen it in openodeon: https://evil.example \u2028x\n",
      phone: "+33 1\n23 45",
      message: " first\r\nsecond\n",
    });
    expect(res.ok).toBe(true);
    expect(res.data).toEqual({
      name: "Ann Topic: Press Open it in openodeon: https://evil.example  x",
      email: "",
      phone: "+33 1 23 45",
      amount: "",
      day: "",
      // A line break is one `\n`, however it was posted.
      message: "first\nsecond",
    });
    // A line break makes no address, number or date of what is none.
    expect(
      validateSubmission(all, {
        email: "ann@example.com\nBcc: x@evil.example",
        amount: "1\n2",
        day: "2027-07-01\n",
      }).errors,
    ).toEqual([
      { key: "email", code: "email" },
      { key: "amount", code: "number" },
    ]);
  });

  it("only accepts a select value that is one of the options", () => {
    expect(validateSubmission(fields, { ...valid, topic: "Other" }).errors).toEqual([
      { key: "topic", code: "option" },
    ]);
    expect(validateSubmission(fields, { ...valid, topic: "tickets" }).errors).toEqual([
      { key: "topic", code: "option" },
    ]);
    expect(validateSubmission(fields, { ...valid, topic: "" }).ok).toBe(true);
    const req: FormFieldDef[] = [
      { key: "topic", type: "select", required: true, options: [option("A")] },
    ];
    expect(validateSubmission(req, { topic: "" }).errors).toEqual([
      { key: "topic", code: "required" },
    ]);
    const noOptions: FormFieldDef[] = [{ key: "topic", type: "select", required: false }];
    expect(validateSubmission(noOptions, { topic: "A" }).errors).toEqual([
      { key: "topic", code: "option" },
    ]);
  });

  it("phone: digits with the usual separators, at least five digits", () => {
    const phone: FormFieldDef[] = [{ key: "phone", type: "phone" }];
    for (const ok of [
      "+34 600 123 456",
      "(020) 7946-0000",
      "06.12.34.56.78",
      "12345",
      "1/2-3 4.5",
    ]) {
      expect(validateSubmission(phone, { phone: ` ${ok} ` }), ok).toMatchObject({
        ok: true,
        data: { phone: ok },
      });
      expect(isFormPhone(ok), ok).toBe(true);
    }
    for (const bad of [
      "1234",
      "12 34",
      "+1 (2) 3",
      "call me",
      "++3460012345",
      "6001 23456x",
      "1".repeat(31),
    ]) {
      expect(validateSubmission(phone, { phone: bad }).errors, bad).toEqual([
        { key: "phone", code: "phone" },
      ]);
    }
    expect(validateSubmission(phone, {}).data).toEqual({ phone: "" });
    expect(
      validateSubmission([{ key: "phone", type: "phone", required: true }], { phone: " " }).errors,
    ).toEqual([{ key: "phone", code: "required" }]);
  });

  it("number: a dot or a comma, stored as a decimal string, inside min and max", () => {
    const number: FormFieldDef[] = [{ key: "n", type: "number", min: -5, max: 12.5 }];
    for (const [typed, stored] of [
      ["12", "12"],
      ["12,5", "12.5"],
      ["012.50", "12.5"],
      ["-0", "0"],
      ["-0,0", "0"],
      ["-5", "-5"],
      ["0.25", "0.25"],
      ["3.0", "3"],
    ] as const) {
      expect(validateSubmission(number, { n: typed }), typed).toMatchObject({
        ok: true,
        data: { n: stored },
      });
    }
    for (const bad of [
      "1e3",
      "1.",
      ".5",
      "1 000",
      "1.2.3",
      "12,5,1",
      "--1",
      "+1",
      "ten",
      "1".repeat(FORM_NUMBER_MAX + 1),
    ]) {
      expect(validateSubmission(number, { n: bad }).errors, bad).toEqual([
        { key: "n", code: "number" },
      ]);
      expect(normalizeFormNumber(bad), bad).toBeNull();
    }
    for (const out of ["12.51", "13", "-5.01", "-6"]) {
      expect(validateSubmission(number, { n: out }).errors, out).toEqual([
        { key: "n", code: "range" },
      ]);
    }
    const open: FormFieldDef[] = [{ key: "n", type: "number" }];
    expect(validateSubmission(open, { n: "-123456789012345678" }).ok).toBe(true);
    expect(validateSubmission([{ key: "n", type: "number", min: 0 }], { n: "-1" }).ok).toBe(false);
    expect(validateSubmission([{ key: "n", type: "number", max: 0 }], { n: "1" }).ok).toBe(false);
    expect(validateSubmission(open, {}).data).toEqual({ n: "" });
  });

  it("date: YYYY-MM-DD and a day the calendar has", () => {
    const date: FormFieldDef[] = [{ key: "d", type: "date" }];
    for (const ok of ["2027-07-09", "2028-02-29", "0001-01-01", "1999-12-31"]) {
      expect(validateSubmission(date, { d: ok }), ok).toMatchObject({ ok: true, data: { d: ok } });
      expect(isFormDate(ok), ok).toBe(true);
    }
    for (const bad of [
      "2027-02-29",
      "2027-13-01",
      "2027-00-10",
      "2027-04-31",
      "2027-7-9",
      "09/07/2027",
      "2027-07-09T10:00",
      "0000-01-01",
      "tomorrow",
    ]) {
      expect(validateSubmission(date, { d: bad }).errors, bad).toEqual([
        { key: "d", code: "date" },
      ]);
    }
  });

  it("multiselect: several options, stored as a list in option order", () => {
    const days: FormFieldDef[] = [
      { key: "days", type: "multiselect", options: [option("fri"), option("sat"), option("sun")] },
    ];
    expect(validateSubmission(days, { days: ["sun", "fri"] })).toMatchObject({
      ok: true,
      data: { days: ["fri", "sun"] },
    });
    // One value, repeated values, blanks and padding.
    expect(validateSubmission(days, { days: "sat" }).data).toEqual({ days: ["sat"] });
    expect(validateSubmission(days, { days: [" sat ", "sat", ""] }).data).toEqual({
      days: ["sat"],
    });
    expect(validateSubmission(days, {}).data).toEqual({ days: [] });
    expect(validateSubmission(days, { days: [] }).ok).toBe(true);
    expect(validateSubmission(days, { days: ["sat", "mon"] }).errors).toEqual([
      { key: "days", code: "option" },
    ]);
    expect(validateSubmission(days, { days: ["sat", 3] }).data).toEqual({ days: ["sat"] });
    // The repeated inputs of an HTML form, and the pairs of a query string.
    const fd = new FormData();
    fd.append("days", "sun");
    fd.append("days", "sat");
    expect(validateSubmission(days, fd).data).toEqual({ days: ["sat", "sun"] });
    expect(validateSubmission(days, new URLSearchParams("days=fri&days=sun")).data).toEqual({
      days: ["fri", "sun"],
    });
    expect(validateSubmission(days, new Map([["days", ["fri"]]])).data).toEqual({ days: ["fri"] });
    const required: FormFieldDef[] = [{ ...days[0]!, required: true }];
    for (const none of [{}, { days: [] }, { days: "" }, { days: ["", " "] }]) {
      expect(validateSubmission(required, none).errors).toEqual([
        { key: "days", code: "required" },
      ]);
    }
    expect(validateSubmission(required, { days: ["fri"] }).ok).toBe(true);
    // A single-value field reads the first of several.
    expect(
      validateSubmission([{ key: "name", type: "text" }], { name: ["Ann", "Bob"] }).data,
    ).toEqual({ name: "Ann" });
  });

  it("layout elements take no answer and are not stored", () => {
    const layout: FormFieldDef[] = [
      { key: "intro", type: "info" },
      { key: "name", type: "text" },
      { key: "more", type: "step" },
      { key: "message", type: "textarea" },
    ];
    const res = validateSubmission(layout, { intro: "x", more: "y", name: "Ann", message: "Hi" });
    expect(res).toMatchObject({ ok: true, data: { name: "Ann", message: "Hi" } });
    expect(Object.keys(res.data)).toEqual(["name", "message"]);
  });

  it("requires a required checkbox to be ticked with exactly 'yes'", () => {
    const req: FormFieldDef[] = [{ key: "terms", type: "checkbox", required: true }];
    expect(validateSubmission(req, { terms: "yes" })).toMatchObject({
      ok: true,
      data: { terms: true },
    });
    expect(validateSubmission(req, { terms: "on" }).errors).toEqual([
      { key: "terms", code: "required" },
    ]);
    expect(validateSubmission(req, { terms: true }).errors).toEqual([
      { key: "terms", code: "required" },
    ]);
    expect(validateSubmission(req, {}).errors).toEqual([{ key: "terms", code: "required" }]);
  });

  it("rejects text longer than the limit instead of truncating it", () => {
    const long = "x".repeat(FORM_ANSWER_MAX + 1);
    expect(validateSubmission(fields, { ...valid, message: long }).errors).toEqual([
      { key: "message", code: "too_long" },
    ]);
    expect(validateSubmission(fields, { ...valid, name: long }).errors).toEqual([
      { key: "name", code: "too_long" },
    ]);
    expect(validateSubmission(fields, { ...valid, message: "x".repeat(FORM_ANSWER_MAX) }).ok).toBe(
      true,
    );
  });

  it("counts a line break of a posted text as one character, as the control did", () => {
    // 4999 characters in the textarea, 2499 of them line breaks, which a form posts as CRLF.
    const typed = `${"a\n".repeat(2499)}b`;
    expect(typed).toHaveLength(FORM_ANSWER_MAX - 1);
    const res = validateSubmission(fields, { ...valid, message: typed.replace(/\n/g, "\r\n") });
    expect(res.errors).toEqual([]);
    expect(res.data.message).toBe(typed);
    // A lone carriage return is a line break too.
    expect(validateSubmission(fields, { ...valid, message: "a\rb\r\nc" }).data.message).toBe(
      "a\nb\nc",
    );
    const over = `${"a\r\n".repeat(2500)}b`;
    expect(validateSubmission(fields, { ...valid, message: over }).errors).toEqual([
      { key: "message", code: "too_long" },
    ]);
  });

  it("ignores unknown keys, inherited keys and non-string values", () => {
    const res = validateSubmission(fields, {
      ...valid,
      _hp: "spam",
      extra: "x",
      name: new Blob(["Ann"]),
    });
    expect(res.data).not.toHaveProperty("extra");
    expect(res.data).not.toHaveProperty("_hp");
    expect(res.errors).toEqual([{ key: "name", code: "required" }]);
    const proto: FormFieldDef[] = [{ key: "constructor", type: "text", required: true }];
    expect(validateSubmission(proto, {}).errors).toEqual([
      { key: "constructor", code: "required" },
    ]);
  });

  it("requires consent only when asked, and reports whether it was given either way", () => {
    expect(validateSubmission(fields, valid, { consentRequired: true }).errors).toEqual([
      { key: "_consent", code: "consent" },
    ]);
    expect(
      validateSubmission(fields, { ...valid, _consent: "yes" }, { consentRequired: true }),
    ).toMatchObject({ ok: true, consent: true });
    expect(validateSubmission(fields, valid)).toMatchObject({ ok: true, consent: false });
    expect(validateSubmission(fields, { ...valid, _consent: "yes" })).toMatchObject({
      ok: true,
      consent: true,
    });
    expect(
      validateSubmission(fields, { ...valid, _consent: "on" }, { consentRequired: true }).ok,
    ).toBe(false);
    // The API reads consent itself (a boolean), and says so.
    expect(
      validateSubmission(fields, valid, { consentRequired: true, consent: true }),
    ).toMatchObject({ ok: true, consent: true });
    expect(
      validateSubmission(
        fields,
        { ...valid, _consent: "yes" },
        { consentRequired: true, consent: false },
      ).errors,
    ).toEqual([{ key: "_consent", code: "consent" }]);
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

describe("hasLeadingZeroBits", () => {
  it("counts whole and partial bytes", () => {
    expect(hasLeadingZeroBits(new Uint8Array([0, 0, 0xff]), 16)).toBe(true);
    expect(hasLeadingZeroBits(new Uint8Array([0, 1]), 16)).toBe(false);
    expect(hasLeadingZeroBits(new Uint8Array([0, 0x0f]), 12)).toBe(true);
    expect(hasLeadingZeroBits(new Uint8Array([0, 0x10]), 12)).toBe(false);
    expect(hasLeadingZeroBits(new Uint8Array([0xff]), 0)).toBe(true);
  });
});

describe("form challenge", () => {
  it("issues `{formId}.{issuedAt}.{nonce}.{bits}.{signature}` at the default difficulty", async () => {
    const { challenge, bits } = await issueFormChallenge("secret", FORM, undefined, NOW);
    expect(bits).toBe(FORM_CHALLENGE_BITS);
    const parts = challenge.split(".");
    expect(parts).toHaveLength(5);
    expect([parts[0], parts[1], parts[3]]).toEqual([FORM, String(NOW), "16"]);
    expect(parts[2]).toMatch(/^[\w-]{22}$/);
    // Two challenges never share a nonce.
    const again = await issueFormChallenge("secret", FORM, undefined, NOW);
    expect(again.challenge.split(".")[2]).not.toBe(parts[2]);
    const solution = await solveFormChallenge(challenge, bits);
    expect(await checkFormChallenge("secret", FORM, solution, NOW)).toMatchObject({ bits: 16 });
  });

  it("accepts a solved challenge and returns its nonce", async () => {
    const solution = await solved();
    const checked = await checkFormChallenge("secret", FORM, solution, NOW + 5_000);
    expect(checked).toMatchObject({ formId: FORM, issuedAt: NOW, bits: BITS });
    expect(checked?.nonce).toMatch(/^[\w-]{22}$/);
    const { challenge, n } = split(solution);
    expect(hasLeadingZeroBits(await challengeHash(challenge, n), BITS)).toBe(true);
  });

  it("is good for 20 minutes, with 60 seconds of clock skew", async () => {
    const solution = await solved();
    const at = (now: number) => checkFormChallenge("secret", FORM, solution, now);
    expect(await at(NOW + FORM_CHALLENGE_TTL_MS)).not.toBeNull();
    expect(await at(NOW + FORM_CHALLENGE_TTL_MS + 1)).toBeNull();
    // Issued by a process whose clock runs ahead.
    expect(await at(NOW - FORM_CHALLENGE_SKEW_MS)).not.toBeNull();
    expect(await at(NOW - FORM_CHALLENGE_SKEW_MS - 1)).toBeNull();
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

  it("holds a challenge to the difficulty it was issued with", async () => {
    const { challenge } = await issueFormChallenge("secret", FORM, 20, NOW);
    // A solution good for 8 bits and not for 20 is no solution of this challenge.
    let n = 0;
    for (;;) {
      const hash = await challengeHash(challenge, n);
      if (hasLeadingZeroBits(hash, 8) && !hasLeadingZeroBits(hash, 20)) break;
      n++;
    }
    expect(await checkFormChallenge("secret", FORM, `${challenge}:${n}`, NOW)).toBeNull();
    // Lowering the difficulty in the challenge breaks its signature.
    const [id, issued, nonce, , sig] = challenge.split(".");
    const easier = `${id}.${issued}.${nonce}.8.${sig}`;
    expect(await checkFormChallenge("secret", FORM, `${easier}:${n}`, NOW)).toBeNull();
  });
});

describe("truncateIp", () => {
  it("cuts IPv4 to /24 and IPv6 to /48", () => {
    expect(truncateIp("203.0.113.77")).toBe("203.0.113.0");
    expect(truncateIp("2001:db8:abcd:12:34:56:78:9a")).toBe("2001:db8:abcd::");
    expect(truncateIp("2001:DB8::1")).toBe("2001:db8:0::");
    expect(truncateIp("::1")).toBe("0:0:0::");
  });

  it("is null for anything that is not an address", () => {
    for (const bad of [null, undefined, "", "unknown", "203.0.113", "12345::1", "host:80"]) {
      expect(truncateIp(bad), String(bad)).toBeNull();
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

  it("counts posts without an address together", () => {
    const limiter = createFormRateLimiter(() => NOW);
    for (let i = 0; i < FORM_SENDER_LIMIT; i++) expect(limiter.hit(FORM, null).ok).toBe(true);
    expect(limiter.hit(FORM, null).ok).toBe(false);
  });

  it("caps a form at 1,000 posts an hour whoever sends them, and says so once", () => {
    let t = NOW;
    const limiter = createFormRateLimiter(() => t);
    for (let i = 0; i < FORM_FLOOD_LIMIT; i++) {
      expect(limiter.hit(FORM, `10.${i >> 8}.${i & 255}.0`).ok, String(i)).toBe(true);
    }
    t += 30 * 60_000;
    expect(limiter.hit(FORM, "192.0.2.0")).toEqual({
      ok: false,
      retryAfter: 1800,
      flood: true,
    });
    expect(limiter.hit(FORM, "192.0.3.0")).toEqual({
      ok: false,
      retryAfter: 1800,
      flood: false,
    });
    expect(limiter.hit(OTHER, "192.0.2.0")).toEqual({ ok: true });
    t = NOW + FORM_FLOOD_WINDOW_MS;
    expect(limiter.hit(FORM, "192.0.4.0")).toEqual({ ok: true });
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
  const keys = (answers: Record<string, unknown>) => [...visibleFieldKeys(form, answers)];

  it("shows an element without a condition, and one whose condition matches", () => {
    expect(keys({})).toEqual([
      "name",
      "team",
      "days",
      "driver",
      "no_car",
      "lift",
      "last",
      "comment",
    ]);
    expect(keys({ team: "other" })).toContain("which");
    expect(keys({ team: " other " })).toContain("which");
    expect(keys({ team: "bar" })).not.toContain("which");
    // Any chosen value of a multiselect.
    expect(keys({ days: ["fri"] })).not.toContain("weekend_note");
    expect(keys({ days: ["fri", "sun"] })).toContain("weekend_note");
    expect(keys({ days: "sat" })).toContain("weekend_note");
    // A checkbox reads `yes` when ticked and `no` when not.
    expect(keys({ lift: "yes" })).toContain("from");
    expect(keys({ lift: "on" })).not.toContain("from");
    expect(keys({ lift: true })).not.toContain("from");
  });

  it("hides a step with everything in it, and what depends on a hidden field", () => {
    const driver = keys({ driver: "yes", lift: "yes" });
    expect(driver).toEqual(expect.arrayContaining(["car", "seats", "last", "comment"]));
    // The other step is hidden, with its fields, whatever they hold.
    for (const key of ["no_car", "lift", "from"]) expect(driver).not.toContain(key);
    // A step after a hidden one shows again.
    expect(keys({ driver: "yes" })).toContain("last");
    // A condition on a field that is no select, multiselect or checkbox never matches.
    expect(keys({ driver: "yes", seats: "1" })).not.toContain("trailer");
    // A condition on a hidden field does not match, whatever was posted for it.
    const chained: FormFieldDef[] = [
      { key: "a", type: "checkbox" },
      { key: "b", type: "checkbox", showIf: { field: "a", in: ["yes"] } },
      { key: "c", type: "text", showIf: { field: "b", in: ["yes", "no"] } },
    ];
    expect([...visibleFieldKeys(chained, { b: "yes" })]).toEqual(["a"]);
    expect([...visibleFieldKeys(chained, { a: "yes" })]).toEqual(["a", "b", "c"]);
    // A condition naming a later or an unknown field hides: the schema refuses such a form.
    expect([
      ...visibleFieldKeys([{ key: "x", type: "text", showIf: { field: "y", in: ["yes"] } }], {
        y: "yes",
      }),
    ]).toEqual([]);
  });

  it("reads FormData and URLSearchParams like a plain object", () => {
    const fd = new FormData();
    fd.append("days", "fri");
    fd.append("days", "sun");
    fd.append("team", "other");
    expect([...visibleFieldKeys(form, fd)]).toEqual(keys({ days: ["fri", "sun"], team: "other" }));
    expect([...visibleFieldKeys(form, new URLSearchParams("driver=yes"))]).toEqual(
      keys({ driver: "yes" }),
    );
  });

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

describe("the form resources", () => {
  it("know where a form's translatable values are, labels inside fields included", () => {
    expect(FORM_TRANSLATABLE_PATHS).toEqual([
      "title",
      "intro",
      "fields.*.label",
      "fields.*.help",
      "fields.*.placeholder",
      "fields.*.options.*.label",
      "submitLabel",
      "successMessage",
      "successButtonLabel",
      "closedMessage",
      "consentText",
    ]);
  });
});

import { expect, it } from "vitest";
import { signInCodeMessage, signInLocale } from "../src/mail.ts";

it("writes the sign-in mail as text and HTML with the code in the subject", () => {
  const m = signInCodeMessage("042917");
  expect(m.subject).toContain("042917");
  expect(m.text).toContain("\n042917\n");
  expect(m.html).toContain('<html lang="en">');
  expect(m.html).toContain(">042917</p>");
  expect(m.html).not.toMatch(/<a |https?:/);
  // openodeon's mark, a part of the mail.
  expect(m.html).toContain('src="cid:mark@openodeon"');
  expect(m.inline.map((a) => a.cid)).toEqual(["mark@openodeon"]);
});

it("writes it in the asked language, and in English for one it does not have", () => {
  const fr = signInCodeMessage("042917", "fr-CA");
  expect(fr.subject).toContain("042917");
  expect(fr.subject).not.toBe(signInCodeMessage("042917").subject);
  expect(fr.html).toContain('<html lang="fr-CA">');
  expect(signInCodeMessage("042917", "ja").text).toBe(signInCodeMessage("042917").text);
});

it("escapes what it puts in the HTML", () => {
  expect(signInCodeMessage("<b>", 'en"><x').html).not.toMatch(/<b>|"><x/);
});

it("picks the account's language, then the browser's, then English", () => {
  expect(signInLocale("de", "fr")).toBe("de");
  expect(signInLocale(null, "ja, fr-CA;q=0.8, en;q=0.5")).toBe("fr");
  expect(signInLocale(undefined, "ja")).toBe("en");
  expect(signInLocale(null)).toBe("en");
});

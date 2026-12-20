import { expect, it } from "vitest";
import { signInCodeMessage } from "../src/mail.ts";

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

it("escapes what it puts in the HTML", () => {
  expect(signInCodeMessage("<b>", 'en"><x').html).not.toMatch(/<b>|"><x/);
});

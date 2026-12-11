/**
 * What holds for every mail the server sends, checked on one of each (`scripts/mail/samples.ts`).
 */
import { describe, expect, it } from "vitest";
import { samples } from "../scripts/mail/samples.ts";

const hrefs = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]!);

describe.each(["en", "fr"])("every mail, in %s", (locale) => {
  const all = samples(locale);

  it.each(all)("$name is plain text and HTML that say the same", ({ mail }) => {
    expect(mail.text.trim()).not.toBe("");
    expect(mail.html).toContain(`<html lang="${locale}">`);
    // Every address the HTML links to is written out in the text.
    for (const url of hrefs(mail.html!)) expect(mail.text).toContain(url.replace(/&amp;/g, "&"));
  });

  it.each(all)("$name loads nothing from another host and runs nothing", ({ mail }) => {
    expect(mail.html).not.toMatch(/<script|<link|<iframe|<form|@import|url\(|data:/i);
    const images = [...mail.html!.matchAll(/<img [^>]*src="([^"]+)"/g)].map((m) => m[1]!);
    // An image is a part of the mail, and every part is shown.
    expect(images.toSorted()).toEqual((mail.inline ?? []).map((a) => `cid:${a.cid}`).toSorted());
    for (const image of mail.html!.match(/<img [^>]*>/g) ?? []) expect(image).toMatch(/ alt="/);
  });

  it.each(all)("$name sets its ground and its text colour together", ({ mail }) => {
    // Light inline, on <body> and on the column; dark in the one rule. Never one without the other.
    expect(
      mail.html!.match(/class="page" style="[^"]*background:#ffffff;color:#2a2b2e/g),
    ).toHaveLength(2);
    expect(mail.html).toContain(".page{background:#1b1c1e!important;color:#ededeb!important}");
  });

  it.each(all)("$name reads without its <style>", ({ mail }) => {
    // The one rule is the dark counterpart of colours set inline.
    const styles = mail.html!.match(/<style>[\s\S]*?<\/style>/g) ?? [];
    expect(styles).toHaveLength(1);
    expect(styles[0]).toMatch(/^<style>@media \(prefers-color-scheme:dark\)\{.*\}<\/style>$/);
  });

  it.each(all.filter((s) => s.name === "sign-in" || s.name === "device-code"))(
    "$name gives its code alone on a line, with nothing to click",
    ({ mail }) => {
      const code = /\d{6}/.exec(mail.subject)![0];
      expect(mail.text).toContain(`\n${code}\n`);
      expect(mail.html).toMatch(new RegExp(`<p [^>]*>${code}</p>`));
      expect(mail.html).not.toMatch(/<a |https?:/);
    },
  );

  it("writes no other number than the code in the sign-in mail", () => {
    const { mail } = all.find((s) => s.name === "sign-in")!;
    expect(mail.text.match(/\d+/g)).toEqual(["042917"]);
  });
});

it("heads a mail to staff with openodeon's mark and a buyer's with the event's name", () => {
  const by = Object.fromEntries(samples().map((s) => [s.name, s.mail]));
  for (const name of ["sign-in", "invitation", "form", "dispute-created"]) {
    expect(by[name]!.inline?.[0]?.cid).toBe("mark@openodeon");
  }
  for (const name of ["confirmation", "refund", "lookup", "device-code", "holders"]) {
    expect(by[name]!.html).toContain(">Solstice Festival 2027</p>");
    expect(by[name]!.html).not.toContain("mark@openodeon");
  }
});

it("keeps what a person typed as text", () => {
  const all = samples();
  const form = all.find((s) => s.name === "form")!.mail;
  expect(form.html).toContain("I can drive a van.<br>I was at the bar");
  const holders = all.find((s) => s.name === "holders")!.mail;
  expect(holders.html).toContain("Doors open at 19:30.<br>Your tickets stay valid");
});

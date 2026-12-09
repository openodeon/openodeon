import { encodeFieldErrors, fixtureForm } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { autocompleteFor } from "../../src/blocks/form.tsx";
import { renderBlock, routeFeeds } from "../../src/index.ts";
import {
  fixtureContext,
  fixtureData,
  fixtureFeeds,
  fixtureSnapshot,
  goldenBlock,
  pretty,
  render as renderPage,
} from "../harness.ts";

goldenBlock("form");

const ID = fixtureForm.id;
/** The fixture form as the shared `forms` feed of a locale serves it. */
const formItem = (locale: string) => fixtureFeeds(locale).forms![0]!;
const block = (variant?: string, props: Record<string, unknown> = {}, id = "b") => ({
  id,
  type: "form@1",
  ...(variant ? { variant } : {}),
  props: { formId: ID, ...props },
});
const render = (query = "", locale = "en") =>
  renderBlock(fixtureContext(locale, { query }), block());

describe("autocomplete hints", () => {
  it("maps the type and common keys, and guesses nothing else", () => {
    expect(autocompleteFor("contact", "email")).toBe("email");
    expect(autocompleteFor("name", "text")).toBe("name");
    expect(autocompleteFor("First_Name", "text")).toBe("given-name");
    expect(autocompleteFor("surname", "text")).toBe("family-name");
    expect(autocompleteFor("phone", "text")).toBe("tel");
    expect(autocompleteFor("company", "text")).toBe("organization");
    expect(autocompleteFor("zip", "text")).toBe("postal-code");
    expect(autocompleteFor("message", "textarea")).toBeUndefined();
  });
});

describe("form@1", () => {
  it("renders nothing for a form that is not in the feed", () => {
    const props = { heading: "Contact", formId: "f0a00000-0000-4000-8000-00000000dead" };
    expect(renderBlock(fixtureContext(), block(undefined, props))).toBe("");
  });

  it("asks the caller for the forms feed", () => {
    expect(routeFeeds(fixtureSnapshot("en"), "/")).toContain("forms");
  });

  it("posts to the site with the handler's hidden inputs", () => {
    const html = render();
    expect(html).toMatch(
      /^<section data-block-id="b" class="band form form-card form-dark" id="form-contact">/,
    );
    expect(html).toContain(
      `<form class="form-fields" method="post" action="/_/forms/${ID}" data-odeon-form="${ID}" data-odeon-form-challenge="/_/forms/${ID}/challenge" data-odeon-form-messages="{`,
    );
    expect(html).toContain(
      '<div class="form-hp" aria-hidden="true"><input type="text" name="_hp" tabindex="-1" autocomplete="off"/></div>',
    );
    expect(html).toContain('<input type="hidden" name="_next" value="/"/>');
    expect(html).toContain('<input type="hidden" name="_pow" value=""/>');
    // The page's locale, which the site's handler forwards to the server.
    expect(html).toContain('<input type="hidden" name="_locale" value="en"/>');
    expect(render("", "ar")).toContain('<input type="hidden" name="_locale" value="ar"/>');
    expect(html).toContain(
      '<button class="cta" type="submit" data-odeon-busy-text="Sending…">Send</button>',
    );
    expect(html).toContain(
      '<noscript><p class="form-noscript">Sending this form needs JavaScript.</p></noscript>',
    );
    // No outcome in the query: no notice.
    expect(html).not.toMatch(/form-error|form-success|form-closed|aria-invalid/);
  });

  it("renders each field as its label, help, control and error hooks", () => {
    const html = render();
    expect(html).toContain('<p class="form-required-note">Fields marked * are required.</p>');
    expect(html).toContain(
      '<div class="form-field" data-odeon-field="name" data-odeon-field-type="text" data-odeon-required=""><label for="form-contact-name">Your name<span class="form-required" aria-hidden="true"> *</span></label><input type="text" maxlength="5000" placeholder="Ada Lovelace" autocomplete="name" id="form-contact-name" name="name" required=""/></div>',
    );
    expect(html).toContain(
      '<input type="email" maxlength="254" autocomplete="email" id="form-contact-email" name="email" required=""/>',
    );
    // A phone number: the help under the label describes the control.
    expect(html).toContain(
      '<label for="form-contact-phone">Phone</label><p class="form-help" id="form-contact-phone-help">Only if you prefer a call.</p><input type="tel" inputmode="tel" maxlength="30" autocomplete="tel" id="form-contact-phone" name="phone" aria-describedby="form-contact-phone-help"/>',
    );
    // A number is typed as text on the decimal keypad; its bounds and its condition are hooks.
    expect(html).toContain(
      '<div class="form-field" data-odeon-field="tickets" data-odeon-field-type="number" data-odeon-min="1" data-odeon-max="10" data-odeon-range-text="Enter a number between 1 and 10." data-odeon-show-if="topic" data-odeon-show-in="[&quot;tickets&quot;]"><label for="form-contact-tickets">How many tickets?</label><input type="text" inputmode="decimal" maxlength="30" id="form-contact-tickets" name="tickets"/></div>',
    );
    expect(html).toContain('<input type="date" id="form-contact-arrival" name="arrival"/>');
    expect(html).toContain(
      '<textarea rows="5" maxlength="5000" id="form-contact-message" name="message" required=""></textarea>',
    );
    expect(html).toContain(
      '<div class="form-field form-check" data-odeon-field="newsletter" data-odeon-field-type="checkbox"><input type="checkbox" value="yes" id="form-contact-newsletter" name="newsletter"/><label for="form-contact-newsletter">Send me news</label></div>',
    );
    // Every control has a label that points at it.
    const ids = [...html.matchAll(/<(?:input|select|textarea)[^>]* id="([^"]+)"/g)].map(
      (m) => m[1],
    );
    expect(ids).toHaveLength(13);
    for (const id of ids) expect(html).toContain(`<label for="${id}">`);
  });

  it("draws one choice as radio cards or a dropdown, and several as toggles", () => {
    const html = render();
    // An optional choice shown as a list: a group of radio buttons under one name.
    expect(html).toContain(
      '<fieldset class="form-field form-group" id="form-contact-topic" role="radiogroup" data-odeon-field="topic" data-odeon-field-type="select"><legend>Topic</legend><div class="form-choices">' +
        '<div class="form-choice"><input type="radio" id="form-contact-topic-0" name="topic" value="tickets"/><label for="form-contact-topic-0">Tickets</label></div>' +
        '<div class="form-choice"><input type="radio" id="form-contact-topic-1" name="topic" value="press"/><label for="form-contact-topic-1">Press</label></div>' +
        "</div></fieldset>",
    );
    expect(html).toContain(
      '<fieldset class="form-field form-group" id="form-contact-days" data-odeon-field="days" data-odeon-field-type="multiselect"><legend>Days you are coming</legend><div class="form-pills">' +
        '<div class="form-pill"><input type="checkbox" id="form-contact-days-0" name="days" value="friday"/><label for="form-contact-days-0">Friday</label></div>',
    );
    // As a dropdown: an empty option first, so a required choice must be made.
    const ctx = fixtureContext();
    const form = formItem("en");
    const fields = form.fields.map((f) =>
      f.key === "topic" ? { ...f, display: "dropdown" as const, required: true } : f,
    );
    ctx.data = { ...ctx.data, get: (() => ({ ...form, fields })) as never };
    expect(renderBlock(ctx, block())).toContain(
      '<span class="form-select"><select id="form-contact-topic" name="topic" required=""><option value="">Choose…</option><option value="tickets">Tickets</option><option value="press">Press</option></select></span>',
    );
  });

  it("says that a required group is required to a screen reader, as a lone control does", () => {
    const ctx = fixtureContext();
    const form = formItem("en");
    const fields = form.fields.map((f) =>
      f.key === "topic" || f.key === "days" ? { ...f, required: true } : f,
    );
    ctx.data = { ...ctx.data, get: (() => ({ ...form, fields })) as never };
    const html = renderBlock(ctx, block());
    // The star is for the eye. A group of checkboxes says it in its name, a radio group in ARIA.
    expect(html).toContain(
      '<legend>Days you are coming<span class="form-required" aria-hidden="true"> *</span><span class="visually-hidden"> (required)</span></legend>',
    );
    expect(html).toContain(
      'id="form-contact-topic" role="radiogroup" aria-required="true" data-odeon-field="topic"',
    );
    expect(html).toContain(
      '<legend>Topic<span class="form-required" aria-hidden="true"> *</span></legend>',
    );
    expect(html).toContain(
      '<input type="radio" id="form-contact-topic-0" name="topic" value="tickets" required=""/>',
    );
    // A checkbox says it in its label too: browsers do not expose its `required`.
    expect(html).toContain(
      '</span><span class="form-required" aria-hidden="true"> *</span><span class="visually-hidden"> (required)</span></label></div>',
    );
    expect(html.match(/\(required\)/g)).toHaveLength(2);
    // An optional group says nothing of the kind.
    expect(render()).not.toMatch(/aria-required/);
    expect(render().match(/\(required\)/g)).toHaveLength(1);
  });

  it("groups the elements by step, every step in the document, and draws an info as a heading", () => {
    const html = render();
    // The progress line and the buttons between steps are the runtime's to show.
    expect(html).toContain(
      '<div class="form-progress" data-odeon-form-progress="" hidden=""><p class="form-progress-text" id="form-contact-progress" tabindex="-1" data-odeon-form-progress-text="Step {step} of {total}"></p><div class="form-progress-bar" data-odeon-form-progress-bar="" aria-hidden="true"></div></div>',
    );
    // The first step has no title; the second is the `step` element's.
    expect(html.match(/data-odeon-form-step=""/g)).toHaveLength(2);
    expect(html).toContain(
      '<div class="form-step" data-odeon-form-step=""><div class="form-field"',
    );
    expect(html).toContain(
      '<div class="form-step" id="form-contact-question" role="group" aria-labelledby="form-contact-question-title" data-odeon-form-step="" data-odeon-field="question" data-odeon-field-type="step"><h3 class="form-step-title" id="form-contact-question-title" tabindex="-1" aria-describedby="form-contact-progress">Your question</h3>',
    );
    // In a page the block's heading is an h2: a step's title is one below it.
    expect(html).not.toMatch(/<h2 class="form-(step|info)-title"/);
    // Under a step's title an info is one level down.
    expect(html).toContain(
      '<div class="form-info" id="form-contact-answer_time" data-odeon-field="answer_time" data-odeon-field-type="info"><h4 class="form-info-title">When we answer</h4><p class="form-info-text">We answer within two working days.</p></div>',
    );
    expect(html).toContain(
      '<div class="form-actions"><button class="cta cta-secondary" type="button" data-odeon-form-back="" hidden="">Back</button><button class="cta" type="button" data-odeon-form-continue="" hidden="">Continue</button><button class="cta" type="submit" data-odeon-busy-text="Sending…">Send</button></div>',
    );
    // Without a `step` element: no step, no progress line, no button but the submit.
    const ctx = fixtureContext();
    const form = formItem("en");
    const fields = form.fields.filter((f) => f.type !== "step");
    ctx.data = { ...ctx.data, get: (() => ({ ...form, fields })) as never };
    const plain = renderBlock(ctx, block());
    expect(plain).not.toMatch(/data-odeon-form-(step|progress|back|continue)/);
    expect(plain).toContain('<h3 class="form-info-title">When we answer</h3>');
  });

  it("writes the server's messages for the runtime's own checks", () => {
    const messages = /data-odeon-form-messages="([^"]+)"/.exec(render())![1]!;
    expect(JSON.parse(messages.replaceAll("&quot;", '"'))).toEqual({
      required: "This field is required.",
      email: "Enter a valid email address.",
      option: "Choose one of the options.",
      too_long: "This text is too long.",
      consent: "Your agreement is needed to send this form.",
      phone: "Enter a valid phone number.",
      number: "Enter a number.",
      range: "This number is outside the allowed range.",
      date: "Enter a valid date.",
    });
  });

  it("shows the consent box with its text as inline markdown, required", () => {
    const html = render();
    expect(html).toContain(
      '<div class="form-field form-check form-consent" data-odeon-field="_consent" data-odeon-field-type="consent"><input type="checkbox" id="form-contact-consent" name="_consent" value="yes" required=""/><label for="form-contact-consent"><span>I accept the <a href="https://festival.example/privacy" rel="noopener">privacy notice</a>.</span><span class="form-required" aria-hidden="true"> *</span><span class="visually-hidden"> (required)</span></label></div>',
    );
    const ctx = fixtureContext();
    const { consentText: _c, ...bare } = formItem("en");
    ctx.data = { ...ctx.data, get: (() => bare) as never };
    expect(renderBlock(ctx, block())).not.toContain("_consent");
  });

  it("uses default texts when the form has none", () => {
    const { submitLabel: _s, successMessage: _m, ...bare } = formItem("en");
    const withForm = (query: string) => {
      const ctx = fixtureContext("en", { query });
      ctx.data = { ...ctx.data, get: (() => ({ ...bare, fields: [bare.fields[0]] })) as never };
      return renderBlock(ctx, block());
    };
    expect(withForm("")).toContain(
      '<div class="form-actions"><button class="cta" type="submit" data-odeon-busy-text="Sending…">Send</button></div>',
    );
    expect(withForm("sent=contact")).toContain("Thank you. Your message has been sent.");
  });

  it("shows the success message in place of the form after sent", () => {
    const html = render("sent=contact");
    // The form's button under the message: a path of the website, under the locale's prefix.
    expect(html).toContain(
      `<div class="form-success" role="status" tabindex="-1" data-odeon-form-sent="${ID}"><div class="md"><p>Thank you, we will answer <strong>soon</strong>.</p></div><p class="form-success-action"><a class="cta" href="/programme">Back to the programme</a></p></div>`,
    );
    expect(render("sent=contact", "fr")).toContain(
      '<a class="cta" href="/fr/programme">Retour au programme</a>',
    );
    expect(html).not.toContain("<form");
    expect(html).toContain('id="form-contact"');
    // The outcome of another form is not this one's.
    expect(render("sent=newsletter")).toContain("<form");
    expect(render("sent=newsletter")).not.toContain("form-success");
    expect(render("error=newsletter&fields=name:required")).not.toMatch(/form-error|aria-invalid/);
  });

  it("draws no success button for an address that is neither https nor a path of the site", () => {
    const withUrl = (successButtonUrl: string) => {
      const ctx = fixtureContext("en", { query: "sent=contact" });
      ctx.data = {
        ...ctx.data,
        get: (() => ({ ...formItem("en"), successButtonUrl })) as never,
      };
      return renderBlock(ctx, block());
    };
    for (const bad of [
      "javascript:alert(1)",
      "JAVASCRIPT:alert(1)",
      "http://tickets.example/",
      "//evil.example/x",
      "/\\evil.example",
      "data:text/html,x",
      "https://",
      "programme",
    ]) {
      const html = withUrl(bad);
      expect(html, bad).toContain("form-success");
      expect(html, bad).not.toContain("form-success-action");
      expect(html, bad).not.toContain("<a ");
    }
    expect(withUrl("https://tickets.example/buy")).toContain('href="https://tickets.example/buy"');
  });

  it("names the form's redirectUrl under the message, and sends the page there from its head", () => {
    const change = (s: ReturnType<typeof fixtureSnapshot>) => {
      s.pages![1]!.blocks.push(block() as never);
    };
    const sentWith = (redirectUrl: string | undefined, query = "sent=contact", preview = false) => {
      const data = fixtureData("en");
      const form = { ...formItem("en"), ...(redirectUrl ? { redirectUrl } : {}) };
      return renderPage("/legal", {
        change,
        query,
        data: {
          ...data,
          get: ((feed: string, id: string) =>
            feed === "forms" ? form : data.get(feed as never, id)) as never,
        },
        ...(preview ? { preview: { base: "/_/preview/tok" } } : {}),
      }).html;
    };
    const url = 'https://tickets.example/thanks?from=form&x=a b"c';
    const html = sentWith(url);
    expect(html).toContain(
      '<meta http-equiv="refresh" content="0;url=https://tickets.example/thanks?from=form&amp;x=a%20b%22c"/>',
    );
    // The message meanwhile, and a link for a browser that does not follow the head.
    expect(html).toContain("Thank you, we will answer <strong>soon</strong>.");
    expect(html).toContain(
      '<p class="form-success-action form-forward" data-odeon-form-forward=""><span>You are being taken to the next page.</span><a class="cta" href="https://tickets.example/thanks?from=form&amp;x=a b&quot;c">Continue</a></p>',
    );
    // Only the form's own address, only as https, only on its sent page.
    expect(sentWith(undefined)).not.toMatch(/http-equiv|data-odeon-form-forward/);
    for (const bad of ["http://tickets.example/", "javascript:alert(1)", "/programme"]) {
      expect(sentWith(bad), bad).not.toMatch(/http-equiv|data-odeon-form-forward/);
    }
    expect(sentWith(url, "")).not.toMatch(/http-equiv|data-odeon-form-forward/);
    expect(sentWith(url, "sent=newsletter")).not.toMatch(/http-equiv|data-odeon-form-forward/);
    expect(sentWith(url, "error=contact&reason=server")).not.toMatch(
      /http-equiv|data-odeon-form-forward/,
    );
    const tampered = sentWith(
      url,
      "sent=contact&redirect=https://evil.example&url=https://evil.example&next=//evil.example",
    );
    expect(tampered).not.toContain("evil.example");
    // A preview names the address and stays.
    const previewed = sentWith(url, "sent=contact", true);
    expect(previewed).not.toContain("http-equiv");
    expect(previewed).toContain("form-forward");
  });

  it("links the success button to an https address as it is, and under the preview's base", () => {
    const withUrl = (url: string | undefined, preview = false) => {
      const ctx = fixtureContext("en", { query: "sent=contact" });
      if (preview) ctx.preview = { base: "/_/preview/tok", as: "after" };
      const { successButtonUrl: _u, ...form } = formItem("en");
      ctx.data = {
        ...ctx.data,
        get: (() => ({ ...form, ...(url ? { successButtonUrl: url } : {}) })) as never,
      };
      return renderBlock(ctx, block());
    };
    expect(withUrl("https://tickets.example/buy?x=1")).toContain(
      '<a class="cta" href="https://tickets.example/buy?x=1">Back to the programme</a>',
    );
    expect(withUrl("/programme", true)).toContain(
      '<a class="cta" href="/_/preview/tok/programme?as=after">',
    );
    expect(withUrl(undefined)).not.toContain("form-success-action");
  });

  it("shows the closed notice in place of the fields once the form has closed", () => {
    const closing = (closesAt: string, query = "", message = true) => {
      const ctx = fixtureContext("en", { query });
      const changes: number[] = [];
      ctx.changesAt = (at) => changes.push(at);
      const { closedMessage, ...form } = formItem("en");
      ctx.data = {
        ...ctx.data,
        get: (() => ({ ...form, closesAt, ...(message ? { closedMessage } : {}) })) as never,
      };
      return { html: renderBlock(ctx, block(undefined, { heading: "Contact" })), changes };
    };
    // At the closing instant and after it: the notice, under the heading.
    for (const at of ["2027-07-10T12:00:00Z", "2027-07-01T00:00:00Z"]) {
      const { html, changes } = closing(at);
      expect(html).toContain(
        `<h2 class="block-heading">Contact</h2><div class="form-closed" data-odeon-form-closed="${ID}"><p>This form is closed.</p></div>`,
      );
      expect(html).not.toContain("<form");
      expect(changes).toEqual([]);
    }
    expect(closing("2027-07-01T00:00:00Z", "", false).html).toContain(
      "<p>This form is closed.</p>",
    );
    // Before it: the form, and the caller learns when the page changes.
    const open = closing("2027-07-10T12:00:01Z");
    expect(open.html).toContain("<form");
    expect(open.changes).toEqual([Date.parse("2027-07-10T12:00:01Z")]);
    // A message that was sent is thanked for, whatever happened to the form since.
    expect(closing("2027-07-01T00:00:00Z", "sent=contact").html).toContain("form-success");
  });

  it("shows the closed notice where the redirect lands after a post the form refused", () => {
    const html = render("error=contact&reason=closed");
    expect(html).toContain(
      `<div class="form-closed" data-odeon-form-closed="${ID}" id="form-contact-error" role="alert" tabindex="-1" data-odeon-form-error=""><p>This form is closed.</p></div>`,
    );
    expect(html).not.toContain("<form");
  });

  it("says in its bounds what a number out of range should be", () => {
    const html = render("error=contact&fields=tickets:range,days:required");
    expect(html).toContain(
      '<li><a href="#form-contact-tickets">How many tickets?: Enter a number between 1 and 10.</a></li>',
    );
    // A group is linked by its first input, and described on its fieldset.
    expect(html).toContain(
      '<li><a href="#form-contact-days-0">Days you are coming: This field is required.</a></li>',
    );
    expect(html).toContain(
      '<fieldset class="form-field form-group" id="form-contact-days" aria-describedby="form-contact-days-error"',
    );
    expect(html).toContain(
      '<input type="checkbox" id="form-contact-days-0" name="days" value="friday" aria-invalid="true"/>',
    );
    expect(html).toContain(
      '<p class="form-field-error" id="form-contact-days-error">This field is required.</p></fieldset>',
    );
  });

  it("reports the closing of a form on a page as the render's next change", () => {
    const at = "2027-07-11T09:00:00.000Z";
    const data = fixtureData("en");
    const result = renderPage("/", {
      data: {
        ...data,
        get: ((feed: string, id: string) => {
          const item = data.get(feed as "forms", id);
          return feed === "forms" && item ? { ...item, closesAt: at } : item;
        }) as never,
      },
    });
    expect(result.nextChange).toBe(at);
    expect(renderPage("/").nextChange).toBeUndefined();
  });

  it("shows a summary linked to the fields the server refused", () => {
    const fields = encodeFieldErrors([
      { key: "_consent", code: "consent" },
      { key: "message", code: "too_long" },
      { key: "email", code: "email" },
      { key: "name", code: "required" },
      { key: "topic", code: "option" },
    ]);
    const html = render(`error=contact&fields=${encodeURIComponent(fields)}`);
    // In the form's order, with a focus target the redirect's fragment names.
    expect(html).toContain(
      '<div class="form-error" id="form-contact-error" role="alert" tabindex="-1" data-odeon-form-error="" data-odeon-form-error-text="The form could not be sent. Please check your answers and try again."><p>Please correct the following:</p><ul>' +
        '<li><a href="#form-contact-name">Your name: This field is required.</a></li>' +
        '<li><a href="#form-contact-email">Email: Enter a valid email address.</a></li>' +
        '<li><a href="#form-contact-topic-0">Topic: Choose one of the options.</a></li>' +
        '<li><a href="#form-contact-message">Message: This text is too long.</a></li>' +
        '<li><a href="#form-contact-consent">Your agreement is needed to send this form.</a></li>' +
        "</ul></div>",
    );
    expect(html).toContain(
      'id="form-contact-name" name="name" required="" aria-invalid="true" aria-describedby="form-contact-name-error"/><p class="form-field-error" id="form-contact-name-error">This field is required.</p>',
    );
    expect(html).toContain(
      'name="_consent" value="yes" required="" aria-invalid="true" aria-describedby="form-contact-consent-error"/>',
    );
    // A group of radio buttons: the summary links to its first one.
    expect(html).toContain(
      '<li><a href="#form-contact-topic-0">Topic: Choose one of the options.</a></li>',
    );
    // Every link of the summary and every description leads to an element of the page.
    for (const [, id] of html.matchAll(/(?:href="#|aria-describedby=")([^"]+)"/g)) {
      expect(html).toContain(` id="${id}"`);
    }
    // A field the server did not name is not marked.
    expect(html).not.toContain('name="newsletter" aria-invalid');
    // Four controls and the two radio buttons of the topic.
    expect(html.match(/aria-invalid="true"/g)).toHaveLength(6);
    // The form is there to correct.
    expect(html).toContain("<form");
  });

  it("drops what the form does not have from a hand-written fields parameter", () => {
    const html = render("error=contact&fields=nope:required,name:%3Cscript%3E,email:email");
    expect(html.match(/<li>/g)).toHaveLength(1);
    expect(html).toContain("Email: Enter a valid email address.");
    expect(html).not.toContain("<script");
  });

  it("says why when the reason is not a field", () => {
    const note = (query: string) =>
      /<div class="form-error"[^>]*><p>([^<]+)<\/p>/.exec(render(query))?.[1];
    expect(note("error=contact&reason=verify")).toBe(
      "We could not verify your submission. Please send the form again.",
    );
    expect(note("error=contact&reason=rate")).toBe(
      "Too many submissions. Please wait a few minutes and try again.",
    );
    expect(note("error=contact&reason=server")).toBe(
      "Something went wrong on our side. Please try again later.",
    );
    expect(note("error=contact")).toBe(
      "The form could not be sent. Please check your answers and try again.",
    );
    expect(note("error=contact&reason=other")).toBe(
      "The form could not be sent. Please check your answers and try again.",
    );
    // A reason takes no field list.
    expect(render("error=contact&reason=verify&fields=name:required")).not.toMatch(
      /<li>|aria-invalid/,
    );
  });

  it("never echoes a query value, and returns to this page without the outcome", () => {
    const ctx = fixtureContext("fr", {
      query: 'error=contact&fields=name:required&reason="><script>&day=2027-07-10&page=2&sent=x',
    });
    ctx.path = "/programme";
    const html = renderBlock(ctx, block());
    expect(html).not.toContain("<script");
    expect(html).toContain(
      '<input type="hidden" name="_next" value="/fr/programme?day=2027-07-10&amp;page=2"/>',
    );
    // Host-level: no locale prefix on the post target.
    expect(html).toContain(`action="/_/forms/${ID}"`);
    expect(html).toContain("Votre nom");
  });

  it("posts under the preview base in a preview, and returns to the preview", () => {
    const ctx = fixtureContext();
    ctx.preview = { base: "/_/preview/tok", as: "after" };
    const html = renderBlock(ctx, block());
    expect(html).toContain(`action="/_/preview/tok/_/forms/${ID}"`);
    expect(html).toContain(`data-odeon-form-challenge="/_/preview/tok/_/forms/${ID}/challenge"`);
    expect(html).toContain('name="_next" value="/_/preview/tok/?as=after"');
  });

  it("gives a second block of the same form its own ids", () => {
    const blocks = [block("card", {}, "one"), block("inline", {}, "two")];
    const ctx = fixtureContext("en", {
      query: "error=contact&fields=name:required",
      change: (s) => {
        s.pages![0]!.blocks = blocks as never;
      },
    });
    const first = renderBlock(ctx, blocks[0]!);
    const second = renderBlock(ctx, blocks[1]!);
    expect(first).toContain('id="form-contact"');
    expect(first).toContain('id="form-contact-error"');
    expect(second).toContain('class="band form form-inline form-dark" id="form-contact-two"');
    expect(second).toContain('id="form-contact-two-error"');
    expect(second).toContain('<a href="#form-contact-two-name">');
    const ids = (html: string) => [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
    const all = [...ids(first), ...ids(second)];
    expect(new Set(all).size).toBe(all.length);
  });

  it("makes the page no-store and reads the outcome in a whole render", () => {
    const change = (s: ReturnType<typeof fixtureSnapshot>) => {
      s.pages![1]!.blocks.push(block() as never);
    };
    const plain = renderPage("/legal", { change });
    expect(plain.noStore).toBe(false);
    expect(plain.html).toContain('id="form-contact"');
    const sent = renderPage("/legal", { change, query: "sent=contact&utm_source=x" });
    expect(sent.noStore).toBe(true);
    expect(sent.cacheQuery).toBe("sent=contact");
    expect(sent.html).toContain("Thank you, we will answer <strong>soon</strong>.");
  });
});

describe("form@1 golden HTML of the outcomes", () => {
  const states = {
    sent: "sent=contact",
    closed: "error=contact&reason=closed",
    "error-fields": "error=contact&fields=name:required,email:email,_consent:consent",
    "error-verify": "error=contact&reason=verify",
  };
  for (const [name, query] of Object.entries(states)) {
    for (const locale of ["en", "ar"]) {
      it(`${name} in ${locale}`, async () => {
        const html = renderBlock(fixtureContext(locale, { query }), block());
        await expect(pretty(html)).toMatchFileSnapshot(
          `golden/form/state-${name}.${locale}.html.golden`,
        );
      });
    }
  }

  it("closed by its date in en", async () => {
    const ctx = fixtureContext("en");
    const form = { ...formItem("en"), closesAt: "2027-07-01T00:00:00Z" };
    ctx.data = { ...ctx.data, get: (() => form) as never };
    await expect(pretty(renderBlock(ctx, block()))).toMatchFileSnapshot(
      "golden/form/state-closed-date.en.html.golden",
    );
  });
});

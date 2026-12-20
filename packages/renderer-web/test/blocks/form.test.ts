import { encodeFieldErrors, fixtureForm } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { renderBlock } from "../../src/index.ts";
import { fixtureContext, fixtureFeeds } from "../harness.ts";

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

describe("form@1", () => {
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
});

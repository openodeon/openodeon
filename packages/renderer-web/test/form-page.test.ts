import { fixtureForm, fixtureLayoutSnapshot, type LayoutSnapshot } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { renderFormPage, type FormPageInput } from "../src/index.ts";
import { fixtureData, fixtureFeeds, fixtureSnapshot, NOW, translator, URLS } from "./harness.ts";

const formItem = (locale: string) => fixtureFeeds(locale).forms![0]!;
const NAME = "Fest";

/** The fixture site in a locale, with the event's name the server flattens into it. */
const webSnapshot = (locale = "en", change?: (s: LayoutSnapshot) => void) =>
  fixtureSnapshot(locale, (s) => {
    s.event.name = NAME;
    change?.(s);
  });

/** The fixture event's app snapshot as the site reads it when the event has no site. */
function appSnapshot(change?: (s: LayoutSnapshot) => void): LayoutSnapshot {
  const snapshot = structuredClone({
    ...fixtureLayoutSnapshot,
    event: { ...webSnapshot().event },
  });
  change?.(snapshot);
  return snapshot;
}

function page(options: Partial<FormPageInput> = {}) {
  const snapshot = options.snapshot ?? webSnapshot();
  return renderFormPage({
    snapshot,
    form: formItem(snapshot.locale),
    data: fixtureData(snapshot.locale),
    base: "",
    path: `/form/${fixtureForm.key}`,
    now: NOW,
    urls: URLS,
    assets: { js: "site.js", trackers: "trackers.js", insights: "insights.js" },
    t: translator(snapshot.locale),
    ...options,
  });
}

describe("the form's own page", () => {
  it("shows the event's name, the form's title and intro, and the form posting `link` to itself", () => {
    const form = {
      ...formItem("en"),
      title: "Volunteer",
      intro: "Join **us**.",
    };
    const { html, noStore } = page({ form });
    expect(noStore).toBe(false);
    expect(html).toContain('<meta name="robots" content="noindex"/>');
    expect(html).toContain(`<title>Volunteer · ${NAME}</title>`);
    expect(html).toContain('<h1 class="h2 form-title">Volunteer</h1>');
    expect(html).toContain("<strong>us</strong>");
    expect(html).toContain(`action="/_/forms/${form.id}"`);
    expect(html).toContain(`data-odeon-form-challenge="/_/forms/${form.id}/challenge"`);
    expect(html).toContain(`name="_next" value="/form/${form.key}"`);
    expect(html).toContain('name="_source" value="link"');
    expect(html).toContain('<script type="module" src="/_/assets/site.js">');
    expect(html).toContain("<noscript>");
  });
});

describe("where the success button leads and when the page changes", () => {
  it("links a path only on the hostnames of a published site", () => {
    const query = `sent=${fixtureForm.key}`;
    expect(page({ query }).html).toContain('<a class="cta" href="/programme">');
    expect(page({ query, snapshot: webSnapshot("fr") }).html).toContain(
      '<a class="cta" href="/fr/programme">',
    );
    expect(page({ query, snapshot: appSnapshot() }).html).not.toContain(
      'class="form-success-action"',
    );
    expect(page({ query, base: "/form/e1" }).html).not.toContain('class="form-success-action"');
  });

  it("is closed from `closesAt` on, and says before it when it changes", () => {
    const form = formItem("en");
    const open = page({ form: { ...form, closesAt: "2027-07-10T13:00:00Z" } });
    expect(open.nextChange).toBe("2027-07-10T13:00:00.000Z");
    expect(open.html).toContain("<form");
    const closed = page({
      form: { ...form, closesAt: "2027-07-10T12:00:00Z" },
    });
    expect(closed.nextChange).toBeUndefined();
    expect(closed.html).toContain("data-odeon-form-closed");
    expect(closed.html).not.toContain("<form");
    expect(page().nextChange).toBeUndefined();
  });
});

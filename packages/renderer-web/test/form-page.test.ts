import {
  contrastRatio,
  fixtureForm,
  fixtureLayoutSnapshot,
  MIN_NON_TEXT_CONTRAST,
  type LayoutSnapshot,
} from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import { isDark } from "../src/app/tokens.ts";
import { withoutCss } from "./documents.ts";
import { formPageLook, schemeTheme } from "../src/form-page.tsx";
import { renderFormPage, renderFormPreview, type FormPageInput } from "../src/index.ts";
import {
  fixtureData,
  fixtureFeeds,
  fixtureSnapshot,
  NOW,
  pretty,
  translator,
  URLS,
} from "./harness.ts";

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

  it("has no menu, no footer, no trackers and no page counters", () => {
    const { html } = page({
      snapshot: webSnapshot("en", (s) => {
        s.site!.trackers = [{ id: "t1", kind: "plausible", domain: "festival.example" }] as never;
        s.site!.measurement = true;
      }),
    });
    for (const absent of [
      "data-odeon-nav",
      "data-odeon-menu",
      "<footer",
      "<nav",
      "odeon-trackers",
      "data-odeon-consent",
      "trackers.js",
      "odeon-insights",
      "insights.js",
      'rel="canonical"',
    ]) {
      expect(html, absent).not.toContain(absent);
    }
  });

  it("shows the event's name without a title, and the outcome of a post", () => {
    const name = NAME;
    const plain = page();
    expect(plain.html).toContain(`<title>${name}</title>`);
    expect(plain.html).toContain(`<h1 class="h2 form-title">${name}</h1>`);
    const sent = page({ query: `sent=${fixtureForm.key}` });
    expect(sent.noStore).toBe(true);
    expect(sent.html).toContain("data-odeon-form-sent");
    const failed = page({ query: `error=${fixtureForm.key}&reason=rate` });
    expect(failed.noStore).toBe(true);
    expect(failed.html).toContain(`id="form-${fixtureForm.key}-error"`);
  });

  it("heads the document in order: the title, a step's title under it, an info under that", () => {
    const { html } = page();
    expect(html).toContain('<h2 class="form-step-title" id="form-contact-question-title"');
    expect(html).toContain('<h3 class="form-info-title">When we answer</h3>');
    expect(html).not.toMatch(/<h4/);
    // Without steps an info is right under the title.
    const form = formItem("en");
    const plain = page({
      form: { ...form, fields: form.fields.filter((f) => f.type !== "step") },
    });
    expect(plain.html).toContain('<h2 class="form-info-title">When we answer</h2>');
    expect(plain.html).not.toMatch(/<h[34]/);
  });

  it("sends the visitor on to the form's redirectUrl from the sent page, and names it", () => {
    const form = {
      ...formItem("en"),
      redirectUrl: "https://tickets.example/thanks?from=form",
    };
    const meta =
      '<meta http-equiv="refresh" content="0;url=https://tickets.example/thanks?from=form"/>';
    const sent = page({ form, query: `sent=${form.key}` }).html;
    expect(sent).toContain(meta);
    expect(sent).toContain("data-odeon-form-sent");
    expect(sent).toContain(
      '<a class="cta" href="https://tickets.example/thanks?from=form">Continue</a>',
    );
    // Not before the form is sent, not for another form's outcome, not after a refusal.
    for (const query of ["", "sent=other", `error=${form.key}&reason=server`]) {
      expect(page({ form, query }).html, query).not.toMatch(/http-equiv|data-odeon-form-forward/);
    }
    // Nothing of the request names the address.
    const tampered = page({
      form,
      query: `sent=${form.key}&redirectUrl=https://evil.example&url=https://evil.example`,
    }).html;
    expect(tampered).toContain(meta);
    expect(tampered).not.toContain("evil.example");
    // Only an https address.
    for (const redirectUrl of ["http://tickets.example/", "javascript:alert(1)", "/x"]) {
      const html = page({
        form: { ...form, redirectUrl },
        query: `sent=${form.key}`,
      }).html;
      expect(html, redirectUrl).not.toMatch(/http-equiv|data-odeon-form-forward/);
    }
    // An app's web view stays on the message, which the app closes on.
    const inApp = page({ form, query: `source=app&sent=${form.key}` }).html;
    expect(inApp).toContain("data-odeon-form-sent");
    expect(inApp).not.toMatch(/http-equiv|data-odeon-form-forward|tickets\.example/);
  });

  it("keeps the locale's prefix and a base in every address it posts to", () => {
    const snapshot = webSnapshot("fr");
    const { html } = page({
      snapshot,
      base: "/form/e1",
      path: `/${fixtureForm.key}`,
    });
    expect(html).toContain('<html lang="fr"');
    expect(html).toContain(`action="/form/e1/_/forms/${fixtureForm.id}"`);
    expect(html).toContain(`name="_next" value="/form/e1/fr/${fixtureForm.key}"`);
    expect(html).toContain('name="_locale" value="fr"');
  });
});

describe("its look", () => {
  it("is the site's when the event has one", () => {
    const snapshot = webSnapshot();
    const look = formPageLook(snapshot);
    expect(look.theme).toEqual(snapshot.theme);
    expect(look.site.design).toEqual(snapshot.site!.design);
    expect(look.site.logoId).toBe(snapshot.site!.logoId);
  });

  it("is the app's theme without a site, and its icon is the logo", () => {
    const snapshot = appSnapshot();
    const { theme, site } = formPageLook(snapshot);
    // Every colour is set: the app's, else the app shell's, never the dark design's.
    expect(theme?.colors).toMatchObject(snapshot.app!.theme.colors);
    expect(Object.keys(theme!.colors)).toHaveLength(10);
    expect(theme?.motion).toBe(snapshot.app!.theme.motion);
    expect(site.logoId).toBe(snapshot.app!.iconId);
    expect(site.design.id).toBe("default");
    expect(site.measurement).toBe(false);
    const { html } = page({ snapshot });
    const color = Object.values(snapshot.app!.theme.colors).find(Boolean)!;
    expect(html.toLowerCase()).toContain(color.toLowerCase());
  });

  it("is the platform's default for the festival pack's default app", () => {
    const snapshot = appSnapshot((s) => {
      delete s.app!.version;
      delete s.app!.iconId;
    });
    const { theme, site } = formPageLook(snapshot);
    expect(theme).toBeUndefined();
    expect(site.logoId).toBeUndefined();
    expect(page({ snapshot }).html).toContain(`<span>${snapshot.event.name}</span>`);
  });
});

describe("the page in an app's web view", () => {
  const key = fixtureForm.key;

  it("declares `app` with ?source=app, without the bar, and comes back with it", () => {
    const { html, cacheQuery } = page({ query: "source=app&utm_source=x" });
    expect(html).toContain('name="_source" value="app"');
    expect(html).toContain(`name="_next" value="/form/${key}?source=app"`);
    expect(html).not.toContain("<header");
    expect(cacheQuery).toBe("source=app");
    // The app's sheet shows the title in its bar: the page keeps it for the document's outline
    // only, and draws the form without its card: the page is one tone, the ground's.
    expect(html).toContain('<html lang="en" class="form-page form-app"');
    expect(html).toContain(`<h1 class="visually-hidden">${NAME}</h1>`);
    expect(html).not.toContain('class="h2 form-title"');
    expect(html).toContain(".form-app,.form-app body{background:var(--bg)}");
    expect(html).toContain(".form-app .form-fields{--form-field:var(--surface)}");
    expect(html).toContain(
      ".form-app .form-box{padding:0;border:0;border-radius:0;background:none}",
    );
    expect(
      page({
        query: "source=app",
        form: { ...formItem("en"), intro: "Join **us**." },
      }).html,
    ).toContain("<strong>us</strong>");
    // Any other value is the page's own source.
    const other = page({ query: "source=web" });
    expect(other.html).toContain('name="_source" value="link"');
    expect(other.html).toContain(`name="_next" value="/form/${key}"`);
    expect(other.html).toContain("<header");
    expect(other.html).toContain('<html lang="en" class="form-page"');
    expect(other.html).toContain('<h1 class="h2 form-title">');
    expect(other.cacheQuery).toBe("");
  });

  it("is one tone, which its controls stand out from, on a light and on a dark ground", () => {
    for (const scheme of ["light", "dark"]) {
      const { html } = page({ query: `source=app&theme=${scheme}` });
      // The last rule that sets a token is the one in force.
      const token = (name: string) =>
        [...html.matchAll(new RegExp(`--${name}:(#[0-9a-f]{6})`, "g"))].at(-1)![1]!;
      const [bg, surface, muted] = [token("bg"), token("surface"), token("muted")];
      // The document, the bar of the browser or the app, and what the fields sit on.
      expect(html).toContain(`<meta name="theme-color" content="${bg}"/>`);
      expect(html).toContain(".form-app,.form-app body{background:var(--bg)}");
      // `--form-edge`: the muted colour at 65% over the control's own fill.
      const channel = (hex: string, i: number) =>
        Number.parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16);
      const edge = `#${[0, 1, 2]
        .map((i) => Math.round(0.65 * channel(muted, i) + 0.35 * channel(surface, i)))
        .map((v) => v.toString(16).padStart(2, "0"))
        .join("")}`;
      expect(contrastRatio(edge, bg)).toBeGreaterThanOrEqual(MIN_NON_TEXT_CONTRAST);
      expect(contrastRatio(edge, surface)).toBeGreaterThanOrEqual(MIN_NON_TEXT_CONTRAST);
    }
  });

  it("draws a light or a dark ground with ?theme=, and carries both through a post", () => {
    const ground = (html: string) => /<meta name="theme-color" content="([^"]+)"/.exec(html)![1]!;
    // The fixture site is dark: `dark` keeps its colours, `light` changes the ground.
    const plain = page();
    expect(isDark(ground(plain.html))).toBe(true);
    const dark = page({ query: "theme=dark" });
    expect(ground(dark.html)).toBe(ground(plain.html));
    const light = page({ query: "theme=light&source=app" });
    expect(isDark(ground(light.html))).toBe(false);
    expect(light.html).toContain('class="band form form-card" id="form-contact"');
    expect(dark.html).toContain('class="band form form-card form-dark" id="form-contact"');
    expect(light.html).toContain(`name="_next" value="/form/${key}?source=app&amp;theme=light"`);
    expect(light.cacheQuery).toBe("source=app&theme=light");
    expect(page({ query: "theme=blue" }).html).toContain(`name="_next" value="/form/${key}"`);
    // Back from the post: the outcome beside them, and both still in `_next` after an error.
    const failed = page({
      query: `source=app&theme=light&error=${key}&reason=rate`,
    });
    expect(failed.noStore).toBe(true);
    expect(failed.cacheQuery).toBe(`error=${key}&reason=rate&source=app&theme=light`);
    expect(failed.html).toContain(`name="_next" value="/form/${key}?source=app&amp;theme=light"`);
    const sent = page({ query: `source=app&theme=light&sent=${key}` });
    expect(sent.html).toContain("data-odeon-form-sent");
    expect(isDark(ground(sent.html))).toBe(false);
  });

  it("keeps the primary colour on the other ground where it stands out, else takes the preset's", () => {
    const theme = {
      colors: {
        background: "#101010",
        primary: "#ff3d8b",
        onPrimary: "#000000",
        accent: "#fff8e0",
      },
      fonts: {},
      motion: "full",
    } as const;
    expect(schemeTheme(theme, "dark")).toBe(theme);
    const light = schemeTheme(theme, "light")!;
    expect(light.colors.background).toBe("#ffffff");
    expect(light.colors.primary).toBe("#ff3d8b");
    expect(light.colors.onPrimary).toBe("#000000");
    // A near-white accent would not show on white.
    expect(light.colors.accent).not.toBe("#fff8e0");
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

describe("renderFormPreview", () => {
  const preview = (extra: Partial<Parameters<typeof renderFormPreview>[0]> = {}) =>
    withoutCss(
      renderFormPreview({
        form: formItem("en"),
        snapshot: webSnapshot(),
        data: fixtureData("en"),
        now: NOW,
        urls: URLS,
        t: translator("en"),
        ...extra,
      }).html,
    );

  it("draws the form's page in the state asked for, without a request", () => {
    expect(preview()).toContain('<h1 class="h2 form-title">');
    expect(preview()).toContain("<form");
    const errors = preview({
      state: "errors",
      errors: [
        { key: "name", code: "required" },
        { key: "_consent", code: "consent" },
      ],
    });
    expect(errors).toContain('<li><a href="#form-contact-name">Your name: This field is required.');
    expect(errors.match(/aria-invalid="true"/g)).toHaveLength(2);
    expect(preview({ state: "errors" })).toContain("The form could not be sent.");
    expect(preview({ state: "sent" })).toContain("data-odeon-form-sent");
    // A preview of a form that sends its visitors on names the address and stays.
    const forwarding = preview({
      state: "sent",
      form: {
        ...formItem("en"),
        redirectUrl: "https://tickets.example/thanks",
      },
    });
    expect(forwarding).toContain('<a class="cta" href="https://tickets.example/thanks">Continue');
    expect(forwarding).not.toContain("http-equiv");
    const closed = preview({ state: "closed" });
    expect(closed).toContain("<p>This form is closed.</p>");
    expect(closed).not.toContain("<form");
  });

  it("draws the block of a page, an app's view, a scheme and the step of an element", () => {
    const block = preview({
      surface: "block",
      variant: "inline",
      heading: "Write",
      intro: "Hi",
    });
    expect(block).toContain('<section class="band form form-inline form-dark" id="form-contact">');
    expect(block).toContain('<h2 class="block-heading">Write</h2><p class="lede">Hi</p>');
    expect(block).not.toMatch(/<header|form-title/);
    expect(preview({ app: true })).not.toContain("<header");
    expect(preview({ app: true })).toContain('<h1 class="visually-hidden">');
    expect(preview({ scheme: "light" })).not.toContain("form-dark");
    // The element being edited is in the second step.
    expect(preview({ open: "days" })).toContain(
      'data-odeon-form-step="open" data-odeon-field="question"',
    );
    expect(preview({ open: "name" })).toContain(
      '<div class="form-step" data-odeon-form-step="open">',
    );
    expect(preview({ assets: { js: "preview.js" } })).toContain('src="/_/assets/preview.js"');
  });

  it("draws an app snapshot's look, and a theme in its place", () => {
    const snapshot = appSnapshot();
    const color = Object.values(snapshot.app!.theme.colors).find(Boolean)!;
    expect(preview({ snapshot }).toLowerCase()).toContain(color.toLowerCase());
    const themed = preview({
      snapshot,
      theme: { colors: { background: "#123456" }, fonts: {}, motion: "full" },
    });
    expect(themed).toContain('<meta name="theme-color" content="#123456"/>');
  });
});

describe("the form's page golden HTML", () => {
  const documents = {
    "form-page": "",
    "form-page-app-light": "source=app&theme=light",
    "form-page-app-sent": `source=app&theme=dark&sent=${fixtureForm.key}`,
    "form-page-sent": `sent=${fixtureForm.key}`,
  };
  for (const [name, query] of Object.entries(documents)) {
    it(name, async () => {
      const form = {
        ...formItem("en"),
        title: "Contact us",
        intro: "Write to **us**.",
      };
      await expect(pretty(withoutCss(page({ query, form }).html))).toMatchFileSnapshot(
        `golden/${name}.en.html.golden`,
      );
    });
  }
});

/**
 * What the demo adds to an event's forms, made up: a volunteer sign-up form for one festival, so
 * that the admin has a form with steps, every kind of field and a condition to show, and what
 * visitors sent to each published form, from "Demo visitor 1" on at `example.com`, sent from the
 * website, the form's own page and the app, some handled, tagged and noted. Only the public
 * submit endpoint writes a submission, behind a proof of work and a rate limit by sender, so the
 * submissions are SQL, run as the database owner inside the organization (`odeon.org_id`,
 * row-level security), as the insights are. Each seed writes the same rows again under their
 * ids, restored if deleted.
 */
import { demoId, type Built, type Doc } from "./build.ts";

const q = (s: string) => `'${s.replaceAll("'", "''")}'`;
const DAY = 86_400_000;
const SOURCES = ["web", "link", "app"] as const;

/** The volunteer form's key. */
export const VOLUNTEER_FORM = "volunteers";
/** How many submissions a form gets: the volunteer form enough to fill a summary. */
const COUNT = 3;
const VOLUNTEER_COUNT = 24;

type Texts = { en: string; es: string; fr: string };

/**
 * Adds the volunteer sign-up form to a festival that asks for it (`extras.volunteers`): two
 * steps, a phone number, the days as several choices, the team as a list of choices with a follow-up question
 * for "another team", hours, an arrival date and a comment. Its texts are in the event's
 * languages among English, Spanish and French. The festival's app leads to it twice: a form block
 * on its Info screen and a `form` link among the home screen's links. Other festivals are left as
 * they are.
 */
export function addDemoForms(b: Built): void {
  if (!b.extras?.volunteers) return;
  const event = b.steps.find((s) => s.resource === "events")!.docs[0]!;
  const locales = event.locales as { defaultLocale: string; enabledLocales: string[] };
  const tr = (texts: Texts) => {
    const out = Object.fromEntries(
      locales.enabledLocales.flatMap((l) => (l in texts ? [[l, texts[l as keyof Texts]]] : [])),
    );
    // A text is required in the event's default locale.
    out[locales.defaultLocale] ??= texts.en;
    return out;
  };
  const option = (value: string, label: Texts) => ({ value, label: tr(label) });
  const form: Doc = {
    id: demoId(b.key, "form", VOLUNTEER_FORM),
    eventId: b.eventId,
    key: VOLUNTEER_FORM,
    name: "Volunteer sign-up",
    title: tr({ en: "Volunteer with us", es: "Hazte voluntario", fr: "Devenez bénévole" }),
    intro: tr({
      en: "Join the team behind the festival. It takes two minutes.",
      es: "Únete al equipo que hace posible el festival. Son dos minutos.",
      fr: "Rejoignez l'équipe qui fait vivre le festival. Deux minutes suffisent.",
    }),
    fields: [
      {
        key: "about",
        type: "step",
        label: tr({ en: "About you", es: "Sobre ti", fr: "À propos de vous" }),
      },
      {
        key: "name",
        type: "text",
        label: tr({ en: "Your name", es: "Tu nombre", fr: "Votre nom" }),
        placeholder: tr({
          en: "First and last name",
          es: "Nombre y apellidos",
          fr: "Prénom et nom",
        }),
        required: true,
      },
      {
        key: "email",
        type: "email",
        label: tr({ en: "Email", es: "Correo electrónico", fr: "E-mail" }),
        required: true,
      },
      {
        key: "phone",
        type: "phone",
        label: tr({ en: "Phone", es: "Teléfono", fr: "Téléphone" }),
        help: tr({
          en: "With the country code. We only call during the festival.",
          es: "Con el prefijo del país. Solo llamamos durante el festival.",
          fr: "Avec l'indicatif du pays. Nous n'appelons que pendant le festival.",
        }),
      },
      {
        key: "shifts",
        type: "step",
        label: tr({ en: "Your shifts", es: "Tus turnos", fr: "Vos créneaux" }),
      },
      {
        key: "days",
        type: "multiselect",
        label: tr({
          en: "When can you help?",
          es: "¿Cuándo puedes ayudar?",
          fr: "Quand pouvez-vous aider ?",
        }),
        required: true,
        options: [
          option("setup", { en: "Setting up", es: "Montaje", fr: "Montage" }),
          option("festival", {
            en: "During the festival",
            es: "Durante el festival",
            fr: "Pendant le festival",
          }),
          option("teardown", { en: "Taking down", es: "Desmontaje", fr: "Démontage" }),
        ],
      },
      {
        key: "team",
        type: "select",
        display: "radio",
        label: tr({ en: "Which team?", es: "¿Qué equipo?", fr: "Quelle équipe ?" }),
        required: true,
        options: [
          option("bar", { en: "Bar", es: "Barra", fr: "Bar" }),
          option("stage", { en: "Stage crew", es: "Escenario", fr: "Scène" }),
          option("info", { en: "Information point", es: "Punto de información", fr: "Point info" }),
          option("other", { en: "Another team", es: "Otro equipo", fr: "Une autre équipe" }),
        ],
      },
      {
        key: "team_other",
        type: "text",
        label: tr({ en: "Which one?", es: "¿Cuál?", fr: "Laquelle ?" }),
        required: true,
        showIf: { field: "team", in: ["other"] },
      },
      {
        key: "hours",
        type: "number",
        label: tr({ en: "Hours a day", es: "Horas al día", fr: "Heures par jour" }),
        min: 2,
        max: 10,
      },
      {
        key: "arrival",
        type: "date",
        label: tr({ en: "Arrival date", es: "Fecha de llegada", fr: "Date d'arrivée" }),
      },
      {
        key: "perks",
        type: "info",
        label: tr({ en: "What you get", es: "Lo que recibes", fr: "Ce que vous recevez" }),
        help: tr({
          en: "A pass for the whole festival, meals on your shifts and a place at the crew camp.",
          es: "Un abono para todo el festival, comidas en tus turnos y un sitio en el camping del equipo.",
          fr: "Un pass pour tout le festival, les repas pendant vos créneaux et une place au camping de l'équipe.",
        }),
      },
      {
        key: "comment",
        type: "textarea",
        label: tr({
          en: "Anything we should know?",
          es: "¿Algo que debamos saber?",
          fr: "Autre chose à savoir ?",
        }),
      },
    ],
    submitLabel: tr({ en: "Sign up", es: "Apuntarme", fr: "M'inscrire" }),
    successMessage: tr({
      en: "**Thank you!** We will write to you within a week.",
      es: "**¡Gracias!** Te escribiremos en una semana.",
      fr: "**Merci !** Nous vous écrirons d'ici une semaine.",
    }),
    successButtonLabel: tr({
      en: "Back to the home page",
      es: "Volver al inicio",
      fr: "Retour à l'accueil",
    }),
    successButtonUrl: "/",
    closedMessage: tr({
      en: "The team is complete. See you at the festival!",
      es: "El equipo está completo. ¡Nos vemos en el festival!",
      fr: "L'équipe est au complet. Rendez-vous au festival !",
    }),
    maxSubmissions: 200,
    onePerEmail: true,
    status: "published",
  };
  const step = b.steps.find((s) => s.resource === "forms");
  if (step) step.docs.push(form);
  else b.steps.push({ resource: "forms", docs: [form] });

  // The ways into the form in the app: a form block at the top of the Info screen, and a `form`
  // link at the end of the home screen's list of links.
  const block: Doc = {
    id: "info-volunteers",
    type: "form@1",
    props: { heading: form.title, intro: form.intro, formId: form.id },
  };
  const link = { id: VOLUNTEER_FORM, link: { kind: "form", formId: form.id } };
  const festival = b.app;
  b.app = (stored) => {
    const doc = festival ? festival(stored) : stored;
    return {
      ...doc,
      screens: doc.screens.map((s) => {
        // A seed again writes over the document it wrote: the block and the link once.
        const blocks = (s.blocks ?? []).filter((x) => x.id !== block.id);
        if (s.id === "info") return { ...s, blocks: [block, ...blocks] };
        if (s.id !== "home") return s;
        return {
          ...s,
          blocks: blocks.map((x) => {
            if (x.id !== "home-more") return x;
            const props = x.props as { items: { id: string }[] };
            const items = props.items.filter((i) => i.id !== link.id);
            return { ...x, props: { ...props, items: [...items, link] } };
          }),
        };
      }),
    };
  };
}

interface Field {
  key: string;
  type: string;
  required?: boolean;
  options?: { value: string }[];
  min?: number;
  max?: number;
  showIf?: { field: string; in: string[] };
}

/** A submission's values, by field: what a visitor would type, said to be the demo's. */
function value(f: Field, n: number, b: Built): unknown {
  const options = f.options ?? [];
  switch (f.type) {
    case "info":
    case "step":
      return undefined;
    case "email":
      return `visitor${n}@example.com`;
    case "checkbox":
      return f.required || n % 4 !== 0;
    case "select":
      return options[(n - 1) % Math.max(options.length, 1)]?.value;
    case "multiselect": {
      const some = options.filter((_, i) => (n + i) % 3 !== 0).map((o) => o.value);
      return some.length ? some : options.slice(0, 1).map((o) => o.value);
    }
    case "phone":
      return `+34 600 55 01 ${String(n).padStart(2, "0")}`;
    case "number": {
      const least = f.min ?? 1;
      return String(Math.min(least + (n % 5), f.max ?? least + 4));
    }
    case "date":
      return b.startsOn;
    case "textarea":
      return n % 3 === 0 && !f.required ? "" : `A message from demo visitor ${n}, to try the form.`;
    default:
      if (f.key === "name") return `Demo visitor ${n}`;
      if (/surname|last|apellido|nom$/.test(f.key)) return `Visitor ${n}`;
      return /name|nombre|prenom/.test(f.key) ? "Demo" : `Demo visitor ${n}`;
  }
}

/**
 * The answers of visitor `n` to `fields`, as the submit path would store them: nothing for a
 * layout element, and nothing for a field its step or its `showIf` hides.
 */
function answers(fields: Field[], n: number, b: Built): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  const shown = new Set<string>();
  let stepShown = true;
  for (const f of fields) {
    const asked = data[f.showIf?.field ?? ""];
    const read = Array.isArray(asked)
      ? asked
      : [asked === true ? "yes" : asked === false ? "no" : asked];
    const visible: boolean =
      (f.type === "step" || stepShown) &&
      (!f.showIf || (shown.has(f.showIf.field) && read.some((v) => f.showIf!.in.includes(v))));
    if (f.type === "step") stepShown = visible;
    if (!visible) continue;
    shown.add(f.key);
    const v = value(f, n, b);
    if (v !== undefined) data[f.key] = v;
  }
  return data;
}

const VOLUNTEER_NOTES: Record<number, { note?: string; tags?: string[] }> = {
  2: { note: "Worked the bar last year. Ask for the late shift.", tags: ["returning"] },
  5: { tags: ["returning", "first-aid"] },
  8: { note: "Arrives two days early: put on the setup crew.", tags: ["setup"] },
  12: { tags: ["first-aid"] },
};

export function demoSubmissions(
  b: Built,
  now = new Date(),
): (Doc & { formId: string; createdAt: string })[] {
  const event = b.steps.find((s) => s.resource === "events")!.docs[0]!;
  const locales = event.locales as { defaultLocale: string; enabledLocales: string[] };
  const locale = locales.defaultLocale;
  const forms = b.steps
    .filter((s) => s.resource === "forms")
    .flatMap((s) => s.docs)
    .filter((f) => f.status === "published");
  return forms.flatMap((form) => {
    const volunteers = form.id === demoId(b.key, "form", VOLUNTEER_FORM);
    const count = volunteers ? VOLUNTEER_COUNT : COUNT;
    return Array.from({ length: count }, (_, i) => {
      const n = i + 1;
      const fields = form.fields as Field[];
      const data = answers(fields, n, b);
      const consent = form.consentText as Record<string, string> | undefined;
      // Three: ten, seven and four days ago. More: over the last two weeks, a few a day.
      const age = volunteers
        ? ((i * 5) % 14) * DAY + i * 2_700_000
        : (10 - i * 3) * DAY + i * 3_600_000;
      const sent = volunteers ? (locales.enabledLocales[i % 4 === 3 ? 1 : 0] ?? locale) : locale;
      const handled = volunteers ? i % 3 === 0 : i === 0;
      return {
        id: demoId(b.key, "form-submission", `${form.id as string}#${n}`),
        formId: form.id as string,
        data,
        emails: fields.some((f) => f.type === "email") ? [`visitor${n}@example.com`] : [],
        consent: !!consent,
        ...(consent ? { consentText: consent[sent] ?? Object.values(consent)[0]! } : {}),
        locale: sent,
        source: SOURCES[volunteers && i % 5 > 2 ? 0 : i % 3]!,
        ...(handled ? { handledAt: new Date(now.getTime() - age + DAY / 2).toISOString() } : {}),
        ...(volunteers ? VOLUNTEER_NOTES[n] : {}),
        createdAt: new Date(now.getTime() - age).toISOString(),
      };
    });
  });
}

export function submissionsSql(
  b: Built,
  submissions: (Doc & { formId: string; createdAt: string })[],
  orgSlug: string,
): string {
  if (!submissions.length) return "";
  const rows = submissions.map((s) => {
    const emails = (s.emails as string[]).map(q).join(", ");
    const handledAt = typeof s.handledAt === "string" ? `${q(s.handledAt)}::timestamptz` : "NULL";
    const tags = ((s.tags as string[] | undefined) ?? []).map(q).join(", ");
    return `(${q(s.id)}, current_setting('odeon.org_id'), ${q(b.eventId)}, ${q(s.formId)},
      ${q(JSON.stringify(s.data))}::jsonb, ARRAY[${emails}]::text[], ${s.consent === true},
      ${typeof s.consentText === "string" ? q(s.consentText) : "NULL"}, ${q(s.locale as string)},
      ${q(s.source as string)}, ${handledAt}, ${typeof s.note === "string" ? q(s.note) : "NULL"},
      ARRAY[${tags}]::text[], 1, ${q(s.createdAt)}::timestamptz,
      ${q(typeof s.handledAt === "string" ? s.handledAt : s.createdAt)}::timestamptz)`;
  });
  return [
    "BEGIN;",
    `SELECT set_config('odeon.org_id', (SELECT id FROM organizations WHERE slug = ${q(orgSlug)}), true);`,
    `INSERT INTO form_submissions (id, org_id, event_id, form_id, data, emails, consent, consent_text,
       locale, source, handled_at, note, tags, schema_version, created_at, updated_at)
     VALUES ${rows.join(",\n       ")}
     ON CONFLICT (id) DO UPDATE SET data = excluded.data, emails = excluded.emails,
       consent = excluded.consent, consent_text = excluded.consent_text, locale = excluded.locale,
       source = excluded.source, handled_at = excluded.handled_at, note = excluded.note,
       tags = excluded.tags, created_at = excluded.created_at,
       updated_at = excluded.updated_at, deleted_at = NULL;`,
    "COMMIT;",
  ].join("\n");
}

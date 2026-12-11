/**
 * What the demo sells: native ticket sales on the festivals that ask for them (`extras.tickets`),
 * in test conditions, so the checkout, the order and ticket pages and the admin's Tickets section
 * have something to show.
 *
 * - `passes`, a festival with passes: a full pass, a day ticket per festival day (the first
 *   three), and a free kids' pass with a name on each ticket, from a small pool (6) to try "not as
 *   many left". Its home page and its app's home screen get a `tickets` block in the `sale` style,
 *   in place of any other tickets block (one way to buy), and one question at checkout.
 * - `screenings`, a film festival with tickets per screening: Adult, Reduced and a free Under-12
 *   ticket from one price list on every session of the edition, 120 seats each, and the first
 *   upcoming screening with 3 seats, to try selling out; and two passes that book screenings (A9):
 *   a pack of five films, booking closing 30 minutes before a screening, and a festival pass that
 *   books any number of them.
 *
 * Both link a live and a test payment account of the organization, whose credentials are made-up
 * keys: no payment reaches Stripe, so only free orders complete in the demo. Both apps get the
 * identity of the development builds (`run.sh --demo` on either platform): the `openodeon` URL
 * scheme and `com.openodeon.app` on iOS and Android, so the order and ticket pages offer "Save to
 * the app". Opening sales needs
 * an install that sends mail, which the demo is only with `--mail`, so the seed opens them with SQL as the
 * database's owner, then writes the sessions' sales, so each session is derived as selling. The
 * confirmation mails are not sent.
 */
import type { Api } from "./api.ts";
import { demoId, type Built, type Doc } from "./build.ts";
import { ORG_SLUG } from "./stack.ts";

/** The festival that sells passes, and the one that sells screenings. */

const q = (s: string) => `'${s.replaceAll("'", "''")}'`;
const id = (b: Pick<Built, "key">, type: string, ref: string) => demoId(b.key, type, ref);

type Texts = Record<string, string>;
/** A document's fields, without its id. */
type Fields = Record<string, unknown>;

/** The texts of `texts` in the event's enabled locales, English for the others. */
function tr(b: Built, texts: Texts): Texts {
  const event = b.steps.find((s) => s.resource === "events")!.docs[0]!;
  const locales = (event.locales as { enabledLocales: string[] }).enabledLocales;
  return Object.fromEntries(locales.map((l) => [l, texts[l] ?? texts.en!]));
}

/**
 * Puts the sale block on the home page and the app's home screen of the festival that sells
 * passes: in place of the festival's own tickets block (a link to a shop elsewhere would be a
 * second way to buy, past the native choice), else under the first block.
 */
export function addDemoTickets(b: Built): void {
  if (b.extras?.tickets !== "passes") return;
  const block: Doc = {
    id: "demo-sale",
    type: "tickets@1",
    variant: "sale",
    props: {
      heading: tr(b, { en: "Passes", es: "Abonos", fr: "Pass" }),
      text: tr(b, {
        en: "Choose your passes, then pay on the next page.",
        es: "Elige tus abonos y paga en la página siguiente.",
        fr: "Choisissez vos pass, puis payez à la page suivante.",
      }),
      items: [],
    },
  };
  const homeId = b.site.homePageId as string | undefined;
  const pages = b.steps.filter((s) => s.resource === "pages").at(-1);
  const home = pages?.docs.find((p) => p.id === homeId);
  if (home && Array.isArray(home.blocks)) home.blocks = withSale(home.blocks as Doc[], block);
  const festival = b.app;
  b.app = (stored) => {
    const doc = festival ? festival(stored) : stored;
    return {
      ...doc,
      screens: doc.screens.map((s) =>
        s.id === "home" ? { ...s, blocks: withSale(s.blocks ?? [], block) } : s,
      ),
    };
  };
}

/**
 * `blocks` with `sale` in place of their other tickets blocks (where the first one was), else
 * under the first block. A seed again writes over the document it wrote: the block stays once,
 * where it was.
 */
export function withSale<B extends { id?: unknown; type?: unknown }>(blocks: B[], sale: B): B[] {
  const own = blocks.findIndex((x) => x.id === sale.id);
  const at = own >= 0 ? own : blocks.findIndex((x) => x.type === "tickets@1");
  if (at < 0) return [...blocks.slice(0, 1), sale, ...blocks.slice(1)];
  const other = (x: B) => x.type !== "tickets@1" && x.id !== sale.id;
  return [...blocks.slice(0, at).filter(other), sale, ...blocks.slice(at + 1).filter(other)];
}

/** The identity of the apps' development builds, which `run.sh --demo` installs. */
const DEMO_APP = {
  urlScheme: "openodeon",
  iosBundleId: "com.openodeon.app",
  androidApplicationId: "com.openodeon.app",
};

async function bulk(api: Api, resource: string, items: Doc[], eventId?: string) {
  await api.json("POST", `/v1/${resource}/bulk${eventId ? `?event=${eventId}` : ""}`, { items });
}

/** The organization's two payment accounts, with made-up credentials. Their ids. */
async function paymentAccounts(api: Api): Promise<{ live: string; test: string }> {
  const live = demoId("org", "payment-account", "live");
  const test = demoId("org", "payment-account", "test");
  const account = (accountId: string, mode: "live" | "test") => ({
    id: accountId,
    name: mode === "live" ? "Demo Stripe" : "Demo Stripe (test)",
    mode,
    provider: "stripe",
    legalName: "Demo Festivals SL",
    streetAddress: "Calle Mayor 1, 28013 Madrid, Spain",
    taxId: "ESB00000000",
  });
  await bulk(api, "payment-accounts", [account(live, "live"), account(test, "test")]);
  for (const [accountId, mode] of [
    [live, "live"],
    [test, "test"],
  ] as const) {
    await api.json("PUT", `/v1/payment-accounts/${accountId}/credentials`, {
      restrictedKey: `rk_${mode}_demo0000000000000000000000`,
      webhookSecret: `whsec_demo${mode}0000000000000000`,
    });
  }
  return { live, test };
}

/** The edition's ticket settings, closed; then open, with SQL. */
async function settings(
  api: Api,
  b: Built,
  accounts: { live: string; test: string },
  sql: (text: string) => void,
  extra: Fields,
) {
  const settingsId = id(b, "ticket-settings", b.editionId);
  await bulk(
    api,
    "ticket-settings",
    [
      {
        ...extra,
        id: settingsId,
        editionId: b.editionId,
        currency: "EUR",
        liveAccountId: accounts.live,
        testAccountId: accounts.test,
        salesOpen: false,
        terms: tr(b, {
          en: "Tickets are personal to the order and cannot be resold. A ticket is valid for the day, the days or the screening it names. Entry may be refused to anyone who does not follow the venue's rules.\n\nThis is a demo: no payment is taken.",
          es: "Las entradas son nominativas y no se pueden revender. Una entrada es válida para el día, los días o la sesión que indica.\n\nEsto es una demostración: no se cobra nada.",
          fr: "Les billets sont personnels et ne peuvent pas être revendus. Un billet est valable pour le jour, les jours ou la séance qu'il indique.\n\nCeci est une démo : aucun paiement n'est encaissé.",
        }),
        orderButtonLabel: tr(b, {
          en: "Order and pay",
          es: "Pedir y pagar",
          fr: "Commander et payer",
        }),
      },
    ],
    b.eventId,
  );
  sql(
    [
      "BEGIN;",
      `SELECT set_config('odeon.org_id', (SELECT id FROM organizations WHERE slug = ${q(ORG_SLUG)}), true);`,
      `UPDATE ticket_settings SET sales_open = true WHERE id = ${q(settingsId)};`,
      // What opening sales through the API makes: the edition's own check-in list, when it sells
      // passes or day tickets (ensureEditionList).
      `INSERT INTO checkin_lists (org_id, event_id, edition_id, admits, automatic, schema_version)
        SELECT org_id, event_id, edition_id, 'edition', true, 1 FROM ticket_settings
        WHERE id = ${q(settingsId)} AND EXISTS (SELECT 1 FROM ticket_types
          WHERE edition_id = ticket_settings.edition_id AND deleted_at IS NULL
            AND status = 'published' AND kind = 'admission' AND scope IN ('edition', 'days'))
        ON CONFLICT (edition_id) WHERE automatic AND admits = 'edition' AND deleted_at IS NULL
        DO NOTHING;`,
      "COMMIT;",
    ].join("\n"),
  );
}

/** The passes, day tickets and kids' pass of the festival that sells passes. */
async function passes(api: Api, b: Built) {
  const days: string[] = [];
  for (
    let d = Date.parse(`${b.startsOn}T00:00:00Z`);
    d <= Date.parse(`${b.endsOn}T00:00:00Z`) && days.length < 3;
    d += 86_400_000
  ) {
    days.push(new Date(d).toISOString().slice(0, 10));
  }
  const type = (ref: string, position: number, doc: Fields): Doc => ({
    ...doc,
    id: id(b, "ticket-type", ref),
    editionId: b.editionId,
    kind: "admission",
    position,
    status: "published",
  });
  const types: Doc[] = [
    type("full", 0, {
      name: tr(b, { en: "Full festival pass", es: "Abono completo", fr: "Pass festival" }),
      description: tr(b, {
        en: "Every day of the festival, camping not included.",
        es: "Todos los días del festival, camping no incluido.",
        fr: "Tous les jours du festival, camping non compris.",
      }),
      scope: "edition",
      price: 12000,
      taxRate: 10,
      maxPerOrder: 8,
    }),
    ...days.map((day, i) =>
      type(`day-${day}`, 1 + i, {
        name: tr(b, {
          en: `Day ticket ${i + 1}`,
          es: `Entrada de día ${i + 1}`,
          fr: `Billet jour ${i + 1}`,
        }),
        scope: "days",
        days: [day],
        price: 4500,
        taxRate: 10,
        maxPerOrder: 8,
      }),
    ),
    type("kids", 10, {
      name: tr(b, {
        en: "Kids pass (under 13)",
        es: "Abono infantil (menores de 13)",
        fr: "Pass enfant (moins de 13 ans)",
      }),
      description: tr(b, {
        en: "Free, with an adult's pass. A name on each ticket.",
        es: "Gratis, con el abono de un adulto. Un nombre en cada entrada.",
        fr: "Gratuit, avec le pass d'un adulte. Un nom sur chaque billet.",
      }),
      scope: "edition",
      price: 0,
      personalized: true,
      maxPerOrder: 4,
    }),
  ];
  await bulk(api, "ticket-types", types, b.eventId);
  await bulk(
    api,
    "allocations",
    [
      {
        id: id(b, "allocation", "passes"),
        editionId: b.editionId,
        name: "Passes",
        size: 2000,
        ticketTypeIds: types.filter((t) => t.price !== 0).map((t) => t.id),
      },
      {
        id: id(b, "allocation", "kids"),
        editionId: b.editionId,
        name: "Kids",
        size: 6,
        ticketTypeIds: [id(b, "ticket-type", "kids")],
      },
    ],
    b.eventId,
  );
}

/** Tickets per screening of the film festival: one price list on every session. */
async function screenings(api: Api, b: Built) {
  const type = (ref: string, position: number, name: Texts, price: number) => ({
    id: id(b, "ticket-type", ref),
    editionId: b.editionId,
    kind: "admission",
    scope: "session",
    position,
    status: "published",
    name: tr(b, name),
    price,
    taxRate: 10,
    maxPerOrder: 10,
  });
  const adult = type("adult", 0, { en: "Adult", es: "Adulto", fr: "Adulte" }, 900);
  const reduced = type("reduced", 1, { en: "Reduced", es: "Reducida", fr: "Réduit" }, 650);
  const child = type("child", 2, { en: "Under 12", es: "Menores de 12", fr: "Moins de 12 ans" }, 0);
  const pass = (ref: string, position: number, doc: Fields) => ({
    ...doc,
    id: id(b, "ticket-type", ref),
    editionId: b.editionId,
    kind: "admission",
    scope: "edition",
    position,
    status: "published",
    taxRate: 10,
    maxPerOrder: 4,
  });
  const pack = pass("five-films", 10, {
    name: tr(b, { en: "5 films", es: "Bono 5 películas", fr: "Carnet 5 films" }),
    description: tr(b, {
      en: "Book five screenings of your choice, one at a time, from the pass's page.",
      es: "Reserva cinco sesiones a tu elección, una a una, desde la página del bono.",
      fr: "Réservez cinq séances de votre choix, une à une, depuis la page du carnet.",
    }),
    price: 3500,
    booking: { ticketTypeIds: [adult.id], maxUses: 5, closesBefore: 30 },
  });
  const festival = pass("festival-pass", 11, {
    name: tr(b, { en: "Festival pass", es: "Abono festival", fr: "Pass festival" }),
    description: tr(b, {
      en: "Book as many screenings as you like, never two at once.",
      es: "Reserva todas las sesiones que quieras, nunca dos a la vez.",
      fr: "Réservez autant de séances que vous voulez, jamais deux à la fois.",
    }),
    price: 9000,
    personalized: true,
    booking: { ticketTypeIds: [adult.id] },
  });
  await bulk(api, "ticket-types", [adult, reduced, child, pack, festival], b.eventId);
  const listId = id(b, "price-list", "standard");
  await bulk(
    api,
    "price-lists",
    [
      {
        id: listId,
        editionId: b.editionId,
        name: "Standard",
        prices: [adult, reduced, child].map((t) => ({ ticketTypeId: t.id, price: t.price })),
      },
    ],
    b.eventId,
  );
  await api.json("POST", "/v1/tickets/bulk-apply", {
    edition: b.editionId,
    priceListId: listId,
    capacity: 120,
  });
  // The first screening to come has 3 seats.
  const sessions = (b.steps.find((s) => s.resource === "sessions")?.docs ?? [])
    .filter(
      (s) =>
        s.editionId === b.editionId &&
        typeof s.startsAt === "string" &&
        Date.parse(s.startsAt as string) > Date.now(),
    )
    .sort((x, y) => Date.parse(x.startsAt as string) - Date.parse(y.startsAt as string));
  const first = sessions[0];
  if (!first) return;
  const sales = await api.json<{ items: Doc[] }>(
    "GET",
    `/v1/session-tickets?event=${b.eventId}&session=${first.id as string}`,
  );
  const own = sales.items[0];
  if (own) await api.json("PATCH", `/v1/session-tickets/${own.id as string}`, { capacity: 3 });
}

/** Writes the festival's tickets, when it is one of the two that sell. */
export async function seedTickets(
  api: Api,
  b: Built,
  sql: ((text: string) => void) | undefined,
  log: (s: string) => void,
): Promise<void> {
  if (!b.extras?.tickets) return;
  if (!sql) return;
  log(`seed: ${b.eventSlug} tickets`);
  await api.json("PATCH", `/v1/app-identity?event=${b.eventId}`, DEMO_APP);
  const accounts = await paymentAccounts(api);
  if (b.extras.tickets === "passes") {
    await passes(api, b);
    await settings(api, b, accounts, sql, {
      questions: [
        {
          key: "heard",
          type: "select",
          label: tr(b, {
            en: "How did you hear about the festival?",
            es: "¿Cómo conociste el festival?",
            fr: "Comment avez-vous connu le festival ?",
          }),
          options: [
            { value: "friends", label: tr(b, { en: "Friends", es: "Amigos", fr: "Des amis" }) },
            {
              value: "social",
              label: tr(b, { en: "Social media", es: "Redes sociales", fr: "Réseaux sociaux" }),
            },
            { value: "other", label: tr(b, { en: "Something else", es: "Otro", fr: "Autre" }) },
          ],
        },
        {
          key: "heard_other",
          type: "text",
          label: tr(b, { en: "Where?", es: "¿Dónde?", fr: "Où ?" }),
          required: true,
          showIf: { field: "heard", in: ["other"] },
        },
      ],
    });
  } else {
    await settings(api, b, accounts, sql, {});
    await screenings(api, b);
  }
}

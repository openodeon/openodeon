/**
 * An order staff make (D7), with `orders:issue`: a comp, a guest, a sale at the box office. Any type
 * of the edition can be on it (hidden, needing a code, a draft), at its price or at a price typed
 * for the line, 0 included; a personalized type asks a name per ticket. Stock is taken as for a
 * buyer, and a code keeps its limits. Paid (the default) issues the tickets at once and records the
 * money as received by hand; not paid leaves the order pending until it is marked paid or
 * cancelled. The form makes its `requestKey` once, so a double click makes one order.
 */
import { msg } from "@openodeon/i18n";
import { ORDER_LINES_MAX, ORDER_TICKETS_MAX } from "@openodeon/schema";
import type { TicketTypeResource } from "@openodeon/sdk";
import { Alert, Button, Field, Input, Select } from "@openodeon/ui";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Plus, ShieldX, Trash2 } from "lucide-react";
import { useState } from "react";
import { api, OdeonApiError } from "../api/client.ts";
import { useWrite } from "../api/write.ts";
import { useOrg } from "../auth/session.tsx";
import { itemLabel, pickText, useEventCtx, useLookup } from "../content/context.tsx";
import type { FieldDesc } from "../forms/describe.ts";
import { FORM_ROWS_3XL, SaveBar, SubmitButton } from "../forms/save-bar.tsx";
import { F } from "../forms/schema-form.tsx";
import { RelationWidget } from "../forms/widgets/relations.tsx";
import { errorMessage } from "../i18n/errors.ts";
import { languageName, useI18n, useT } from "../i18n/i18n.tsx";
import { LeaveGuard } from "../shell/leave-guard.tsx";
import { Loading, LoadError, PageHeader, StatePanel, useDocumentTitle } from "../shell/page.tsx";
import { newRequestKey } from "./files.ts";
import { OR } from "./order-parts.tsx";
import { useTicketPaths } from "./paths.ts";
import { allTypesQuery, orderKeys, ticketKeys } from "./queries.ts";
import {
  FieldCheckbox,
  MoneyInput,
  NeedsSettings,
  Radios,
  TK,
  useMoney,
  usePriceInvalid,
  useSendsMail,
  useTicketSettings,
} from "./shared.tsx";

export const NO = {
  title: msg("admin.tickets.orders.new", "New order"),
  intro: msg(
    "admin.tickets.new_order.intro",
    "For a guest, a comp or a sale at the box office. Any ticket type of the edition can be on it, hidden and draft ones too, at its price or at one you type. Stock is taken as for a buyer.",
  ),
  forbidden: msg(
    "admin.tickets.new_order.forbidden",
    "Your role cannot make orders: that takes the permission to issue tickets.",
  ),
  tickets: msg("admin.tickets.new_order.tickets", "Tickets"),
  type: msg("admin.tickets.new_order.type", "Ticket type"),
  chooseType: msg("admin.tickets.new_order.choose_type", "Choose a type"),
  session: msg("admin.tickets.new_order.session", "Session"),
  quantity: msg("admin.tickets.new_order.quantity", "Quantity"),
  price: msg("admin.tickets.new_order.price", "Price of each ticket"),
  priceHelp: msg(
    "admin.tickets.new_order.price_help",
    "Empty: the type's own price, or the session's for a session ticket. 0 for a free ticket.",
  ),
  catalogPrice: msg("admin.tickets.new_order.catalog_price", "Its price"),
  holders: msg("admin.tickets.new_order.holders", "Names on the tickets"),
  holder: msg("admin.tickets.new_order.holder", "Name on ticket {n}"),
  hidden: msg("admin.tickets.new_order.hidden", "hidden"),
  draft: msg("admin.tickets.new_order.draft", "draft"),
  needsCode: msg("admin.tickets.new_order.needs_code", "needs a code"),
  line: msg("admin.tickets.new_order.line", "Line {n}"),
  addLine: msg("admin.tickets.new_order.add_line", "Add tickets of another type"),
  removeLine: msg("admin.tickets.new_order.remove_line", "Remove line {n}"),
  buyer: msg("admin.tickets.new_order.buyer", "Buyer"),
  email: msg("admin.tickets.new_order.email", "Email"),
  emailHelp: msg(
    "admin.tickets.new_order.email_help",
    "Where the tickets go, and the address “Find my orders” answers.",
  ),
  name: msg("admin.tickets.new_order.name", "Name"),
  language: msg("admin.tickets.new_order.language", "Language of the mails"),
  code: msg("admin.tickets.new_order.code", "Code"),
  codeHelp: msg(
    "admin.tickets.new_order.code_help",
    "Optional: a code of the edition. Its discount and its limits apply.",
  ),
  payment: msg("admin.tickets.new_order.payment", "Payment"),
  paid: msg("admin.tickets.new_order.paid", "Paid, or free"),
  paidHelp: msg(
    "admin.tickets.new_order.paid_help",
    "The money is received (or there is none): the tickets are issued now, the payment recorded by hand.",
  ),
  unpaid: msg("admin.tickets.new_order.unpaid", "To be paid later"),
  unpaidHelp: msg(
    "admin.tickets.new_order.unpaid_help",
    "The order waits, its tickets held, until you mark it paid or cancel it. A free order is paid at once.",
  ),
  sendMail: msg("admin.tickets.new_order.send_mail", "Mail the tickets to the buyer"),
  sendMailHelp: msg(
    "admin.tickets.new_order.send_mail_help",
    "Once the order is paid, the confirmation with the tickets goes to the address above.",
  ),
  test: msg("admin.tickets.new_order.test", "Test order"),
  testHelp: msg(
    "admin.tickets.new_order.test_help",
    "Uses the test payment account, takes no stock, and its tickets are refused at the door.",
  ),
  total: msg(
    "admin.tickets.new_order.total",
    "At the prices typed: {amount}, besides lines at their own price.",
  ),
  create: msg("admin.tickets.new_order.create", "Make the order"),
  creating: msg("admin.tickets.new_order.creating", "Making the order…"),
  created: msg("admin.tickets.new_order.created", "Order {code} made."),
  required: msg("admin.form.error.required", "Fill in this field."),
  emailInvalid: msg("admin.tickets.order.email_invalid", "Enter an email address."),
  quantityInvalid: msg("admin.tickets.new_order.quantity_invalid", "From 1 to {max} tickets."),
  lineRefused: msg("admin.tickets.new_order.line_refused", "Line {n}: {reason}"),
  unsaved: msg("admin.editor.unsaved", "You have unsaved changes."),
  soldOut: msg(
    "admin.tickets.new_order.sold_out",
    "The pool {pool} has not enough tickets left for this order.",
  ),
};

interface Line {
  key: number;
  typeId: string;
  sessionId?: string;
  quantity: string;
  price?: number;
  priceBad: boolean;
  holders: string[];
}

let lineSeq = 0;
const newLine = (): Line => ({
  key: ++lineSeq,
  typeId: "",
  quantity: "1",
  priceBad: false,
  holders: [],
});

const SESSION_FIELD: FieldDesc = {
  name: "sessionId",
  kind: "relation",
  ref: "session",
  label: { text: "" },
  translatable: false,
  required: true,
  multiple: false,
};

export function NewOrderScreen() {
  const t = useT();
  const { can } = useOrg();
  useDocumentTitle(t(NO.title));
  if (!can("orders:issue")) {
    return <StatePanel icon={<ShieldX />} title={t(NO.title)} description={t(NO.forbidden)} />;
  }
  return <NewOrder />;
}

function NewOrder() {
  const t = useT();
  const { locale: ui } = useI18n();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const navigate = useNavigate();
  const paths = useTicketPaths();
  const money = useMoney();
  const priceInvalid = usePriceInvalid();
  const { q: settingsQ, settings } = useTicketSettings();
  const types = useQuery(allTypesQuery(org.id, ctx.edition!.id));
  const pools = useLookup("allocation");
  const [key] = useState(newRequestKey);
  const [lines, setLines] = useState<Line[]>(() => [newLine()]);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [locale, setLocale] = useState(ctx.defaultLocale);
  const [code, setCode] = useState("");
  const [paid, setPaid] = useState(true);
  const sendsMail = useSendsMail();
  const [sendMail, setSendMail] = useState(sendsMail);
  const [test, setTest] = useState(false);
  const [tried, setTried] = useState(false);
  const back = { to: paths.orders, label: t(OR.title) };
  const typeOf = (id: string) => types.data?.find((x) => x.id === id);
  const create = useWrite({
    run: () =>
      api.orders.create({
        editionId: ctx.edition!.id,
        requestKey: key,
        lines: lines.map((l) => {
          const type = typeOf(l.typeId);
          const n = Number(l.quantity);
          return {
            ticketTypeId: l.typeId,
            ...(type?.scope === "session" && l.sessionId ? { sessionId: l.sessionId } : {}),
            quantity: n,
            ...(l.price !== undefined ? { price: l.price } : {}),
            ...(type?.personalized
              ? { holders: Array.from({ length: n }, (_, i) => l.holders[i]?.trim() ?? "") }
              : {}),
          };
        }),
        email: email.trim(),
        name: name.trim(),
        locale,
        ...(code.trim() ? { code: code.trim() } : {}),
        paid,
        sendMail: sendMail && sendsMail,
        ...(test ? { test: true } : {}),
      }),
    done: (r) => t(NO.created, { code: r.order.code }),
    invalidates: [orderKeys.all(org.id), ticketKeys.codeLists(org.id)],
    after: (r) => navigate({ to: paths.order(r.order.id), replace: true }),
    failure: "inline",
  });
  useDocumentTitle(t(NO.title));
  if (settingsQ.isLoading || types.isLoading) return <Loading shape="form" />;
  const error = settingsQ.error ?? types.error;
  if (error) return <LoadError error={error} retry={() => void types.refetch()} />;
  if (!settings) {
    return (
      <>
        <PageHeader back={back} title={t(NO.title)} />
        <NeedsSettings />
      </>
    );
  }
  const currency = settings.currency;
  const setLine = (k: number, patch: Partial<Line>) =>
    setLines((ls) => ls.map((l) => (l.key === k ? { ...l, ...patch } : l)));
  const lineProblems = (l: Line) => {
    const n = Number(l.quantity);
    const type = typeOf(l.typeId);
    return {
      type: !l.typeId,
      session: type?.scope === "session" && !l.sessionId,
      quantity: !/^\d+$/.test(l.quantity) || n < 1 || n > ORDER_TICKETS_MAX,
      price: l.priceBad,
    };
  };
  const emailBad = !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const nameBad = name.trim() === "";
  const bad =
    emailBad || nameBad || lines.some((l) => Object.values(lineProblems(l)).some(Boolean));
  const dirty = lines.some((l) => l.typeId) || email !== "" || name !== "";
  const typed = lines.reduce(
    (n, l) => n + (l.price !== undefined ? l.price * (Number(l.quantity) || 0) : 0),
    0,
  );
  const typeLabel = (x: TicketTypeResource) => {
    const flags = [
      x.status === "draft" ? t(NO.draft) : null,
      x.hidden ? t(NO.hidden) : null,
      x.requiresCode ? t(NO.needsCode) : null,
    ].filter(Boolean);
    const n = pickText(x.name, ctx.locales) ?? x.id;
    return flags.length ? `${n} (${flags.join(", ")})` : n;
  };
  const soldOutPool =
    create.error instanceof OdeonApiError &&
    create.error.code === "sold_out" &&
    typeof create.error.details.allocationId === "string"
      ? pools.byId.get(create.error.details.allocationId)
      : undefined;
  const failure = soldOutPool
    ? t(NO.soldOut, { pool: itemLabel("allocation", soldOutPool, ctx.locales) })
    : create.error
      ? errorMessage(t, create.error)
      : null;
  const refusedLine =
    create.error instanceof OdeonApiError && typeof create.error.details.index === "number"
      ? create.error.details.index
      : null;
  return (
    <>
      <PageHeader back={back} title={t(NO.title)} description={t(NO.intro)} />
      <form
        noValidate
        className={`flex flex-col gap-6 ${FORM_ROWS_3XL}`}
        onSubmit={(e) => {
          e.preventDefault();
          setTried(true);
          if (!bad) create.mutate();
        }}
      >
        <section
          aria-labelledby="new-order-tickets"
          className="flex flex-col gap-4 rounded-lg border bg-surface p-4 sm:p-6"
        >
          <h2 id="new-order-tickets" className="text-base font-semibold">
            {t(NO.tickets)}
          </h2>
          {lines.map((l, i) => {
            const type = typeOf(l.typeId);
            const p = lineProblems(l);
            const n = Math.min(Number(l.quantity) || 0, ORDER_TICKETS_MAX);
            return (
              <fieldset
                key={l.key}
                className="flex flex-col gap-3 border-b pb-4 last:border-b-0 last:pb-0"
              >
                <legend className="mb-2 flex w-full items-center justify-between text-sm font-medium">
                  {t(NO.line, { n: i + 1 })}
                  {lines.length > 1 ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label={t(NO.removeLine, { n: i + 1 })}
                      onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                    >
                      <Trash2 aria-hidden="true" />
                    </Button>
                  ) : null}
                </legend>
                {refusedLine === i && failure ? <Alert tone="danger">{failure}</Alert> : null}
                <div className="flex flex-wrap items-start gap-4">
                  <Field
                    label={t(NO.type)}
                    error={tried && p.type ? t(NO.required) : undefined}
                    requiredLabel={t(F.required)}
                  >
                    <Select
                      value={l.typeId}
                      className="w-auto max-w-80"
                      onChange={(e) =>
                        setLine(l.key, { typeId: e.target.value, sessionId: undefined })
                      }
                    >
                      <option value="">{t(NO.chooseType)}</option>
                      {(types.data ?? []).map((x) => (
                        <option key={x.id} value={x.id}>
                          {typeLabel(x)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field
                    label={t(NO.quantity)}
                    error={
                      tried && p.quantity
                        ? t(NO.quantityInvalid, { max: ORDER_TICKETS_MAX })
                        : undefined
                    }
                  >
                    <Input
                      type="number"
                      min={1}
                      max={ORDER_TICKETS_MAX}
                      className="w-24"
                      value={l.quantity}
                      onChange={(e) => setLine(l.key, { quantity: e.target.value })}
                    />
                  </Field>
                  <Field
                    label={t(NO.price)}
                    help={p.price ? undefined : t(NO.priceHelp)}
                    error={p.price ? priceInvalid(currency) : undefined}
                  >
                    <MoneyInput
                      value={l.price}
                      currency={currency}
                      placeholder={t(NO.catalogPrice)}
                      onChange={(minor) =>
                        setLine(l.key, {
                          price: typeof minor === "number" ? minor : undefined,
                          priceBad: minor === null,
                        })
                      }
                    />
                  </Field>
                </div>
                {type?.scope === "session" ? (
                  <div className="max-w-md">
                    <Field
                      label={t(NO.session)}
                      error={tried && p.session ? t(NO.required) : undefined}
                      requiredLabel={t(F.required)}
                    >
                      <RelationWidget
                        field={SESSION_FIELD}
                        value={l.sessionId}
                        onChange={(v) =>
                          setLine(l.key, { sessionId: typeof v === "string" ? v : undefined })
                        }
                        disabled={false}
                        locale={null}
                      />
                    </Field>
                  </div>
                ) : null}
                {type?.personalized && n > 0 ? (
                  <fieldset className="flex flex-col gap-2">
                    <legend className="mb-1 text-sm font-medium">{t(NO.holders)}</legend>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {Array.from({ length: n }, (_, h) => (
                        <Input
                          key={h}
                          aria-label={t(NO.holder, { n: h + 1 })}
                          placeholder={t(NO.holder, { n: h + 1 })}
                          maxLength={200}
                          value={l.holders[h] ?? ""}
                          onChange={(e) => {
                            const holders = [...l.holders];
                            holders[h] = e.target.value;
                            setLine(l.key, { holders });
                          }}
                        />
                      ))}
                    </div>
                  </fieldset>
                ) : null}
              </fieldset>
            );
          })}
          {lines.length < ORDER_LINES_MAX ? (
            <div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setLines((ls) => [...ls, newLine()])}
              >
                <Plus aria-hidden="true" />
                {t(NO.addLine)}
              </Button>
            </div>
          ) : null}
          {typed > 0 ? (
            <p className="text-sm text-muted-foreground">
              {t(NO.total, { amount: money(typed, currency) })}
            </p>
          ) : null}
        </section>

        <section
          aria-labelledby="new-order-buyer"
          className="flex flex-col gap-4 rounded-lg border bg-surface p-4 sm:p-6"
        >
          <h2 id="new-order-buyer" className="text-base font-semibold">
            {t(NO.buyer)}
          </h2>
          <Field
            label={t(NO.email)}
            help={tried && emailBad ? undefined : t(NO.emailHelp)}
            error={tried && emailBad ? t(NO.emailInvalid) : undefined}
            requiredLabel={t(F.required)}
          >
            <Input
              type="email"
              autoComplete="off"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </Field>
          <Field
            label={t(NO.name)}
            error={tried && nameBad ? t(NO.required) : undefined}
            requiredLabel={t(F.required)}
          >
            <Input
              autoComplete="off"
              maxLength={200}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          {ctx.locales.length > 1 ? (
            <Field label={t(NO.language)}>
              <Select value={locale} className="w-auto" onChange={(e) => setLocale(e.target.value)}>
                {ctx.locales.map((l) => (
                  <option key={l} value={l}>
                    {languageName(l, ui)}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
          <Field label={t(NO.code)} help={t(NO.codeHelp)}>
            <Input
              value={code}
              maxLength={60}
              autoComplete="off"
              spellCheck={false}
              className="w-64 font-mono uppercase"
              onChange={(e) => setCode(e.target.value.toUpperCase())}
            />
          </Field>
        </section>

        <section
          aria-labelledby="new-order-payment"
          className="flex flex-col gap-4 rounded-lg border bg-surface p-4 sm:p-6"
        >
          <h2 id="new-order-payment" className="text-base font-semibold">
            {t(NO.payment)}
          </h2>
          <Radios
            label={<span className="sr-only">{t(NO.payment)}</span>}
            name="new-order-paid"
            value={paid ? "paid" : "unpaid"}
            onChange={(v) => setPaid(v === "paid")}
            options={[
              { value: "paid", label: t(NO.paid), help: t(NO.paidHelp) },
              { value: "unpaid", label: t(NO.unpaid), help: t(NO.unpaidHelp) },
            ]}
          />
          <Field label={t(NO.sendMail)} help={sendsMail ? t(NO.sendMailHelp) : t(TK.noMail)} inline>
            <FieldCheckbox checked={sendMail} onChange={setSendMail} disabled={!sendsMail} />
          </Field>
          {settings.testAccountId ? (
            <Field label={t(NO.test)} help={t(NO.testHelp)} inline>
              <FieldCheckbox checked={test} onChange={setTest} />
            </Field>
          ) : null}
        </section>

        {failure && refusedLine === null ? <Alert tone="danger">{failure}</Alert> : null}
        <LeaveGuard unsaved={() => dirty && !create.isPending && !create.isSuccess} />
        <SaveBar dirty={false} unsaved={t(NO.unsaved)} discard="" onDiscard={() => {}}>
          <SubmitButton pending={create.isPending} creating disabled={create.isPending}>
            {create.isPending ? t(NO.creating) : t(NO.create)}
          </SubmitButton>
        </SaveBar>
      </form>
    </>
  );
}

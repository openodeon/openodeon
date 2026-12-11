/**
 * An edition's ticket settings: the payment accounts its orders pay into (a live one, and a test
 * one for test orders), the currency of its prices, the terms buyers accept, the label of the
 * order button and the questions buyers answer at checkout (C6), in the generated form
 * (`EntityEditor`) with rows of its own for the accounts, the currency and the questions (the
 * forms' field builder). Before they exist the
 * form creates them: they are the first step of selling tickets (K1), since every price is in
 * their currency.
 *
 * Under the form, once they exist: the test checkout's address, to copy, open or replace
 * (`tickets:write`), the key tickets are signed with, to replace (`tickets:write`), and the buyers'
 * data, erased for an address or with the test orders (`orders:write`). The signing key is here and
 * not under check-in: replacing it is a catalog decision of who writes the tickets, which the
 * server gates with `tickets:write`, while check-in is for door staff (`checkin:scan`).
 *
 * Whether sales are open is not part of the form: the card under it opens and closes them, and
 * says in place what opening needs, the three things the server checks: a live payment account,
 * its Stripe credentials, and an install that sends mail (`me.instance.mail`).
 */
import { msg } from "@openodeon/i18n";
import { TICKET_CURRENCIES, TicketSettings } from "@openodeon/schema";
import type { PaymentAccountResource, TicketSettingsResource } from "@openodeon/sdk";
import { Alert, Badge, Button, Field, Input, Select } from "@openodeon/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  CircleCheck,
  CircleX,
  Copy,
  ExternalLink,
  FlaskConical,
  KeyRound,
  Plus,
  RefreshCw,
  Trash2,
  UserX,
} from "lucide-react";
import { useCallback, useContext, useMemo, useState } from "react";
import { api, errorCode } from "../api/client.ts";
import { useWrite } from "../api/write.ts";
import { useOrg } from "../auth/session.tsx";
import { WithAuditLog } from "../audit/audit.tsx";
import { useEventCtx } from "../content/context.tsx";
import { EntityEditor } from "../content/editor.tsx";
import type { Resource, ResourceApi } from "../content/resources.ts";
import { describeEntity, type FieldDesc } from "../forms/describe.ts";
import { F, type CustomRow, type Values } from "../forms/schema-form.tsx";
import { EditLocale } from "../forms/widget.ts";
import { FieldsEditor } from "../audience/forms/fields.tsx";
import type { FormElement } from "../audience/forms/model.ts";
import type { FormErrors } from "../forms/validate.ts";
import { errorMessage } from "../i18n/errors.ts";
import { useI18n, useT } from "../i18n/i18n.tsx";
import { Loading, LoadError, PageHeader, useDocumentTitle } from "../shell/page.tsx";
import { useAccountPaths } from "./paths.ts";
import {
  allTypesQuery,
  orderKeys,
  paymentAccountsQuery,
  settingsQuery,
  checkInKeys,
  signingKeysQuery,
  testCheckoutQuery,
  ticketKeys,
} from "./queries.ts";
import { ActionDialog, TK } from "./shared.tsx";

export const TS = {
  intro: msg(
    "admin.tickets.settings.intro",
    "What every sale of this edition follows: the account buyers pay into, the currency of its prices, and the terms they accept.",
  ),
  create: msg("admin.tickets.settings.create", "Save the settings"),
  live: msg("admin.tickets.settings.live", "Payment account"),
  liveHelp: msg(
    "admin.tickets.settings.live_help",
    "A live account of your organization: buyers pay into it, and its legal details are on their receipts.",
  ),
  test: msg("admin.tickets.settings.test", "Test payment account"),
  testHelp: msg(
    "admin.tickets.settings.test_help",
    "Optional. A test account, which test orders use: no money moves.",
  ),
  none: msg("admin.tickets.settings.none", "None"),
  choose: msg("admin.tickets.settings.choose", "Choose an account"),
  noLive: msg(
    "admin.tickets.settings.no_live",
    "Your organization has no live payment account yet.",
  ),
  addAccount: msg("admin.tickets.settings.add_account", "Add a payment account"),
  openAccount: msg("admin.tickets.settings.open_account", "Open the account"),
  manageAccounts: msg("admin.tickets.settings.manage_accounts", "Payment accounts"),
  connected: msg("admin.tickets.accounts.connected", "Connected"),
  notConnected: msg("admin.tickets.accounts.not_connected", "Not connected"),
  currency: msg("admin.tickets.settings.currency", "Currency"),
  currencyHelp: msg(
    "admin.tickets.settings.currency_help",
    "Every price is in it, and buyers pay in it. A Stripe account whose payouts are in another currency has Stripe convert each payment.",
  ),
  currencyChoose: msg("admin.tickets.settings.currency_choose", "Choose a currency"),
  currencyInvalid: msg("admin.tickets.settings.currency_invalid", "Choose a currency."),
  currencyChange: msg(
    "admin.tickets.settings.currency_change",
    "Prices are not converted when the currency changes. Check the prices of the ticket types and price lists after saving.",
  ),
  done: msg("admin.tickets.sales.need_done", "Done"),
  missing: msg("admin.tickets.sales.need_missing", "Missing"),
  // Sales.
  sales: msg("admin.tickets.sales.title", "Sales"),
  open: msg("admin.tickets.sales.open", "Sales are open"),
  openHelp: msg(
    "admin.tickets.sales.open_help",
    "The edition's published types are on sale within their sale windows, and its sessions with prices sell from their own pages.",
  ),
  closed: msg("admin.tickets.sales.closed", "Sales are closed"),
  closedHelp: msg(
    "admin.tickets.sales.closed_help",
    "Nothing is sold. Sessions keep their own ticket links until sales open.",
  ),
  openAction: msg("admin.tickets.sales.open_action", "Open sales"),
  closeAction: msg("admin.tickets.sales.close_action", "Close sales"),
  opened: msg("admin.tickets.sales.opened", "Sales are open."),
  closedDone: msg("admin.tickets.sales.closed_done", "Sales are closed."),
  needs: msg("admin.tickets.sales.needs", "Opening sales needs:"),
  needLive: msg(
    "admin.tickets.sales.need_live",
    "A live payment account, chosen in these settings",
  ),
  needConnected: msg(
    "admin.tickets.sales.need_connected",
    "Its Stripe connection: its restricted key and webhook secret, which an owner or admin enters on the account's page",
  ),
  needMail: msg(
    "admin.tickets.sales.need_mail",
    "An install that sends mail, for the buyers' confirmations and tickets. Its operator sets this up.",
  ),
  refusedLive: msg(
    "admin.tickets.sales.refused_live",
    "Sales cannot open without a live payment account. Choose one in these settings and save.",
  ),
  refusedConnected: msg(
    "admin.tickets.sales.refused_connected",
    "The live payment account has no Stripe connection yet. An owner or admin enters its restricted key and webhook secret on its page.",
  ),
  refusedMail: msg(
    "admin.tickets.sales.refused_mail",
    "This install sends no mail, so buyers would get no confirmation and no ticket. Ask its operator to set up mail, then open sales.",
  ),
};

/** The fields the form asks, in order: whether sales are open is the card's. */
const SETTINGS_FIELDS = [
  "liveAccountId",
  "testAccountId",
  "currency",
  "orderButtonLabel",
  "terms",
  "questions",
];

const settingsFields = (): FieldDesc[] => {
  const fields = describeEntity(TicketSettings.schema as never);
  return SETTINGS_FIELDS.flatMap((n) => fields.filter((f) => f.name === n));
};

export function TicketSettingsScreen() {
  const t = useT();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const qc = useQueryClient();
  const edition = ctx.edition!;
  const q = useQuery(settingsQuery(org.id, edition.id));
  const accounts = useQuery(paymentAccountsQuery(org.id));
  const types = useQuery(allTypesQuery(org.id, edition.id));
  const fields = useMemo(() => settingsFields(), []);
  useDocumentTitle(t(TK.settings));
  if (q.isLoading || accounts.isLoading) return <Loading shape="form" />;
  const error = q.error ?? accounts.error;
  if (error) return <LoadError error={error} retry={() => void q.refetch()} />;
  const settings = q.data ?? null;
  const canWrite = can("tickets:write");
  const ops = api.ticketSettings as unknown as ResourceApi;
  const custom: Record<string, CustomRow> = {
    liveAccountId: accountsRow(accounts.data ?? []),
    currency: currencyRow(settings?.currency, (types.data?.length ?? 0) > 0),
    questions: questionsRow,
  };
  return (
    <>
      <PageHeader title={t(TK.settings)} description={t(TS.intro)} />
      <div className="flex flex-col gap-8">
        <WithAuditLog entityId={settings?.id ?? null}>
          <EntityEditor
            entityName={TicketSettings.name}
            schemaVersion={TicketSettings.schemaVersion}
            schema={TicketSettings.schema}
            fields={fields}
            resource={(settings ?? undefined) as Resource | undefined}
            base={{ editionId: edition.id }}
            locales={ctx.locales}
            defaultLocale={ctx.defaultLocale}
            canWrite={canWrite}
            canTranslate={can("translations:write")}
            custom={custom}
            header={
              settings ? (
                <SalesCard settings={settings} accounts={accounts.data ?? []} canWrite={canWrite} />
              ) : null
            }
            create={(values) => ops.create({ ...values, editionId: edition.id })}
            update={(id, patch, ifMatch) => ops.update(id, patch, { ifMatch })}
            reload={(id) => ops.get(id)}
            onSaved={(saved) => {
              qc.setQueryData(ticketKeys.settings(org.id, edition.id), saved as never);
            }}
          />
        </WithAuditLog>
        {settings && canWrite ? <TestCheckoutCard /> : null}
        {settings && canWrite ? <SigningKeysCard /> : null}
        {settings && can("orders:write") ? <BuyerDataCard /> : null}
      </div>
    </>
  );
}

/** The live and the test payment account, each among the organization's of its mode. */
function accountsRow(accounts: readonly PaymentAccountResource[]): CustomRow {
  return {
    covers: ["liveAccountId", "testAccountId"],
    validate: (values): FormErrors =>
      values.liveAccountId !== undefined && values.liveAccountId === values.testAccountId
        ? { testAccountId: { message: TS.testHelp } }
        : {},
    render: ({ values, set, disabled }) => (
      <AccountFields accounts={accounts} values={values} set={set} disabled={disabled} />
    ),
  };
}

function AccountFields({
  accounts,
  values,
  set,
  disabled,
}: {
  accounts: readonly PaymentAccountResource[];
  values: Values;
  set: (name: string, value: unknown) => void;
  disabled: boolean;
}) {
  const t = useT();
  const paths = useAccountPaths();
  const live = accounts.filter((a) => a.mode === "live");
  const test = accounts.filter((a) => a.mode === "test");
  const picker = (name: "liveAccountId" | "testAccountId", of: PaymentAccountResource[]) => {
    const value = typeof values[name] === "string" ? (values[name] as string) : "";
    const chosen = accounts.find((a) => a.id === value);
    return (
      <span className="flex flex-wrap items-center gap-2">
        <Select
          value={value}
          disabled={disabled}
          className="w-auto min-w-56"
          onChange={(e) => set(name, e.target.value || undefined)}
        >
          <option value="">{name === "liveAccountId" ? t(TS.choose) : t(TS.none)}</option>
          {of.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </Select>
        {chosen ? (
          <>
            <ConnectedBadge account={chosen} />
            <Link
              to={paths.account(chosen.id)}
              className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
            >
              {t(TS.openAccount)}
              <ExternalLink className="size-3.5" aria-hidden="true" />
            </Link>
          </>
        ) : null}
      </span>
    );
  };
  return (
    <fieldset className="flex flex-col gap-5">
      <Field label={t(TS.live)} help={t(TS.liveHelp)}>
        {picker("liveAccountId", live)}
      </Field>
      {live.length === 0 ? <Alert tone="info">{t(TS.noLive)}</Alert> : null}
      <Field label={t(TS.test)} help={t(TS.testHelp)}>
        {picker("testAccountId", test)}
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button asChild size="sm" variant="outline">
          <Link to={paths.account("new")}>
            <Plus aria-hidden="true" />
            {t(TS.addAccount)}
          </Link>
        </Button>
        <Button asChild size="sm" variant="ghost">
          <Link to={paths.accounts}>{t(TS.manageAccounts)}</Link>
        </Button>
      </div>
    </fieldset>
  );
}

/** Whether an account's Stripe credentials are set. */
export function ConnectedBadge({
  account,
}: {
  account: Pick<PaymentAccountResource, "connected">;
}) {
  const t = useT();
  return account.connected ? (
    <Badge tone="success">{t(TS.connected)}</Badge>
  ) : (
    <Badge tone="warning">{t(TS.notConnected)}</Badge>
  );
}

/** The currency, chosen among `TICKET_CURRENCIES`, and what changing it does to the prices. */
function currencyRow(stored: string | undefined, priced: boolean): CustomRow {
  return {
    covers: ["currency"],
    validate: (values): FormErrors =>
      isTicketCurrency(values.currency) ? {} : { currency: { message: TS.currencyInvalid } },
    render: ({ values, set, errors, disabled }) => (
      <CurrencyField
        value={typeof values.currency === "string" ? values.currency : ""}
        stored={stored}
        priced={priced}
        set={(v) => set("currency", v || undefined)}
        invalid={Boolean(errors.currency)}
        disabled={disabled}
      />
    ),
  };
}

const isTicketCurrency = (v: unknown): boolean =>
  typeof v === "string" && (TICKET_CURRENCIES as readonly string[]).includes(v);

/** A currency as the select lists it: its code and its name in the interface's language. */
function currencyLabel(code: string, locale: string): string {
  try {
    const name = new Intl.DisplayNames([locale], { type: "currency" }).of(code);
    return name && name !== code ? `${code} · ${name}` : code;
  } catch {
    return code;
  }
}

function CurrencyField({
  value,
  stored,
  priced,
  set,
  invalid,
  disabled,
}: {
  value: string;
  stored: string | undefined;
  priced: boolean;
  set: (v: string) => void;
  invalid: boolean;
  disabled: boolean;
}) {
  const t = useT();
  const { locale } = useI18n();
  const changed = Boolean(stored && priced && isTicketCurrency(value) && value !== stored);
  return (
    <div className="flex flex-col gap-2">
      <Field
        label={t(TS.currency)}
        help={invalid ? undefined : t(TS.currencyHelp)}
        error={invalid ? t(TS.currencyInvalid) : undefined}
        requiredLabel={t(F.required)}
      >
        <Select
          value={value}
          disabled={disabled}
          className="w-auto min-w-56"
          onChange={(e) => set(e.target.value)}
        >
          <option value="">{t(TS.currencyChoose)}</option>
          {TICKET_CURRENCIES.map((c) => (
            <option key={c} value={c}>
              {currencyLabel(c, locale)}
            </option>
          ))}
        </Select>
      </Field>
      {changed ? <Alert tone="warning">{t(TS.currencyChange)}</Alert> : null}
    </div>
  );
}

/** Whether sales are open, what opening needs, and the switch. */
function SalesCard({
  settings,
  accounts,
  canWrite,
}: {
  settings: TicketSettingsResource;
  accounts: readonly PaymentAccountResource[];
  canWrite: boolean;
}) {
  const t = useT();
  const { org, me } = useOrg();
  const ctx = useEventCtx();
  const open = settings.salesOpen === true;
  const live = accounts.find((a) => a.id === settings.liveAccountId);
  const write = useWrite({
    run: (salesOpen: boolean) =>
      api.ticketSettings.update(settings.id, { salesOpen }, { ifMatch: settings.updatedAt }),
    done: (_r, salesOpen) => t(salesOpen ? TS.opened : TS.closedDone),
    invalidates: [ticketKeys.settings(org.id, ctx.edition!.id)],
    failure: "inline",
  });
  const code = write.error ? errorCode(write.error) : null;
  const refusal =
    code === "payment_account_required"
      ? t(TS.refusedLive)
      : code === "payment_account_not_connected"
        ? t(TS.refusedConnected)
        : code === "mail_not_configured"
          ? t(TS.refusedMail)
          : write.error
            ? errorMessage(t, write.error)
            : null;
  const needs: { label: string; ok: boolean; refused: boolean }[] = [
    { label: t(TS.needLive), ok: Boolean(live), refused: code === "payment_account_required" },
    {
      label: t(TS.needConnected),
      ok: live ? live.connected === true : false,
      refused: code === "payment_account_not_connected",
    },
    {
      label: t(TS.needMail),
      ok: me.instance.mail && code !== "mail_not_configured",
      refused: code === "mail_not_configured",
    },
  ];
  return (
    <section
      aria-labelledby="ticket-sales-heading"
      className="flex flex-col gap-3 rounded-lg border bg-surface p-4 sm:p-5"
      data-testid="ticket-sales"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id="ticket-sales-heading" className="flex items-center gap-2 text-base font-semibold">
            {t(TS.sales)}
            <Badge tone={open ? "success" : "neutral"}>{t(open ? TS.open : TS.closed)}</Badge>
          </h2>
          <p className="text-sm text-muted-foreground">{t(open ? TS.openHelp : TS.closedHelp)}</p>
        </div>
        {canWrite ? (
          <Button
            type="button"
            variant={open ? "outline" : "primary"}
            disabled={write.isPending}
            aria-busy={write.isPending}
            onClick={() => write.mutate(!open)}
          >
            {t(open ? TS.closeAction : TS.openAction)}
          </Button>
        ) : null}
      </div>
      {!open ? (
        <div className="flex flex-col gap-1.5">
          <p className="text-sm font-medium">{t(TS.needs)}</p>
          <ul className="flex flex-col gap-1.5 text-sm">
            {needs.map((n) => (
              <li key={n.label} className="flex items-start gap-2">
                {n.ok ? (
                  <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
                ) : (
                  <CircleX className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
                )}
                <span className={n.refused ? "font-medium" : undefined}>
                  <span className="sr-only">{t(n.ok ? TS.done : TS.missing)}: </span>
                  {n.label}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {refusal ? <Alert tone="danger">{refusal}</Alert> : null}
    </section>
  );
}

export const TQ = {
  questions: msg("field.ticketSettings.questions.label", "Questions to buyers"),
  questionsHelp: msg(
    "admin.tickets.settings.questions_help",
    "Asked once per order at checkout, after the buyer's name and address: the same field types and conditions as a form's. Their answers are on each order's page and are erased with the buyer's data.",
  ),
  // The test checkout.
  test: msg("admin.tickets.settings.test_checkout", "Test checkout"),
  testBody: msg(
    "admin.tickets.settings.test_checkout_body",
    "This address opens the checkout in test mode: its orders are paid with the test payment account, take no stock, and their tickets are refused at the door. Give it only to your team: anyone who has it can make test orders, which mail tickets from your organization's address.",
  ),
  testNoAccount: msg(
    "admin.tickets.settings.test_checkout_no_account",
    "Test orders need a test payment account: choose one above.",
  ),
  testNoUrl: msg(
    "admin.tickets.settings.test_checkout_no_url",
    "This install has no address for the website, so the link cannot be built. The checkout takes this key as its test parameter:",
  ),
  copy: msg("admin.tickets.settings.copy", "Copy"),
  copied: msg("admin.tickets.settings.copied", "Copied"),
  open: msg("admin.tickets.settings.open", "Open"),
  newTab: msg("admin.tickets.reports.new_tab", "(opens in a new tab)"),
  address: msg("admin.tickets.settings.test_address", "Test checkout address"),
  rotate: msg("admin.tickets.settings.rotate", "Replace the address"),
  rotateTitle: msg("admin.tickets.settings.rotate_title", "Replace the test checkout address?"),
  rotateBody: msg(
    "admin.tickets.settings.rotate_body",
    "Every address given before stops working at once, in every tab where it is open: a test order needs the new one. Do this when the address reached someone outside your team. Test orders already made stay.",
  ),
  rotated: msg("admin.tickets.settings.rotated", "New test checkout address made."),
  // The signing key.
  keys: msg("admin.tickets.settings.keys", "Ticket signing key"),
  keysBody: msg(
    "admin.tickets.settings.keys_body",
    "Every ticket's code is signed with the edition's key, so a phone running openodeon Scan checks it offline. Replace the key when its secret may have leaked, such as after a server was compromised.",
  ),
  keysNone: msg(
    "admin.tickets.settings.keys_none",
    "No key yet: the first ticket issued makes one.",
  ),
  keysActive: msg(
    "admin.tickets.settings.keys_active",
    "Key {kid} signs new tickets. {count, plural, one {It is the edition's only key.} other {The edition has # keys: tickets signed with the earlier ones stay valid.}}",
  ),
  rotateKey: msg("admin.tickets.settings.rotate_key", "Replace the signing key"),
  rotateKeyTitle: msg("admin.tickets.settings.rotate_key_title", "Replace the signing key?"),
  rotateKeyBody: msg(
    "admin.tickets.settings.rotate_key_body",
    "A new key signs every ticket issued from now on. Tickets issued before keep their codes and stay valid: scanners keep the earlier keys. A phone checks a ticket signed with the new key offline only after its next sync, so let every paired phone sync before the doors open.",
  ),
  rotatedKey: msg("admin.tickets.settings.rotated_key", "New signing key made."),
  // Buyers' data.
  data: msg("admin.tickets.settings.data", "Buyers' data"),
  dataBody: msg(
    "admin.tickets.settings.data_body",
    "Erase what an address's orders hold of their buyer and holders, when someone asks for it. Remove the test orders before sales open, or once tests are done.",
  ),
  erase: msg("admin.tickets.settings.erase", "Erase an address's data"),
  eraseTitle: msg("admin.tickets.settings.erase_title", "Erase a buyer's data"),
  eraseBody: msg(
    "admin.tickets.settings.erase_body",
    "Every order of your organization with this buyer's address, in every event, loses its buyer's name, address, answers and consent, and its holders' names. Its tickets, amounts and receipts stay. The address then finds no order. This cannot be undone.",
  ),
  eraseEmail: msg("admin.tickets.settings.erase_email", "Buyer's address"),
  eraseAction: msg("admin.tickets.settings.erase_action", "Erase"),
  erased: msg(
    "admin.tickets.settings.erased",
    "{count, plural, =0 {No order has this address.} one {# order's buyer data erased.} other {# orders' buyer data erased.}}",
  ),
  emailInvalid: msg("admin.tickets.order.email_invalid", "Enter an email address."),
  removeTest: msg("admin.tickets.settings.remove_test", "Remove the test orders"),
  removeTestTitle: msg(
    "admin.tickets.settings.remove_test_title",
    "Remove every test order of this edition?",
  ),
  removeTestBody: msg(
    "admin.tickets.settings.remove_test_body",
    "Test orders are removed for good, with their tickets, payments and ledger rows. Real orders are not touched. Test tickets already mailed stop opening.",
  ),
  removeTestAction: msg("admin.tickets.settings.remove_test_action", "Remove"),
  removedTest: msg(
    "admin.tickets.settings.removed_test",
    "{count, plural, =0 {There was no test order.} one {# test order removed.} other {# test orders removed.}}",
  ),
  cancel: msg("admin.tickets.cancel", "Cancel"),
};

/** The questions buyers answer at checkout, built with the forms' field builder. */
const questionsRow: CustomRow = {
  covers: ["questions"],
  render: ({ values, set, disabled }) => (
    <QuestionsField
      value={Array.isArray(values.questions) ? (values.questions as FormElement[]) : []}
      onChange={(next) => set("questions", next)}
      disabled={disabled}
    />
  ),
};

function QuestionsField({
  value,
  onChange,
  disabled,
}: {
  value: FormElement[];
  onChange: (next: FormElement[] | undefined) => void;
  disabled: boolean;
}) {
  const t = useT();
  const ctx = useEventCtx();
  const locale = useContext(EditLocale) ?? ctx.defaultLocale;
  const onOpen = useCallback(() => {}, []);
  return (
    <fieldset className="flex flex-col gap-2" data-testid="ticket-questions">
      <legend className="text-sm font-medium">{t(TQ.questions)}</legend>
      <p className="text-sm text-muted-foreground">{t(TQ.questionsHelp)}</p>
      <FieldsEditor
        value={value}
        onChange={onChange}
        locale={locale}
        defaultLocale={ctx.defaultLocale}
        structure={!disabled}
        labels={!disabled || locale !== ctx.defaultLocale}
        refused={0}
        emptyRefused={false}
        onOpen={onOpen}
      />
    </fieldset>
  );
}

/** The test checkout's address: to copy, to open, to replace when it leaked. */
function TestCheckoutCard() {
  const t = useT();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const edition = ctx.edition!.id;
  const settings = useQuery(settingsQuery(org.id, edition));
  const hasTestAccount = Boolean(settings.data?.testAccountId);
  const q = useQuery({ ...testCheckoutQuery(org.id, edition), enabled: hasTestAccount });
  const [copied, setCopied] = useState(false);
  const [rotating, setRotating] = useState(false);
  const rotate = useWrite({
    run: () => api.editions.rotateTestCheckout(edition),
    done: t(TQ.rotated),
    invalidates: [ticketKeys.testCheckout(org.id, edition)],
    after: () => setRotating(false),
    failure: "inline",
  });
  const url = q.data?.url ?? null;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url ?? q.data?.key ?? "");
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // The field is selectable: the person copies it themselves.
    }
  };
  return (
    <section
      aria-labelledby="test-checkout-heading"
      className="flex max-w-3xl flex-col gap-3 rounded-lg border bg-surface p-4 sm:p-5"
      data-testid="test-checkout"
    >
      <h2 id="test-checkout-heading" className="flex items-center gap-2 text-base font-semibold">
        <FlaskConical className="size-4" aria-hidden="true" />
        {t(TQ.test)}
      </h2>
      <p className="text-sm text-muted-foreground">{t(TQ.testBody)}</p>
      {!hasTestAccount ? (
        <Alert tone="info">{t(TQ.testNoAccount)}</Alert>
      ) : q.isLoading ? (
        <Loading shape="text" count={1} />
      ) : q.error ? (
        <Alert tone="danger">{errorMessage(t, q.error)}</Alert>
      ) : q.data ? (
        <>
          {url ? null : <p className="text-sm">{t(TQ.testNoUrl)}</p>}
          <div className="flex flex-wrap items-center gap-2">
            <Input
              readOnly
              aria-label={t(TQ.address)}
              value={url ?? q.data.key}
              className="min-w-0 flex-1 font-mono text-xs"
              onFocus={(e) => e.currentTarget.select()}
            />
            <Button type="button" variant="outline" size="sm" onClick={() => void copy()}>
              <Copy aria-hidden="true" />
              <span aria-live="polite">{copied ? t(TQ.copied) : t(TQ.copy)}</span>
            </Button>
            {url ? (
              <Button asChild variant="outline" size="sm">
                <a href={url} target="_blank" rel="noopener noreferrer">
                  <ExternalLink aria-hidden="true" />
                  {t(TQ.open)}
                  <span className="sr-only">{t(TQ.newTab)}</span>
                </a>
              </Button>
            ) : null}
            <Button type="button" variant="ghost" size="sm" onClick={() => setRotating(true)}>
              <RefreshCw aria-hidden="true" />
              {t(TQ.rotate)}
            </Button>
          </div>
        </>
      ) : null}
      <ActionDialog
        open={rotating}
        onClose={() => {
          setRotating(false);
          rotate.reset();
        }}
        title={t(TQ.rotateTitle)}
        description={t(TQ.rotateBody)}
        actionLabel={t(TQ.rotate)}
        cancelLabel={t(TQ.cancel)}
        destructive
        busy={rotate.isPending}
        onAction={() => rotate.mutate()}
      >
        {rotate.error ? <Alert tone="danger">{errorMessage(t, rotate.error)}</Alert> : null}
      </ActionDialog>
    </section>
  );
}

/** The edition's signing keys: which one signs now, how many there are, and a new one. */
function SigningKeysCard() {
  const t = useT();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const edition = ctx.edition!.id;
  const q = useQuery(signingKeysQuery(org.id, edition));
  const [rotating, setRotating] = useState(false);
  const rotate = useWrite({
    run: () => api.editions.rotateSigningKey(edition),
    done: t(TQ.rotatedKey),
    invalidates: [checkInKeys.signingKeys(org.id, edition)],
    after: () => setRotating(false),
    failure: "inline",
  });
  return (
    <section
      aria-labelledby="signing-keys-heading"
      className="flex max-w-3xl flex-col gap-3 rounded-lg border bg-surface p-4 sm:p-5"
      data-testid="signing-keys"
    >
      <h2 id="signing-keys-heading" className="flex items-center gap-2 text-base font-semibold">
        <KeyRound className="size-4" aria-hidden="true" />
        {t(TQ.keys)}
      </h2>
      <p className="text-sm text-muted-foreground">{t(TQ.keysBody)}</p>
      {q.isLoading ? (
        <Loading shape="text" count={1} />
      ) : q.error ? (
        <Alert tone="danger">{errorMessage(t, q.error)}</Alert>
      ) : q.data ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm">
            {q.data.activeKid === undefined
              ? t(TQ.keysNone)
              : t(TQ.keysActive, {
                  kid: q.data.activeKid,
                  count: q.data.keys.length,
                })}
          </p>
          <Button type="button" variant="ghost" size="sm" onClick={() => setRotating(true)}>
            <RefreshCw aria-hidden="true" />
            {t(TQ.rotateKey)}
          </Button>
        </div>
      ) : null}
      <ActionDialog
        open={rotating}
        onClose={() => {
          setRotating(false);
          rotate.reset();
        }}
        title={t(TQ.rotateKeyTitle)}
        description={t(TQ.rotateKeyBody)}
        actionLabel={t(TQ.rotateKey)}
        cancelLabel={t(TQ.cancel)}
        busy={rotate.isPending}
        onAction={() => rotate.mutate()}
      >
        {rotate.error ? <Alert tone="danger">{errorMessage(t, rotate.error)}</Alert> : null}
      </ActionDialog>
    </section>
  );
}

/** Erasing an address's buyer data, and removing the edition's test orders: both asked first. */
function BuyerDataCard() {
  const t = useT();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const [dialog, setDialog] = useState<"erase" | "test" | null>(null);
  const [email, setEmail] = useState("");
  const [tried, setTried] = useState(false);
  const emailBad = !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const close = () => {
    setDialog(null);
    setEmail("");
    setTried(false);
    erase.reset();
    removeTest.reset();
  };
  const erase = useWrite({
    run: () => api.orders.erase({ email: email.trim() }),
    done: (r) => ({
      title: t(TQ.erased, { count: r.orders }),
      tone: r.orders ? "success" : "info",
    }),
    invalidates: [orderKeys.all(org.id)],
    after: close,
    failure: "inline",
  });
  const removeTest = useWrite({
    run: () => api.orders.removeTest({ editionId: ctx.edition!.id }),
    done: (r) => ({
      title: t(TQ.removedTest, { count: r.removed }),
      tone: r.removed ? "success" : "info",
    }),
    invalidates: [orderKeys.all(org.id)],
    after: close,
    failure: "inline",
  });
  return (
    <section
      aria-labelledby="buyer-data-heading"
      className="flex max-w-3xl flex-col gap-3 rounded-lg border bg-surface p-4 sm:p-5"
      data-testid="buyer-data"
    >
      <h2 id="buyer-data-heading" className="text-base font-semibold">
        {t(TQ.data)}
      </h2>
      <p className="text-sm text-muted-foreground">{t(TQ.dataBody)}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={() => setDialog("erase")}>
          <UserX aria-hidden="true" />
          {t(TQ.erase)}
        </Button>
        <Button type="button" variant="outline" onClick={() => setDialog("test")}>
          <Trash2 aria-hidden="true" />
          {t(TQ.removeTest)}
        </Button>
      </div>
      <ActionDialog
        open={dialog === "erase"}
        onClose={close}
        title={t(TQ.eraseTitle)}
        description={t(TQ.eraseBody)}
        actionLabel={t(TQ.eraseAction)}
        cancelLabel={t(TQ.cancel)}
        destructive
        busy={erase.isPending}
        onAction={() => {
          setTried(true);
          if (!emailBad) erase.mutate();
        }}
      >
        <Field label={t(TQ.eraseEmail)} error={tried && emailBad ? t(TQ.emailInvalid) : undefined}>
          <Input
            type="email"
            autoComplete="off"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        {erase.error ? <Alert tone="danger">{errorMessage(t, erase.error)}</Alert> : null}
      </ActionDialog>
      <ActionDialog
        open={dialog === "test"}
        onClose={close}
        title={t(TQ.removeTestTitle)}
        description={t(TQ.removeTestBody)}
        actionLabel={t(TQ.removeTestAction)}
        cancelLabel={t(TQ.cancel)}
        destructive
        busy={removeTest.isPending}
        onAction={() => removeTest.mutate()}
      >
        {removeTest.error ? <Alert tone="danger">{errorMessage(t, removeTest.error)}</Alert> : null}
      </ActionDialog>
    </section>
  );
}

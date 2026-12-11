/**
 * The organization's payment accounts: the Stripe accounts its events' orders pay into, each with
 * the legal details its receipts carry, reused by any edition's ticket settings. The list, and one
 * account: its Stripe connection, then its details in the generated form (`EntityEditor`; its mode
 * and provider do not change once it exists), and deleting it last. A new one is its details alone.
 *
 * The connection is a guided flow of its own (`stripe-connection.tsx`).
 */
import { msg } from "@openodeon/i18n";
import { PaymentAccount } from "@openodeon/schema";
import type { PaymentAccountResource } from "@openodeon/sdk";
import { Badge, Table, TBody, Td, Th, THead, Tr } from "@openodeon/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { CreditCard, Plus } from "lucide-react";
import { useMemo } from "react";
import { api, errorCode } from "../api/client.ts";
import { WithAuditLog } from "../audit/audit.tsx";
import { useOrg } from "../auth/session.tsx";
import { invalidateLookups } from "../content/context.tsx";
import { EntityEditor } from "../content/editor.tsx";
import type { Resource, ResourceApi } from "../content/resources.ts";
import { StatusActions } from "../content/status.tsx";
import { describeEntity, type FieldDesc } from "../forms/describe.ts";
import { browserTimeZone } from "../forms/time.ts";
import { useT } from "../i18n/i18n.tsx";
import {
  Loading,
  LoadError,
  PageHeader,
  PrimaryActionButton,
  StatePanel,
  useDocumentTitle,
} from "../shell/page.tsx";
import { NotFoundPage } from "../routes/not-found.tsx";
import { useAccountPaths } from "./paths.ts";
import { paymentAccountQuery, paymentAccountsQuery, ticketKeys } from "./queries.ts";
import { ConnectedBadge } from "./settings.tsx";
import { StripeConnection } from "./stripe-connection.tsx";

export const PA = {
  title: msg("admin.nav.payment_accounts", "Payment accounts"),
  intro: msg(
    "admin.tickets.accounts.intro",
    "The Stripe accounts your events' ticket sales pay into, with the legal details buyers' receipts carry. An edition's ticket settings choose one; one account serves any number of events.",
  ),
  one: msg("admin.tickets.accounts.one", "Payment account"),
  newOne: msg("admin.tickets.accounts.new", "New payment account"),
  add: msg("admin.tickets.accounts.add", "New payment account"),
  empty: msg(
    "admin.tickets.accounts.empty",
    "No payment account yet. Add one to sell tickets: its name, whether it is live or for tests, and the legal details receipts show.",
  ),
  name: msg("field.paymentAccount.name.label", "Name"),
  mode: msg("field.paymentAccount.mode.label", "Mode"),
  legalName: msg("field.paymentAccount.legalName.label", "Legal name"),
  connection: msg("admin.tickets.accounts.column.connection", "Stripe"),
  live: msg("enum.PaymentAccountMode.live", "Live"),
  test: msg("enum.PaymentAccountMode.test", "Test"),
  modeHelp: msg(
    "admin.tickets.accounts.mode_help",
    "Live takes real payments; test takes Stripe's test cards only. It does not change once the account exists.",
  ),
  newIntro: msg(
    "admin.tickets.accounts.new_intro",
    "Its details first. Once it is created, you connect it to Stripe.",
  ),
  details: msg("admin.tickets.accounts.details", "Account details"),
  deleteHelp: msg(
    "admin.tickets.accounts.delete_help",
    "Delete this account once no edition's ticket settings use it.",
  ),
  inUse: msg(
    "admin.tickets.accounts.in_use",
    "An edition's ticket settings use this account. Choose another account there, then delete it.",
  ),
};

export function PaymentAccountsScreen() {
  const t = useT();
  const { org, can } = useOrg();
  const paths = useAccountPaths();
  const q = useQuery(paymentAccountsQuery(org.id));
  useDocumentTitle(t(PA.title));
  const canWrite = can("tickets:write");
  return (
    <>
      <PageHeader
        title={t(PA.title)}
        description={t(PA.intro)}
        primaryAction={
          canWrite ? (
            <PrimaryActionButton asChild>
              <Link to={paths.account("new")}>
                <Plus aria-hidden="true" />
                <span>{t(PA.add)}</span>
              </Link>
            </PrimaryActionButton>
          ) : null
        }
      />
      {q.isLoading ? (
        <Loading shape="table" />
      ) : q.error ? (
        <LoadError error={q.error} retry={() => void q.refetch()} />
      ) : !q.data?.length ? (
        <StatePanel icon={<CreditCard />} title={t(PA.title)} description={t(PA.empty)} />
      ) : (
        <Table>
          <THead>
            <Tr>
              <Th>{t(PA.name)}</Th>
              <Th>{t(PA.mode)}</Th>
              <Th>{t(PA.legalName)}</Th>
              <Th>{t(PA.connection)}</Th>
            </Tr>
          </THead>
          <TBody>
            {q.data.map((a) => (
              <Tr key={a.id}>
                <Td className="font-medium">
                  <Link to={paths.account(a.id)} className="hover:underline">
                    {a.name}
                  </Link>
                </Td>
                <Td>
                  <ModeBadge mode={a.mode} />
                </Td>
                <Td className="text-sm text-muted-foreground">{a.legalName}</Td>
                <Td>
                  <ConnectedBadge account={a} />
                </Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      )}
    </>
  );
}

function ModeBadge({ mode }: { mode: PaymentAccountResource["mode"] }) {
  const t = useT();
  return mode === "live" ? (
    <Badge tone="info">{t(PA.live)}</Badge>
  ) : (
    <Badge tone="neutral">{t(PA.test)}</Badge>
  );
}

/** Its details: not its provider (Stripe, the one there is) nor whether it is connected. */
const accountFields = (existing: boolean, modeHelp: string): FieldDesc[] =>
  describeEntity(PaymentAccount.schema as never)
    .filter((f) => f.name !== "provider" && f.name !== "connected")
    .map((f) => (f.name === "mode" ? { ...f, help: { text: modeHelp }, readOnly: existing } : f));

/** One payment account: `accountId` is "new" for a new one. */
export function PaymentAccountScreen({ accountId }: { accountId: string }) {
  const id = accountId === "new" ? null : accountId;
  const t = useT();
  const { org, can } = useOrg();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const paths = useAccountPaths();
  const q = useQuery(paymentAccountQuery(org.id, id));
  const fields = useMemo(() => accountFields(id !== null, t(PA.modeHelp)), [id, t]);
  const item = id ? (q.data as Resource | undefined) : undefined;
  const name = item ? String(item.name ?? "") : "";
  const heading = id ? name || t(PA.one) : t(PA.newOne);
  const back = { to: paths.accounts, label: t(PA.title) };
  useDocumentTitle(heading);
  if (id && q.isLoading) return <Loading shape="form" />;
  if (id && q.error) {
    return (
      <>
        <PageHeader back={back} title={t(PA.one)} />
        <LoadError error={q.error} retry={() => void q.refetch()} />
      </>
    );
  }
  if (id && !item) return <NotFoundPage />;
  const canWrite = can("tickets:write");
  const ops = api.paymentAccounts as unknown as ResourceApi;
  const refresh = async (saved: Resource | null) => {
    if (saved) qc.setQueryData(ticketKeys.paymentAccount(org.id, saved.id), saved as never);
    await qc.invalidateQueries({ queryKey: ticketKeys.paymentAccounts(org.id) });
    await invalidateLookups(qc, org.id);
  };
  return (
    <>
      <PageHeader
        back={back}
        title={heading}
        badge={item ? <ModeBadge mode={item.mode as PaymentAccountResource["mode"]} /> : null}
        description={id ? undefined : t(PA.newIntro)}
      />
      <WithAuditLog entityId={id}>
        <div className="flex flex-col gap-8">
          {/* What a new account needs next comes first: it sells nothing until it is connected. */}
          {item && canWrite ? (
            <StripeConnection account={item as unknown as PaymentAccountResource} />
          ) : null}
          <EntityEditor
            entityName={PaymentAccount.name}
            schemaVersion={PaymentAccount.schemaVersion}
            schema={PaymentAccount.schema}
            fields={fields}
            resource={item}
            base={{ provider: "stripe" }}
            locales={[]}
            defaultLocale=""
            canWrite={canWrite}
            header={
              item ? <h2 className="-mb-3 text-base font-semibold">{t(PA.details)}</h2> : null
            }
            create={(values) => ops.create({ ...values, provider: "stripe" })}
            update={(itemId, patch, ifMatch) => ops.update(itemId, patch, { ifMatch })}
            reload={(itemId) => ops.get(itemId)}
            onSaved={async (saved, created) => {
              await refresh(saved);
              if (created) await navigate({ to: paths.account(saved.id), replace: true });
            }}
          />
          {/* Deleting is the page's last row, away from what is done here every time. */}
          {item && canWrite ? (
            <div className="flex w-full max-w-3xl flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t pt-5">
              <p className="text-sm text-muted-foreground">{t(PA.deleteHelp)}</p>
              <StatusActions
                item={item}
                name={name || t(PA.one)}
                ops={ops}
                hasStatus={false}
                canPublish={false}
                canDelete
                canRestore
                timeZone={browserTimeZone()}
                refusal={(err) => (errorCode(err) === "in_use" ? t(PA.inUse) : undefined)}
                onDone={async (next, action) => {
                  if (action === "delete") {
                    await refresh(null);
                    await navigate({ to: paths.accounts });
                  } else await refresh(next);
                }}
              />
            </div>
          ) : null}
        </div>
      </WithAuditLog>
    </>
  );
}

/**
 * An edition's codes (F1 to F3): what a buyer types at checkout to lower a price, to unlock hidden
 * types, or both. The list finds a code by its text and narrows to a tag; it says each code's
 * effect, what it applies to, its uses and whether it can be used now. The form of one is the
 * generated one (`EntityEditor`) with rows of its own:
 *
 * - its text, upper case as the server stores it;
 * - its effect and value, a price or an amount typed in the edition's currency, a percentage
 *   otherwise. An amount off is taken off each ticket, so the row says so and holds the limit of
 *   tickets per order beside it (F: "pairs it with `maxPerOrder`");
 * - what it applies to, chosen among four and never implied: every type, chosen types, a pool,
 *   a session.
 *
 * Generating makes many codes with the same terms (the same rows, in a dialog); exporting saves
 * them as CSV. The usage report counts them by tag, as a tab of the list.
 */
import { msg } from "@openodeon/i18n";
import {
  Code,
  CODE_EFFECTS,
  CODE_SCOPES,
  CODES_GENERATE_MAX,
  type CodeEffect,
  type CodeScope,
} from "@openodeon/schema";
import type { CodeResource, TicketTypeResource } from "@openodeon/sdk";
import {
  Alert,
  Badge,
  Button,
  Field,
  Input,
  Select,
  Table,
  TBody,
  Td,
  Textarea,
  Th,
  THead,
  Tr,
} from "@openodeon/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Download, Sparkles, TicketPercent } from "lucide-react";
import { useContext, useEffect, useEffectEvent, useMemo, useState } from "react";
import { api } from "../api/client.ts";
import { useWrite } from "../api/write.ts";
import { useOrg } from "../auth/session.tsx";
import { WithAuditLog } from "../audit/audit.tsx";
import { itemLabel, pickText, useEventCtx, useLookup } from "../content/context.tsx";
import { EntityEditor } from "../content/editor.tsx";
import type { Resource, ResourceApi } from "../content/resources.ts";
import { StatusActions } from "../content/status.tsx";
import { describeEntity, type FieldDesc } from "../forms/describe.ts";
import { F, FieldRow, type CustomRow, type Values } from "../forms/schema-form.tsx";
import type { FieldError, FormErrors } from "../forms/validate.ts";
import { EditLocale } from "../forms/widget.ts";
import { ChoicesWidget } from "../forms/widgets/basic.tsx";
import { errorMessage } from "../i18n/errors.ts";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import { DataList, type Column } from "../lists/data-list.tsx";
import { NotFoundPage } from "../routes/not-found.tsx";
import { useNow } from "../shell/now.ts";
import {
  Loading,
  LoadError,
  PageHeader,
  PrimaryActionButton,
  ScreenTabs,
  StatePanel,
  useDocumentTitle,
} from "../shell/page.tsx";
import { saveResponse } from "./files.ts";
import { useTicketPaths } from "./paths.ts";
import { allTypesQuery, codeQuery, codeReportQuery, ticketKeys } from "./queries.ts";
import {
  ActionDialog,
  MoneyInput,
  NeedsSettings,
  Radios,
  TK,
  useMoney,
  usePriceInvalid,
  useTicketSettings,
} from "./shared.tsx";

export const CO = {
  title: msg("admin.nav.tickets_codes", "Codes"),
  intro: msg(
    "admin.tickets.codes.intro",
    "A code lowers the price of the tickets it applies to, unlocks hidden types and types that need a code, or both. Buyers type it at checkout, or follow a link that carries it.",
  ),
  one: msg("admin.tickets.codes.one", "Code"),
  newOne: msg("admin.tickets.codes.new", "New code"),
  empty: msg(
    "admin.tickets.codes.empty",
    "No code yet. Create one for a discount or a guest list, or generate many at once for a sponsor or a mailing.",
  ),
  find: msg("admin.tickets.codes.find", "Find a code"),
  tabCodes: msg("admin.tickets.codes.tab.codes", "Codes"),
  tabReport: msg("admin.tickets.codes.tab.report", "Use by tag"),
  // Columns.
  effect: msg("admin.tickets.codes.column.effect", "Effect"),
  appliesTo: msg("admin.tickets.codes.column.applies_to", "Applies to"),
  uses: msg("admin.tickets.codes.column.uses", "Uses"),
  status: msg("admin.tickets.codes.column.status", "Now"),
  tag: msg("admin.tickets.codes.column.tag", "Tag"),
  allTags: msg("admin.list.tag.all", "All tags"),
  // What a code does.
  effectNone: msg("admin.tickets.codes.effect.none", "Unlocks only"),
  effectSet: msg("admin.tickets.codes.effect.set", "Each ticket costs {price}"),
  effectSubtract: msg("admin.tickets.codes.effect.subtract", "{amount} off each ticket"),
  effectPercent: msg("admin.tickets.codes.effect.percent", "{percent} off"),
  perOrder: msg(
    "admin.tickets.codes.per_order",
    "{count, plural, one {at most # ticket an order} other {at most # tickets an order}}",
  ),
  scopeAll: msg("admin.tickets.codes.scope.all", "Every ticket type"),
  scopeTypes: msg(
    "admin.tickets.codes.scope.types",
    "{count, plural, one {# ticket type} other {# ticket types}}",
  ),
  scopePool: msg("admin.tickets.codes.scope.pool", "Pool: {name}"),
  scopeSession: msg("admin.tickets.codes.scope.session", "Session: {name}"),
  unknownItem: msg("admin.tickets.codes.scope.unknown", "deleted"),
  usesOf: msg("admin.tickets.codes.uses_of", "{used} of {max}"),
  usesNoLimit: msg("admin.tickets.codes.uses_no_limit", "{used}, no limit"),
  // Whether it can be used now.
  stateValid: msg("admin.tickets.codes.state.valid", "Valid"),
  stateNotYet: msg("admin.tickets.codes.state.not_yet", "From {date}"),
  stateEnded: msg("admin.tickets.codes.state.ended", "Ended {date}"),
  stateUsedUp: msg("admin.tickets.codes.state.used_up", "Used up"),
  stateUntil: msg("admin.tickets.codes.state.until", "Until {date}"),
  // The form's rows.
  codeHelp: msg(
    "admin.tickets.codes.code_help",
    "What buyers type: 3 to 40 letters, digits or dashes. Upper and lower case are the same code.",
  ),
  codeInvalid: msg(
    "admin.tickets.codes.code_invalid",
    "Use 3 to 40 letters, digits or dashes, starting with a letter or a digit.",
  ),
  effectLabel: msg("admin.tickets.codes.effect_label", "What it does"),
  effectNoneOption: msg("admin.tickets.codes.effect_option.none", "Only unlocks"),
  effectNoneHelp: msg(
    "admin.tickets.codes.effect_option.none_help",
    "Shows hidden types and types that need a code. Prices stay as they are.",
  ),
  effectSetOption: msg("admin.tickets.codes.effect_option.set", "Sets the price of each ticket"),
  effectSetHelp: msg(
    "admin.tickets.codes.effect_option.set_help",
    "Each ticket it applies to costs this price, never more than its own.",
  ),
  effectSubtractOption: msg(
    "admin.tickets.codes.effect_option.subtract",
    "Takes an amount off each ticket",
  ),
  effectSubtractHelp: msg(
    "admin.tickets.codes.effect_option.subtract_help",
    "Per ticket, not per order: limit how many tickets of one order take it.",
  ),
  effectPercentOption: msg(
    "admin.tickets.codes.effect_option.percent",
    "Takes a percentage off each ticket",
  ),
  effectPercentHelp: msg(
    "admin.tickets.codes.effect_option.percent_help",
    "100 % makes the tickets free.",
  ),
  setValue: msg("admin.tickets.codes.value.set", "Price of each ticket"),
  subtractValue: msg("admin.tickets.codes.value.subtract", "Amount off each ticket"),
  percentValue: msg("admin.tickets.codes.value.percent", "Percentage off"),
  percentHelp: msg("admin.tickets.codes.value.percent_help", "From 0 to 100."),
  percentInvalid: msg(
    "admin.tickets.codes.value.percent_invalid",
    "Enter a percentage from 0 to 100, with at most 3 decimals.",
  ),
  subtractWarning: msg(
    "admin.tickets.codes.subtract_warning",
    "The amount comes off every ticket the code applies to: an order of 10 tickets takes it off 10 times. Set how many tickets of one order take it.",
  ),
  subtractPerOrder: msg(
    "admin.tickets.codes.subtract_per_order",
    "{count, plural, one {An order takes {amount} off at most # ticket.} other {An order takes {amount} off at most # tickets: {total} in all.}}",
  ),
  perOrderLabel: msg("admin.tickets.codes.per_order_label", "Tickets per order"),
  perOrderHelp: msg(
    "admin.tickets.codes.per_order_help",
    "How many tickets of one order take the code; the others pay their own price. Empty: every ticket it applies to.",
  ),
  effectRequired: msg("admin.tickets.codes.effect_required", "Choose what the code does."),
  valueRequired: msg(
    "admin.tickets.codes.value_required",
    "Give the price, the amount or the percentage.",
  ),
  typesRequired: msg("admin.tickets.codes.types_required", "Choose at least one ticket type."),
  poolRequired: msg("admin.tickets.codes.pool_required", "Choose the pool."),
  sessionRequired: msg("admin.tickets.codes.session_required", "Choose the session."),
  untilBeforeFrom: msg(
    "admin.tickets.codes.until_before_from",
    "The end of the validity must come after its start.",
  ),
  scopeLabel: msg("admin.tickets.codes.scope_label", "Applies to"),
  scopeAllOption: msg("admin.tickets.codes.scope_option.all", "Every ticket type"),
  scopeAllHelp: msg(
    "admin.tickets.codes.scope_option.all_help",
    "Every type of the edition, those added later too.",
  ),
  scopeTypesOption: msg("admin.tickets.codes.scope_option.types", "Chosen ticket types"),
  scopePoolOption: msg("admin.tickets.codes.scope_option.pool", "The tickets of a pool"),
  scopePoolHelp: msg(
    "admin.tickets.codes.scope_option.pool_help",
    "Every type that draws from one of the edition's pools. A session's own pools: choose the session.",
  ),
  scopeSessionOption: msg("admin.tickets.codes.scope_option.session", "The tickets of a session"),
  scopeRequired: msg(
    "admin.tickets.codes.scope_required",
    "Choose what the code applies to: a code never applies to everything unless it says so.",
  ),
  typesLabel: msg("admin.tickets.codes.types_label", "Ticket types"),
  noTypes: msg("admin.tickets.codes.no_types", "The edition has no ticket type yet."),
  poolLabel: msg("admin.tickets.codes.pool_label", "Pool"),
  sessionLabel: msg("admin.tickets.codes.session_label", "Session"),
  usedNow: msg(
    "admin.tickets.codes.used_now",
    "{used, plural, =0 {No ticket holds it yet.} one {# ticket holds it, held ones included.} other {# tickets hold it, held ones included.}}",
  ),
  // Generating.
  generate: msg("admin.tickets.codes.generate", "Generate codes"),
  generateTitle: msg("admin.tickets.codes.generate_title", "Generate codes"),
  generateBody: msg(
    "admin.tickets.codes.generate_body",
    "Makes many codes with the same terms, each with 10 random characters after the prefix, too many to guess. Each can be used once unless you give more uses.",
  ),
  count: msg("admin.tickets.codes.count", "How many"),
  countInvalid: msg("admin.tickets.codes.count_invalid", "Enter a number from 1 to {max}."),
  prefix: msg("admin.tickets.codes.prefix", "Prefix"),
  prefixHelp: msg(
    "admin.tickets.codes.prefix_help",
    "Optional: up to 16 letters and digits before a dash, such as SPONSOR.",
  ),
  prefixInvalid: msg(
    "admin.tickets.codes.prefix_invalid",
    "Use up to 16 letters and digits, without spaces or dashes.",
  ),
  example: msg("admin.tickets.codes.example", "Such as {code}"),
  usesEach: msg("admin.tickets.codes.uses_each", "Uses of each code"),
  usesEachHelp: msg(
    "admin.tickets.codes.uses_each_help",
    "How many tickets each code may lower or unlock. 1 when empty.",
  ),
  generateAction: msg("admin.tickets.codes.generate_action", "Generate"),
  generated: msg(
    "admin.tickets.codes.generated",
    "{count, plural, one {# code made.} other {# codes made.}}",
  ),
  generatedList: msg("admin.tickets.codes.generated_list", "The codes made"),
  saveList: msg("admin.tickets.codes.save_list", "Save as CSV"),
  close: msg("admin.tickets.codes.close", "Close"),
  // Exporting.
  export: msg("admin.tickets.codes.export", "Export CSV"),
  exportTitle: msg("admin.tickets.codes.export_title", "Export codes"),
  exportBody: msg(
    "admin.tickets.codes.export_body",
    "A CSV file of the codes with their terms and uses. Whoever has the file can use the codes.",
  ),
  exportTag: msg("admin.tickets.codes.export_tag", "Codes"),
  allCodes: msg("admin.tickets.codes.all_codes", "Every code"),
  tagged: msg("admin.tickets.codes.tagged", "Tagged {tag}"),
  exportAction: msg("admin.tickets.codes.export_action", "Download"),
  // The report.
  reportIntro: msg(
    "admin.tickets.codes.report_intro",
    "How the codes of each tag were used. Uses count tickets in orders being paid too; sold and the discount count paid tickets that were not cancelled. Test orders are left out.",
  ),
  noTag: msg("admin.tickets.codes.no_tag", "No tag"),
  rCodes: msg("admin.tickets.codes.report.codes", "Codes"),
  rUsed: msg("admin.tickets.codes.report.used", "Uses"),
  rHeld: msg("admin.tickets.codes.report.held", "In orders being paid"),
  rSold: msg("admin.tickets.codes.report.sold", "Tickets sold"),
  rDiscount: msg("admin.tickets.codes.report.discount", "Discount given"),
  reportEmpty: msg("admin.tickets.codes.report_empty", "No code yet, so nothing to count."),
  cancel: msg("admin.tickets.cancel", "Cancel"),
};

/** The fields the code's form asks, in order: `used` is the server's, said above the form. */
const CODE_FIELDS = [
  "code",
  "effect",
  "value",
  "maxPerOrder",
  "appliesTo",
  "ticketTypeIds",
  "allocationId",
  "sessionId",
  "maxUses",
  "validFrom",
  "validUntil",
  "tag",
];

const CODE_DESC = describeEntity(Code.schema as never);
/**
 * What a code does and what it applies to start unchosen: the form never picks them for the person
 * (a code for every type says so because someone chose it). The schema still requires both.
 */
const codeFields = (): FieldDesc[] =>
  CODE_FIELDS.flatMap((n) => CODE_DESC.filter((f) => f.name === n)).map((f) =>
    f.name === "appliesTo" || f.name === "effect" ? { ...f, required: false } : f,
  );
const descOf = (name: string) => CODE_DESC.find((f) => f.name === name)!;

/** A percentage for reading: 12.5 is "12.5%". */
function formatPercent(value: number, locale: string): string {
  try {
    return new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 3 }).format(
      value / 100,
    );
  } catch {
    return `${value}%`; // i18n-ignore: a number and its sign
  }
}

/** What a code does, in a few words. */
export function useEffectText(): (
  code: Pick<CodeResource, "effect" | "value">,
  currency: string,
) => string {
  const t = useT();
  const f = useFormat();
  const money = useMoney();
  return (code, currency) => {
    const v = code.value ?? 0;
    switch (code.effect) {
      case "set":
        return t(CO.effectSet, { price: money(v, currency) });
      case "subtract":
        return t(CO.effectSubtract, { amount: money(v, currency) });
      case "percent":
        return t(CO.effectPercent, { percent: formatPercent(v, f.locale) });
      default:
        return t(CO.effectNone);
    }
  };
}

/**
 * What a code applies to, in a few words, with the names of its pool or session. The edition's
 * sessions are loaded only with `sessionsNamed`: once a listed code names one.
 */
function useScopeText(sessionsNamed: boolean) {
  const t = useT();
  const ctx = useEventCtx();
  const pools = useLookup("allocation");
  const sessions = useLookup("session", sessionsNamed);
  const loading = !sessionsNamed || sessions.isLoading || sessions.isNaming;
  return (
    code: Pick<CodeResource, "appliesTo" | "ticketTypeIds" | "allocationId" | "sessionId">,
  ) => {
    switch (code.appliesTo) {
      case "ticketTypes":
        return t(CO.scopeTypes, { count: code.ticketTypeIds?.length ?? 0 });
      case "allocation":
        return t(CO.scopePool, {
          name: itemLabel(
            "allocation",
            pools.byId.get(code.allocationId ?? ""),
            ctx.locales,
            t(CO.unknownItem),
          ),
        });
      case "session":
        return t(CO.scopeSession, {
          name: itemLabel(
            "session",
            loading ? undefined : sessions.byId.get(code.sessionId ?? ""),
            ctx.locales,
            loading ? "…" : t(CO.unknownItem),
          ),
        });
      default:
        return t(CO.scopeAll);
    }
  };
}

/** A code's scope in the list. A code of a session has the sessions loaded, by `onSession`. */
function Scope({
  code,
  text,
  onSession,
}: {
  code: CodeResource;
  text: (code: CodeResource) => string;
  onSession: () => void;
}) {
  const named = useEffectEvent(onSession);
  const ofSession = code.appliesTo === "session";
  useEffect(() => {
    if (ofSession) named();
  }, [ofSession]);
  return text(code);
}

/** Whether a code can be used now, from its dates and uses: a word and a tone. */
export function codeState(
  code: Pick<CodeResource, "validFrom" | "validUntil" | "maxUses" | "used">,
  now: number,
): "notYet" | "ended" | "usedUp" | "valid" {
  if (code.validFrom && Date.parse(code.validFrom) > now) return "notYet";
  if (code.validUntil && Date.parse(code.validUntil) <= now) return "ended";
  if (code.maxUses !== undefined && (code.used ?? 0) >= code.maxUses) return "usedUp";
  return "valid";
}

function CodeStateBadge({ code }: { code: CodeResource }) {
  const t = useT();
  const f = useFormat();
  const ctx = useEventCtx();
  const state = codeState(code, useNow());
  const at = (v: string) => f.dateTime(v, ctx.timeZone);
  if (state === "notYet")
    return <Badge tone="info">{t(CO.stateNotYet, { date: at(code.validFrom!) })}</Badge>;
  if (state === "ended")
    return <Badge tone="neutral">{t(CO.stateEnded, { date: at(code.validUntil!) })}</Badge>;
  if (state === "usedUp") return <Badge tone="warning">{t(CO.stateUsedUp)}</Badge>;
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <Badge tone="success">{t(CO.stateValid)}</Badge>
      {code.validUntil ? (
        <span className="text-xs text-muted-foreground">
          {t(CO.stateUntil, { date: at(code.validUntil) })}
        </span>
      ) : null}
    </span>
  );
}

/** The codes tab and the report tab. */
function CodeTabs({ current }: { current: "codes" | "report" }) {
  const t = useT();
  const paths = useTicketPaths();
  return (
    <ScreenTabs
      label={t(CO.title)}
      current={current}
      tabs={[
        { id: "codes", label: t(CO.tabCodes), to: paths.codes },
        { id: "report", label: t(CO.tabReport), to: paths.codesReport },
      ]}
    />
  );
}

export function CodesScreen() {
  const t = useT();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const paths = useTicketPaths();
  const effectText = useEffectText();
  const [sessionsNamed, setSessionsNamed] = useState(false);
  const scopeText = useScopeText(sessionsNamed);
  const f = useFormat();
  const { q, settings } = useTicketSettings();
  const edition = ctx.edition!;
  const report = useQuery(codeReportQuery(org.id, edition.id));
  useDocumentTitle(t(CO.title));
  const canWrite = can("codes:write");
  const tags = useMemo(
    () =>
      (report.data?.items ?? []).flatMap((r) => (r.tag ? [{ value: r.tag, label: r.tag }] : [])),
    [report.data],
  );
  if (q.isLoading) return <Loading shape="list" />;
  if (q.error) return <LoadError error={q.error} retry={() => void q.refetch()} />;
  const header = (
    <PageHeader
      title={t(CO.title)}
      description={settings ? t(CO.intro) : undefined}
      actions={
        settings && canWrite ? (
          <>
            <ExportCodes tags={tags.map((x) => x.value)} />
            <GenerateCodes currency={settings.currency} />
          </>
        ) : null
      }
    />
  );
  if (!settings) {
    return (
      <>
        {header}
        <NeedsSettings />
      </>
    );
  }
  const currency = settings.currency;
  const columns: Column[] = [
    {
      id: "effect",
      header: t(CO.effect),
      summary: true,
      cell: (r) => {
        const c = r as unknown as CodeResource;
        return (
          <span className="flex flex-col">
            <span>{effectText(c, currency)}</span>
            {c.maxPerOrder ? (
              <span className="text-xs text-muted-foreground">
                {t(CO.perOrder, { count: c.maxPerOrder })}
              </span>
            ) : null}
          </span>
        );
      },
    },
    {
      id: "scope",
      header: t(CO.appliesTo),
      summary: true,
      cell: (r) => (
        <Scope
          code={r as unknown as CodeResource}
          text={scopeText}
          onSession={() => setSessionsNamed(true)}
        />
      ),
    },
    {
      id: "uses",
      header: t(CO.uses),
      className: "tabular-nums",
      cell: (r) => {
        const c = r as unknown as CodeResource;
        const used = f.number(c.used ?? 0);
        return c.maxUses === undefined
          ? t(CO.usesNoLimit, { used })
          : t(CO.usesOf, { used, max: f.number(c.maxUses) });
      },
    },
    {
      id: "state",
      header: t(CO.status),
      cell: (r) => <CodeStateBadge code={r as unknown as CodeResource} />,
    },
    {
      id: "tag",
      header: t(CO.tag),
      cell: (r) => (typeof r.tag === "string" ? r.tag : ""),
    },
  ];
  return (
    <>
      {header}
      <CodeTabs current="codes" />
      <DataList
        queryKey={ticketKeys.codes(org.id, edition.id)}
        ops={api.codes as unknown as ResourceApi}
        params={{ edition: edition.id }}
        sorts={["code", "createdAt", "updatedAt"]}
        hasStatus={false}
        hasPosition={false}
        filters={
          tags.length
            ? [
                {
                  id: "tag",
                  label: t(CO.tag),
                  options: [{ value: "", label: t(CO.allTags) }, ...tags],
                  server: (v: string): Record<string, string> => (v ? { tag: v } : {}),
                },
              ]
            : []
        }
        search={{ param: "q", label: t(CO.find) }}
        title={(r) => String(r.code ?? "")}
        titleHeader={t(CO.one)}
        itemLink={(r) => paths.code(r.id)}
        columns={columns}
        newLink={paths.code("new")}
        canWrite={canWrite}
        canPublish={false}
        timeZone={ctx.timeZone}
        emptyHint={t(CO.empty)}
        icon={TicketPercent}
      />
    </>
  );
}

/** "Export CSV": every code, or those of one tag. */
function ExportCodes({ tags }: { tags: string[] }) {
  const t = useT();
  const ctx = useEventCtx();
  const [open, setOpen] = useState(false);
  const [tag, setTag] = useState("");
  const download = useWrite({
    run: async () => {
      const res = await api.codes.export({
        edition: ctx.edition!.id,
        ...(tag ? { tag } : {}),
      });
      await saveResponse(res, `${ctx.event.slug}-codes${tag ? `-${tag}` : ""}.csv`);
    },
    after: () => setOpen(false),
    failure: "inline",
  });
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Download aria-hidden="true" />
        {t(CO.export)}
      </Button>
      <ActionDialog
        open={open}
        onClose={() => {
          setOpen(false);
          download.reset();
        }}
        title={t(CO.exportTitle)}
        description={t(CO.exportBody)}
        actionLabel={t(CO.exportAction)}
        cancelLabel={t(CO.cancel)}
        busy={download.isPending}
        onAction={() => download.mutate()}
      >
        {tags.length ? (
          <Field label={t(CO.exportTag)}>
            <Select value={tag} onChange={(e) => setTag(e.target.value)}>
              <option value="">{t(CO.allCodes)}</option>
              {tags.map((x) => (
                <option key={x} value={x}>
                  {t(CO.tagged, { tag: x })}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        {download.error ? <Alert tone="danger">{errorMessage(t, download.error)}</Alert> : null}
      </ActionDialog>
    </>
  );
}

const errorText = (t: ReturnType<typeof useT>, e: FieldError | undefined) =>
  e ? t(e.message, e.values as never) : undefined;

/**
 * What a code does and its value, with the limit of tickets per order: an amount off is per
 * ticket, so that row says what a large order would take off and asks for the limit.
 */
function EffectFields({
  values,
  set,
  errors,
  disabled,
  currency,
}: {
  values: Values;
  set: (name: string, value: unknown) => void;
  errors: FormErrors;
  disabled: boolean;
  currency: string;
}) {
  const t = useT();
  const money = useMoney();
  const priceInvalid = usePriceInvalid();
  const effect = values.effect as CodeEffect | undefined;
  const value = typeof values.value === "number" ? values.value : undefined;
  const perOrder = typeof values.maxPerOrder === "number" ? values.maxPerOrder : undefined;
  const [percentText, setPercentText] = useState<string | null>(null);
  const options: { value: CodeEffect; label: string; help: string }[] = [
    { value: "none", label: t(CO.effectNoneOption), help: t(CO.effectNoneHelp) },
    { value: "percent", label: t(CO.effectPercentOption), help: t(CO.effectPercentHelp) },
    { value: "subtract", label: t(CO.effectSubtractOption), help: t(CO.effectSubtractHelp) },
    { value: "set", label: t(CO.effectSetOption), help: t(CO.effectSetHelp) },
  ];
  const valueError =
    values.__valueInvalid === true
      ? effect === "percent"
        ? t(CO.percentInvalid)
        : priceInvalid(currency)
      : errorText(t, errors.value);
  return (
    <div className="flex flex-col gap-5">
      <Radios
        label={t(CO.effectLabel)}
        name="code-effect"
        value={effect}
        options={options.filter((o) => (CODE_EFFECTS as readonly string[]).includes(o.value))}
        disabled={disabled}
        error={errorText(t, errors.effect)}
        onChange={(v) => {
          set("effect", v);
          // A price, an amount and a percentage are not the same number.
          set("value", undefined);
          set("__valueInvalid", false);
          setPercentText(null);
        }}
      />
      {effect === "set" || effect === "subtract" ? (
        <Field
          label={t(effect === "set" ? CO.setValue : CO.subtractValue)}
          help={valueError ? undefined : t(TK.priceHelp, { currency })}
          error={valueError}
          requiredLabel={t(F.required)}
        >
          <MoneyInput
            value={value}
            currency={currency}
            disabled={disabled}
            onChange={(minor) => {
              set("__valueInvalid", minor === null);
              set("value", minor === null ? undefined : minor);
            }}
          />
        </Field>
      ) : effect === "percent" ? (
        <Field
          label={t(CO.percentValue)}
          help={valueError ? undefined : t(CO.percentHelp)}
          error={valueError}
          requiredLabel={t(F.required)}
        >
          <span className="inline-flex items-center gap-2">
            <Input
              type="text"
              inputMode="decimal"
              autoComplete="off"
              className="w-24 text-end tabular-nums"
              disabled={disabled}
              value={percentText ?? (value === undefined ? "" : String(value))}
              onChange={(e) => {
                const text = e.target.value;
                setPercentText(text);
                const s = text.trim().replace(",", ".");
                const n = s === "" ? undefined : /^\d+(\.\d{1,3})?$/.test(s) ? Number(s) : NaN;
                const bad = n !== undefined && (Number.isNaN(n) || n > 100);
                set("__valueInvalid", bad);
                set("value", bad ? undefined : n);
              }}
            />
            <span className="text-sm text-muted-foreground" aria-hidden="true">
              %
            </span>
          </span>
        </Field>
      ) : null}
      {effect === "subtract" ? (
        <Alert tone={perOrder ? "info" : "warning"}>
          {perOrder && value
            ? t(CO.subtractPerOrder, {
                count: perOrder,
                amount: money(value, currency),
                total: money(value * perOrder, currency),
              })
            : t(CO.subtractWarning)}
        </Alert>
      ) : null}
      <Field
        label={t(CO.perOrderLabel)}
        help={errors.maxPerOrder ? undefined : t(CO.perOrderHelp)}
        error={errorText(t, errors.maxPerOrder)}
      >
        <Input
          type="number"
          min={1}
          step={1}
          inputMode="numeric"
          className="w-28"
          disabled={disabled}
          value={perOrder ?? ""}
          onChange={(e) =>
            set(
              "maxPerOrder",
              e.target.value === "" ? undefined : Math.max(1, Math.trunc(Number(e.target.value))),
            )
          }
        />
      </Field>
    </div>
  );
}

/** What a code applies to: one of four, said, and the types, pool or session it names. */
function ScopeFields({
  values,
  set,
  errors,
  disabled,
  types,
}: {
  values: Values;
  set: (name: string, value: unknown) => void;
  errors: FormErrors;
  disabled: boolean;
  types: readonly TicketTypeResource[];
}) {
  const t = useT();
  const ctx = useEventCtx();
  const locale = useContext(EditLocale) ?? ctx.defaultLocale;
  const scope = values.appliesTo as CodeScope | undefined;
  const options: { value: CodeScope; label: string; help?: string }[] = [
    { value: "allTypes", label: t(CO.scopeAllOption), help: t(CO.scopeAllHelp) },
    { value: "ticketTypes", label: t(CO.scopeTypesOption) },
    { value: "allocation", label: t(CO.scopePoolOption), help: t(CO.scopePoolHelp) },
    { value: "session", label: t(CO.scopeSessionOption) },
  ];
  const typeField: FieldDesc = {
    ...descOf("ticketTypeIds"),
    label: { text: t(CO.typesLabel) },
    required: true,
    options: types.map((x) => ({
      value: x.id,
      label: { text: pickText(x.name, ctx.locales) ?? x.id },
    })),
  };
  return (
    <div className="flex flex-col gap-5">
      <Radios
        label={t(CO.scopeLabel)}
        name="code-scope"
        value={scope}
        options={options.filter((o) => (CODE_SCOPES as readonly string[]).includes(o.value))}
        disabled={disabled}
        error={errors.appliesTo ? t(CO.scopeRequired) : undefined}
        onChange={(v) => {
          set("appliesTo", v);
          // The scope says what it names: the ids of the others go.
          if (v !== "ticketTypes") set("ticketTypeIds", undefined);
          if (v !== "allocation") set("allocationId", undefined);
          if (v !== "session") set("sessionId", undefined);
        }}
      />
      {scope === "ticketTypes" ? (
        types.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t(CO.noTypes)}</p>
        ) : (
          <FieldRow
            field={typeField}
            value={values.ticketTypeIds}
            onChange={(v) => set("ticketTypeIds", Array.isArray(v) && v.length ? v : undefined)}
            error={errors.ticketTypeIds}
            locales={ctx.locales}
            locale={locale}
            disabled={disabled}
            widget={ChoicesWidget}
          />
        )
      ) : scope === "allocation" ? (
        <FieldRow
          field={{ ...descOf("allocationId"), label: { text: t(CO.poolLabel) }, required: true }}
          value={values.allocationId}
          onChange={(v) => set("allocationId", v)}
          error={errors.allocationId}
          locales={ctx.locales}
          locale={locale}
          disabled={disabled}
        />
      ) : scope === "session" ? (
        <FieldRow
          field={{ ...descOf("sessionId"), label: { text: t(CO.sessionLabel) }, required: true }}
          value={values.sessionId}
          onChange={(v) => set("sessionId", v)}
          error={errors.sessionId}
          locales={ctx.locales}
          locale={locale}
          disabled={disabled}
        />
      ) : null}
    </div>
  );
}

const valueRule = (values: Values): FormErrors =>
  values.__valueInvalid === true ? { value: { message: CO.percentInvalid } } : {};

function effectRow(currency: string): CustomRow {
  return {
    covers: ["effect", "value", "maxPerOrder"],
    validate: valueRule,
    render: (args) => <EffectFields {...args} currency={currency} />,
  };
}

function scopeRow(types: readonly TicketTypeResource[]): CustomRow {
  return {
    covers: ["appliesTo", "ticketTypeIds", "allocationId", "sessionId"],
    render: (args) => <ScopeFields {...args} types={types} />,
  };
}

/** The code's text, upper case as buyers' codes are compared. */
const codeTextRow: CustomRow = {
  covers: ["code"],
  render: ({ values, set, errors, disabled }) => (
    <CodeTextField {...{ values, set, errors, disabled }} />
  ),
};

function CodeTextField({
  values,
  set,
  errors,
  disabled,
}: {
  values: Values;
  set: (name: string, value: unknown) => void;
  errors: FormErrors;
  disabled: boolean;
}) {
  const t = useT();
  return (
    <Field
      label={t(CO.one)}
      help={errors.code ? undefined : t(CO.codeHelp)}
      error={errors.code ? t(CO.codeInvalid) : undefined}
      requiredLabel={t(F.required)}
    >
      <Input
        value={typeof values.code === "string" ? values.code : ""}
        maxLength={40}
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        className="w-72 max-w-full font-mono uppercase"
        onChange={(e) => set("code", e.target.value.toUpperCase().replace(/\s/g, "") || undefined)}
      />
    </Field>
  );
}

/** One code: `codeId` is "new" for a new one. */
export function CodeScreen({ codeId }: { codeId: string }) {
  const id = codeId === "new" ? null : codeId;
  const t = useT();
  const f = useFormat();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const paths = useTicketPaths();
  const { q: settingsQ, settings } = useTicketSettings();
  const q = useQuery(codeQuery(org.id, id));
  const types = useQuery(allTypesQuery(org.id, ctx.edition!.id));
  const fields = useMemo(() => codeFields(), []);
  const item = id ? (q.data as Resource | undefined) : undefined;
  const heading = item ? String(item.code) : t(CO.newOne);
  const back = { to: paths.codes, label: t(CO.title) };
  useDocumentTitle(heading);
  if ((id && q.isLoading) || settingsQ.isLoading || types.isLoading)
    return <Loading shape="form" />;
  const error = (id ? q.error : null) ?? settingsQ.error ?? types.error;
  if (error) {
    return (
      <>
        <PageHeader back={back} title={t(CO.one)} />
        <LoadError error={error} retry={() => void q.refetch()} />
      </>
    );
  }
  if (!settings) {
    return (
      <>
        <PageHeader back={back} title={heading} />
        <NeedsSettings />
      </>
    );
  }
  if (id && !item) return <NotFoundPage />;
  const canWrite = can("codes:write");
  const ops = api.codes as unknown as ResourceApi;
  const refresh = async (saved: Resource | null) => {
    if (saved) qc.setQueryData(ticketKeys.code(org.id, saved.id), saved as never);
    await qc.invalidateQueries({ queryKey: ticketKeys.codeLists(org.id) });
  };
  const custom = {
    code: codeTextRow,
    effect: effectRow(settings.currency),
    appliesTo: scopeRow(types.data ?? []),
  };
  return (
    <>
      <PageHeader
        back={back}
        title={<span className="font-mono">{heading}</span>}
        badge={item ? <CodeStateBadge code={item as unknown as CodeResource} /> : null}
      />
      <WithAuditLog entityId={id}>
        <EntityEditor
          entityName={Code.name}
          schemaVersion={Code.schemaVersion}
          schema={Code.schema}
          fields={fields}
          resource={item}
          base={{ editionId: ctx.edition!.id }}
          locales={ctx.locales}
          defaultLocale={ctx.defaultLocale}
          canWrite={canWrite}
          custom={custom}
          header={
            item ? (
              <p className="text-sm text-muted-foreground">
                {t(CO.usedNow, { used: f.number(Number(item.used ?? 0)) })}
              </p>
            ) : null
          }
          create={(values) => ops.create({ ...values, editionId: ctx.edition!.id })}
          update={(itemId, patch, ifMatch) => ops.update(itemId, patch, { ifMatch })}
          reload={(itemId) => ops.get(itemId)}
          onSaved={async (saved, created) => {
            await refresh(saved);
            if (created) await navigate({ to: paths.code(saved.id), replace: true });
          }}
          actions={
            item ? (
              <StatusActions
                item={item}
                name={heading}
                ops={ops}
                hasStatus={false}
                canPublish={false}
                canDelete={canWrite}
                canRestore={canWrite}
                timeZone={ctx.timeZone}
                onDone={async (next, action) => {
                  if (action === "delete") {
                    await refresh(null);
                    await navigate({ to: paths.codes });
                  } else await refresh(next);
                }}
              />
            ) : null
          }
        />
      </WithAuditLog>
    </>
  );
}

/** A code `PREFIX-` and ten characters of the generated alphabet, to show what generating makes. */
const sampleCode = (prefix: string) => `${prefix ? `${prefix.toUpperCase()}-` : ""}7KQ2MXH9RA`;

/** Generate: many codes with one set of terms, then the list of what was made, to save. */
function GenerateCodes({ currency }: { currency: string }) {
  const t = useT();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const types = useQuery(allTypesQuery(org.id, ctx.edition!.id));
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState("10");
  const [prefix, setPrefix] = useState("");
  const [values, setValues] = useState<Values>({});
  const [errors, setErrors] = useState<FormErrors>({});
  const [made, setMade] = useState<string[] | null>(null);
  const set = (name: string, value: unknown) =>
    setValues((v) => {
      const next = { ...v };
      if (value === undefined) delete next[name];
      else next[name] = value;
      return next;
    });
  const countN = Number(count);
  const countBad = !/^\d+$/.test(count.trim()) || countN < 1 || countN > CODES_GENERATE_MAX;
  const prefixBad = prefix.trim() !== "" && !/^[A-Za-z0-9]{1,16}$/.test(prefix.trim());
  const generate = useWrite({
    run: () => {
      const body: Record<string, unknown> = { editionId: ctx.edition!.id, count: countN };
      if (prefix.trim()) body.prefix = prefix.trim();
      for (const k of [
        "effect",
        "value",
        "appliesTo",
        "ticketTypeIds",
        "allocationId",
        "sessionId",
        "maxUses",
        "maxPerOrder",
        "validFrom",
        "validUntil",
        "tag",
      ])
        if (values[k] !== undefined) body[k] = values[k];
      return api.codes.generate(body as never);
    },
    done: (r) => t(CO.generated, { count: r.created }),
    invalidates: [ticketKeys.codeLists(org.id)],
    after: (r) => setMade(r.codes),
    failure: "inline",
  });
  const check = (): boolean => {
    const e: FormErrors = {};
    const effect = values.effect as string | undefined;
    if (!effect) e.effect = { message: CO.effectRequired };
    if (effect && effect !== "none" && (values.value === undefined || values.__valueInvalid))
      e.value = { message: CO.valueRequired };
    const scope = values.appliesTo as string | undefined;
    if (!scope) e.appliesTo = { message: CO.scopeRequired };
    if (scope === "ticketTypes" && !(values.ticketTypeIds as string[] | undefined)?.length)
      e.ticketTypeIds = { message: CO.typesRequired };
    if (scope === "allocation" && !values.allocationId)
      e.allocationId = { message: CO.poolRequired };
    if (scope === "session" && !values.sessionId) e.sessionId = { message: CO.sessionRequired };
    if (
      typeof values.validFrom === "string" &&
      typeof values.validUntil === "string" &&
      Date.parse(values.validUntil) <= Date.parse(values.validFrom)
    )
      e.validUntil = { message: CO.untilBeforeFrom };
    setErrors(e);
    return Object.keys(e).length === 0 && !countBad && !prefixBad;
  };
  const [tried, setTried] = useState(false);
  const close = () => {
    setOpen(false);
    setMade(null);
    setTried(false);
    setErrors({});
    generate.reset();
  };
  const saveList = () => {
    const csv = `code\r\n${(made ?? []).join("\r\n")}\r\n`;
    const href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = href;
    a.download = `${ctx.event.slug}-codes-${prefix.trim().toUpperCase() || "generated"}.csv`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  };
  const locale = ctx.defaultLocale;
  const plain = (name: string) => (
    <FieldRow
      field={descOf(name)}
      value={values[name]}
      onChange={(v) => set(name, v)}
      error={errors[name]}
      locales={ctx.locales}
      locale={locale}
      disabled={generate.isPending}
    />
  );
  return (
    <>
      <PrimaryActionButton onClick={() => setOpen(true)}>
        <Sparkles aria-hidden="true" />
        <span>{t(CO.generate)}</span>
      </PrimaryActionButton>
      {made ? (
        <ActionDialog
          open={open}
          onClose={close}
          title={t(CO.generated, { count: made.length })}
          actionLabel={t(CO.saveList)}
          cancelLabel={t(CO.close)}
          busy={false}
          onAction={saveList}
        >
          <Field label={t(CO.generatedList)}>
            <Textarea readOnly rows={8} className="font-mono text-sm" value={made.join("\n")} />
          </Field>
        </ActionDialog>
      ) : (
        <ActionDialog
          open={open}
          onClose={close}
          title={t(CO.generateTitle)}
          description={t(CO.generateBody)}
          actionLabel={t(CO.generateAction)}
          cancelLabel={t(CO.cancel)}
          busy={generate.isPending}
          onAction={() => {
            setTried(true);
            if (check()) generate.mutate();
          }}
        >
          <div className="flex max-h-[60vh] flex-col gap-5 overflow-y-auto pe-1">
            <div className="flex flex-wrap gap-4">
              <Field
                label={t(CO.count)}
                error={
                  tried && countBad ? t(CO.countInvalid, { max: CODES_GENERATE_MAX }) : undefined
                }
                requiredLabel={t(F.required)}
              >
                <Input
                  type="number"
                  min={1}
                  max={CODES_GENERATE_MAX}
                  className="w-28"
                  value={count}
                  onChange={(e) => setCount(e.target.value)}
                />
              </Field>
              <Field
                label={t(CO.prefix)}
                help={prefixBad ? undefined : t(CO.example, { code: sampleCode(prefix.trim()) })}
                error={prefixBad ? t(CO.prefixInvalid) : undefined}
              >
                <Input
                  value={prefix}
                  maxLength={16}
                  autoComplete="off"
                  spellCheck={false}
                  className="w-44 font-mono uppercase"
                  onChange={(e) => setPrefix(e.target.value)}
                />
              </Field>
            </div>
            <p className="-mt-3 text-xs text-muted-foreground">{t(CO.prefixHelp)}</p>
            <EffectFields
              values={values}
              set={set}
              errors={errors}
              disabled={generate.isPending}
              currency={currency}
            />
            <ScopeFields
              values={values}
              set={set}
              errors={errors}
              disabled={generate.isPending}
              types={types.data ?? []}
            />
            <Field label={t(CO.usesEach)} help={t(CO.usesEachHelp)}>
              <Input
                type="number"
                min={1}
                className="w-28"
                value={typeof values.maxUses === "number" ? values.maxUses : ""}
                onChange={(e) =>
                  set(
                    "maxUses",
                    e.target.value === ""
                      ? undefined
                      : Math.max(1, Math.trunc(Number(e.target.value))),
                  )
                }
              />
            </Field>
            {plain("validFrom")}
            {plain("validUntil")}
            {plain("tag")}
          </div>
          {generate.error ? <Alert tone="danger">{errorMessage(t, generate.error)}</Alert> : null}
        </ActionDialog>
      )}
    </>
  );
}

/** The codes' use by tag (`GET /v1/codes/report`). */
export function CodesReportScreen() {
  const t = useT();
  const f = useFormat();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const money = useMoney();
  const paths = useTicketPaths();
  const { q: settingsQ, settings } = useTicketSettings();
  const report = useQuery(codeReportQuery(org.id, ctx.edition!.id));
  useDocumentTitle(t(CO.tabReport));
  const header = <PageHeader title={t(CO.title)} description={t(CO.reportIntro)} />;
  if (settingsQ.isLoading || report.isLoading) return <Loading shape="table" />;
  const error = settingsQ.error ?? report.error;
  if (error) return <LoadError error={error} retry={() => void report.refetch()} />;
  if (!settings) {
    return (
      <>
        {header}
        <NeedsSettings />
      </>
    );
  }
  const rows = report.data?.items ?? [];
  const currency = report.data?.currency ?? settings.currency;
  return (
    <>
      {header}
      <CodeTabs current="report" />
      {rows.length === 0 ? (
        <StatePanel
          icon={<TicketPercent />}
          title={t(CO.tabReport)}
          description={t(CO.reportEmpty)}
        />
      ) : (
        <Table>
          <THead>
            <Tr>
              <Th>{t(CO.tag)}</Th>
              <Th className="text-end">{t(CO.rCodes)}</Th>
              <Th className="text-end">{t(CO.rUsed)}</Th>
              <Th className="text-end">{t(CO.rHeld)}</Th>
              <Th className="text-end">{t(CO.rSold)}</Th>
              <Th className="text-end">{t(CO.rDiscount)}</Th>
            </Tr>
          </THead>
          <TBody>
            {rows.map((r) => (
              <Tr key={r.tag ?? ""}>
                <Td className="font-medium">
                  {r.tag ? (
                    <Link
                      to={paths.codes}
                      search={{ tag: r.tag } as never}
                      className="hover:underline"
                    >
                      {r.tag}
                    </Link>
                  ) : (
                    <span className="text-muted-foreground">{t(CO.noTag)}</span>
                  )}
                </Td>
                <Td className="text-end tabular-nums">{f.number(r.codes)}</Td>
                <Td className="text-end tabular-nums">{f.number(r.used)}</Td>
                <Td className="text-end tabular-nums">{f.number(r.held)}</Td>
                <Td className="text-end tabular-nums">{f.number(r.sold)}</Td>
                <Td className="text-end tabular-nums">{money(r.discount, currency)}</Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      )}
    </>
  );
}

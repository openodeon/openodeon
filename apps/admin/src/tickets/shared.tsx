/**
 * What the ticketing screens share: the edition's settings (whose currency every price is in), the
 * panel shown before they exist, the tabs of the types screen, and the price input.
 */
import { msg } from "@openodeon/i18n";
import { currencyExponent } from "@openodeon/schema";
import type { TicketSettingsResource } from "@openodeon/sdk";
import { Button, Checkbox, cn, Dialog, Input, useFieldControl } from "@openodeon/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Settings2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useOrg } from "../auth/session.tsx";
import { useEventCtx } from "../content/context.tsx";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import { StatePanel } from "../shell/page.tsx";
import { formatMoney, inputToMinor, minorToInput } from "./money.ts";
import { useTicketPaths } from "./paths.ts";
import { settingsQuery } from "./queries.ts";

export const TK = {
  types: msg("admin.nav.tickets_types", "Ticket types"),
  pools: msg("admin.tickets.pools.title", "Pools"),
  priceLists: msg("admin.nav.tickets_price_lists", "Price lists"),
  settings: msg("admin.nav.tickets_settings", "Settings"),
  needsSettingsTitle: msg("admin.tickets.needs_settings.title", "Start with the ticket settings"),
  needsSettingsBody: msg(
    "admin.tickets.needs_settings.body",
    "Choose the currency prices are in, and the payment account buyers pay into. Ticket types and price lists come next.",
  ),
  openSettings: msg("admin.tickets.needs_settings.open", "Open the settings"),
  priceHelp: msg("admin.tickets.price.help", "In {currency}, tax included."),
  priceInvalid: msg(
    "admin.tickets.price.invalid",
    "Enter an amount in {currency}, with at most {decimals, plural, =0 {no decimals} one {# decimal} other {# decimals}}.",
  ),
  unlimited: msg("admin.tickets.unlimited", "No limit"),
  readOnly: msg(
    "admin.tickets.read_only",
    "Your role can see the ticket catalog but not change it.",
  ),
  noMail: msg(
    "admin.tickets.no_mail",
    "This install sends no mail. Its operator sets mail up; until then buyers get nothing by mail.",
  ),
};

/** Whether the install sends mail (`me.instance.mail`): without it, nothing mails buyers. */
export function useSendsMail(): boolean {
  return useOrg().me.instance.mail;
}

/** The edition's ticket settings (null before they exist), and the currency of its prices. */
export function useTicketSettings() {
  const { org } = useOrg();
  const ctx = useEventCtx();
  const q = useQuery(settingsQuery(org.id, ctx.edition!.id));
  const settings: TicketSettingsResource | null | undefined = q.data;
  return { q, settings, currency: settings?.currency ?? null };
}

/** The screen of a part of the catalog before the edition has its ticket settings. */
export function NeedsSettings() {
  const t = useT();
  const paths = useTicketPaths();
  return (
    <StatePanel
      icon={<Settings2 />}
      title={t(TK.needsSettingsTitle)}
      description={t(TK.needsSettingsBody)}
    >
      <Button asChild>
        <Link to={paths.settings}>{t(TK.openSettings)}</Link>
      </Button>
    </StatePanel>
  );
}

/** "Ticket types" and "Pools", the two lists of the types screen. */
export function TypeTabs({ current }: { current: "types" | "pools" }) {
  const t = useT();
  const paths = useTicketPaths();
  return (
    <ScreenTabs
      label={t(TK.types)}
      current={current}
      tabs={[
        { id: "types", label: t(TK.types), to: paths.types },
        { id: "pools", label: t(TK.pools), to: paths.pools },
      ]}
    />
  );
}

/** The tabs of a screen: links, the current one marked for screen readers too. */
export function ScreenTabs<Id extends string>({
  label,
  current,
  tabs,
}: {
  label: string;
  current: Id;
  tabs: { id: Id; label: string; to: string }[];
}) {
  return (
    <nav aria-label={label} className="mb-4 border-b">
      <ul className="-mb-px flex flex-wrap gap-1">
        {tabs.map((tab) => (
          <li key={tab.id}>
            <Link
              to={tab.to}
              aria-current={tab.id === current ? "page" : undefined}
              className={cn(
                "inline-flex h-9 items-center border-b-2 px-3 text-sm font-medium transition-colors",
                tab.id === current
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:border-border hover:text-foreground",
              )}
            >
              {tab.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** A minor-unit amount for reading, in the admin's language. */
export function useMoney(): (amount: number, currency: string) => string {
  const f = useFormat();
  return (amount, currency) => formatMoney(amount, currency, f.locale);
}

/** The message of a price that cannot be read, for `currency`. */
export function usePriceInvalid(): (currency: string) => string {
  const t = useT();
  return (currency) => t(TK.priceInvalid, { currency, decimals: currencyExponent(currency) });
}

/**
 * A price typed in the major unit of `currency` ("12.50") and held in its minor unit (1250).
 * `onChange` gets the amount, `undefined` when the input is empty, `null` while what is typed is
 * no price. Inside a `Field`, it takes the field's label; elsewhere, `label` names it.
 */
export function MoneyInput({
  value,
  currency,
  onChange,
  disabled,
  label,
  placeholder,
  invalid,
  className,
}: {
  value: number | undefined;
  currency: string;
  onChange: (minor: number | null | undefined) => void;
  disabled?: boolean;
  label?: string;
  placeholder?: string;
  invalid?: boolean;
  className?: string;
}) {
  const control = useFieldControl();
  const [raw, setRaw] = useState<string | null>(null);
  const shown = raw ?? (value === undefined ? "" : minorToInput(value, currency));
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <Input
        {...control}
        {...(label ? { "aria-label": label } : {})}
        aria-invalid={invalid || control["aria-invalid"] ? true : undefined}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        value={shown}
        placeholder={placeholder}
        disabled={disabled}
        className="w-28 text-end tabular-nums"
        onChange={(e) => {
          setRaw(e.target.value);
          onChange(inputToMinor(e.target.value, currency));
        }}
        onBlur={() => {
          // A price that reads is shown as the currency writes it; one that does not stays as typed.
          if (raw !== null && inputToMinor(raw, currency) !== null) setRaw(null);
        }}
      />
      <span className="text-sm text-muted-foreground">{currency}</span>
    </span>
  );
}

/**
 * A dialog that asks before a write and stays open, with its choices and the write's failure,
 * until the write is done: `Dialog` with Cancel and the action. `busy` disables both while the
 * write runs; the caller closes it on success (`useWrite`'s `after`).
 */
export function ActionDialog({
  open,
  onClose,
  title,
  description,
  children,
  actionLabel,
  cancelLabel,
  onAction,
  busy,
  disabled,
  destructive,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  actionLabel: string;
  cancelLabel: string;
  onAction: () => void;
  busy: boolean;
  disabled?: boolean;
  destructive?: boolean;
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && !busy && onClose()}
      title={title}
      description={description}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button
            variant={destructive ? "destructive" : "primary"}
            onClick={onAction}
            disabled={busy || disabled}
            aria-busy={busy}
          >
            {actionLabel}
          </Button>
        </>
      }
    >
      {children}
    </Dialog>
  );
}

/**
 * One choice among a few, each said in full: radio buttons in a fieldset whose legend is `label`,
 * each option with a line of help under it when it has one.
 */
export function Radios<V extends string>({
  label,
  name,
  value,
  options,
  onChange,
  disabled,
  error,
}: {
  label: ReactNode;
  name: string;
  value: V | undefined;
  options: { value: V; label: string; help?: string; disabled?: boolean }[];
  onChange: (value: V) => void;
  disabled?: boolean;
  error?: string;
}) {
  return (
    <fieldset className="flex flex-col gap-2" aria-invalid={error ? true : undefined}>
      <legend className="mb-1 text-sm font-medium">{label}</legend>
      {options.map((o) => (
        <label key={o.value} className="flex items-start gap-2 text-sm">
          <input
            type="radio"
            name={name}
            value={o.value}
            checked={value === o.value}
            disabled={disabled || o.disabled}
            onChange={() => onChange(o.value)}
            className="mt-0.5 size-4 shrink-0 accent-primary"
          />
          <span className="flex flex-col">
            <span>{o.label}</span>
            {o.help ? <span className="text-xs text-muted-foreground">{o.help}</span> : null}
          </span>
        </label>
      ))}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}

/** A checkbox inside an inline `Field`, named by the field's label and described by its help. */
export function FieldCheckbox({
  checked,
  onChange,
  disabled,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  const control = useFieldControl();
  return (
    <Checkbox
      {...control}
      checked={checked}
      disabled={disabled}
      onChange={(e) => onChange(e.target.checked)}
    />
  );
}

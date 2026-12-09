/**
 * The screen of a website or an app that is off: a product the event has, which nobody turned on
 * yet (`product-setup.ts`). Whoever may edit it turns it on by choosing a starting point
 * (`starters.ts`), so its first screen is a website or an app to change, not an empty one. The
 * shell puts it in place of every screen of the section, as it does for a product the event lacks
 * (`products.tsx`).
 */
import { msg, type MessageDescriptor } from "@openodeon/i18n";
import { Alert, Button, cn } from "@openodeon/ui";
import { useQueryClient } from "@tanstack/react-query";
import { Globe, Smartphone } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { useOrg } from "../auth/session.tsx";
import { useEventCtx } from "../content/context.tsx";
import { errorMessage } from "../i18n/errors.ts";
import { useT } from "../i18n/i18n.tsx";
import { productTurnedOn } from "./product-setup.ts";
import type { Product } from "./products.tsx";

export const PS = {
  siteTitle: msg("admin.start.site.title", "The website is off"),
  siteBody: msg(
    "admin.start.site.body",
    "Choose what it starts from to turn it on. Its pages show your content as you add it, and you can change everything afterwards. Nothing is public until you publish.",
  ),
  siteOn: msg("admin.start.site.turn_on", "Turn on the website"),
  appTitle: msg("admin.start.app.title", "The app is off"),
  appBody: msg(
    "admin.start.app.body",
    "Choose what it starts from to turn it on. Its screens show your content as you add it, and you can change everything afterwards. Nothing reaches phones until you publish.",
  ),
  appOn: msg("admin.start.app.turn_on", "Turn on the app"),
  readOnly: msg("admin.start.read_only", "An editor of the event can turn it on."),
  choose: msg("admin.start.choose", "Start from"),
  turningOn: msg("admin.start.turning_on", "Turning on…"),
};

/** A starting point: what `starters.ts` writes for its `id`. */
export interface Starter {
  id: string;
  label: MessageDescriptor;
  description: MessageDescriptor;
}

export const SITE_STARTERS: readonly Starter[] = [
  {
    id: "full",
    label: msg("admin.start.site.full", "Full website"),
    description: msg(
      "admin.start.site.full_help",
      "A home page with the lineup, the news and the partners, then Program, News and Information pages, all in the menu.",
    ),
  },
  {
    id: "one-page",
    label: msg("admin.start.site.one_page", "One page"),
    description: msg(
      "admin.start.site.one_page_help",
      "Everything on the home page: the lineup, the schedule, the questions and the partners.",
    ),
  },
  {
    id: "empty",
    label: msg("admin.start.site.empty", "Empty website"),
    description: msg("admin.start.site.empty_help", "No page: build every page yourself."),
  },
];

export const APP_STARTERS: readonly Starter[] = [
  {
    id: "full",
    label: msg("admin.start.app.full", "Full app"),
    description: msg(
      "admin.start.app.full_help",
      "Home, Schedule, Lineup and Map in the tab bar, News and Info under More.",
    ),
  },
  {
    id: "essentials",
    label: msg("admin.start.app.essentials", "Essentials"),
    description: msg(
      "admin.start.app.essentials_help",
      "Three tabs: Home, Schedule and Info. Add more screens when you need them.",
    ),
  },
];

export const startersOf = (product: Product) => (product === "site" ? SITE_STARTERS : APP_STARTERS);

export function ProductStart({ product }: { product: Product }) {
  const t = useT();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const qc = useQueryClient();
  const titleId = useId();
  const starters = startersOf(product);
  const [starter, setStarter] = useState(starters[0]!.id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const site = product === "site";
  const canWrite = can(site ? "site:write" : "app:write");
  const Icon = site ? Globe : Smartphone;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { startApp, startSite } = await import("./starters.ts");
      if (site) await startSite(ctx.event, ctx.locales, starter);
      else await startApp(ctx.event, starter);
      await productTurnedOn(qc, org.id, ctx.event.id, product);
    } catch (err) {
      // On the page, where it stays. The screen goes away with the product on, so `busy` only
      // ends here.
      setError(err);
      setBusy(false);
    }
  };

  return (
    <section
      aria-labelledby={titleId}
      data-testid={`product-start-${product}`}
      className="mx-auto flex w-full max-w-2xl flex-col gap-6 py-8 sm:py-12"
    >
      <header className="flex flex-col items-start gap-3">
        <span
          aria-hidden="true"
          className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground"
        >
          <Icon className="size-6" />
        </span>
        <h1 id={titleId} className="text-2xl font-semibold tracking-tight">
          {t(site ? PS.siteTitle : PS.appTitle)}
        </h1>
        <p className="max-w-prose text-muted-foreground">
          {canWrite ? t(site ? PS.siteBody : PS.appBody) : t(PS.readOnly)}
        </p>
      </header>
      {canWrite ? (
        <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-5" noValidate>
          <fieldset className="flex flex-col gap-2" disabled={busy}>
            <legend className="mb-2 text-sm font-medium">{t(PS.choose)}</legend>
            {starters.map((x) => (
              <label
                key={x.id}
                className={cn(
                  "flex cursor-pointer items-start gap-3 rounded-lg border p-4 hover:bg-muted has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                  starter === x.id && "border-primary bg-accent hover:bg-accent",
                )}
              >
                <input
                  type="radio"
                  name={`${product}-starter`}
                  value={x.id}
                  checked={starter === x.id}
                  onChange={() => setStarter(x.id)}
                  className="mt-1 size-4 shrink-0 accent-primary"
                />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="font-medium">{t(x.label)}</span>
                  <span className="text-sm text-muted-foreground">{t(x.description)}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {error ? <Alert tone="danger">{errorMessage(t, error)}</Alert> : null}
          <div>
            <Button type="submit" disabled={busy} aria-busy={busy}>
              {busy ? t(PS.turningOn) : t(site ? PS.siteOn : PS.appOn)}
            </Button>
          </div>
        </form>
      ) : null}
    </section>
  );
}

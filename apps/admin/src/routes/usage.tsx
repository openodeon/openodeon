/**
 * The organization's limits and what counts against each, read from `GET /v1/usage`.
 * Read-only: the operator of the install sets limits. Near or at one, the screen says whom to
 * contact, with a link when the install names an address for it (`useContactUrl`). An organization
 * without limits (every self-hosted install) sees what it uses.
 */
import { msg, type MessageDescriptor } from "@openodeon/i18n";
import type { Usage } from "@openodeon/sdk";
import { Alert, Badge, Card, CardContent, Progress } from "@openodeon/ui";
import { useQuery } from "@tanstack/react-query";
import { useOrg } from "../auth/session.tsx";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import { Loading, LoadError, PageHeader, useDocumentTitle } from "../shell/page.tsx";
import { useContactUrl } from "../shell/products.tsx";
import { usageQuery } from "./queries.ts";

type LimitKey = keyof Usage["limits"];

/** The share of a limit from which the screen says the organization is close to it. */
export const NEAR_LIMIT = 0.8;

const U = {
  title: msg("admin.usage.title", "Usage and limits"),
  of: msg("admin.usage.of", "{used} of {limit}"),
  unlimited: msg("admin.usage.unlimited", "{used} · no limit"),
  near: msg("admin.usage.near", "Close to the limit"),
  reached: msg("admin.usage.reached", "Limit reached"),
  reachedAlert: msg(
    "admin.usage.reached_alert",
    "Your organization has reached a limit of its plan: it cannot add more of it until it uses less. Contact us to raise the limit.",
  ),
  nearAlert: msg(
    "admin.usage.near_alert",
    "Your organization is close to a limit of its plan. Contact us if you need more.",
  ),
  contact: msg("admin.usage.contact", "Ask for a higher limit"),
};

const ROWS: { key: LimitKey; label: MessageDescriptor; help: MessageDescriptor }[] = [
  {
    key: "events",
    label: msg("admin.usage.events", "Events"),
    help: msg("admin.usage.events_help", "Events of the organization. Deleted ones do not count."),
  },
  {
    key: "members",
    label: msg("admin.usage.members", "Members"),
    help: msg("admin.usage.members_help", "Members, and invitations not yet accepted."),
  },
  {
    key: "storage_bytes",
    label: msg("admin.usage.storage_bytes", "Storage"),
    help: msg(
      "admin.usage.storage_bytes_help",
      "The media library, uploaded and imported files, and the street maps of your maps.",
    ),
  },
  {
    key: "custom_domains",
    label: msg("admin.usage.custom_domains", "Custom domains"),
    help: msg(
      "admin.usage.custom_domains_help",
      "Domain names of your event websites. A domain and its www count once.",
    ),
  },
  {
    key: "live_streams",
    label: msg("admin.usage.live_streams", "Live connections"),
    help: msg(
      "admin.usage.live_streams_help",
      "Apps and websites following live updates right now, on the server that answered.",
    ),
  },
];

export type LimitState = "none" | "ok" | "near" | "reached";

/** Where a usage stands against its limit. A limit of 0 is reached at once. */
export function limitState(used: number, limit: number | null): LimitState {
  if (limit === null) return "none";
  if (used >= limit) return "reached";
  return used >= limit * NEAR_LIMIT ? "near" : "ok";
}

export function UsagePage() {
  const t = useT();
  const f = useFormat();
  const { org } = useOrg();
  useDocumentTitle(t(U.title));
  const q = useQuery(usageQuery(org.id));
  const href = useContactUrl({ org: org.slug });
  if (q.isLoading) return <Loading shape="table" count={5} className="max-w-3xl" />;
  if (q.error || !q.data) return <LoadError error={q.error} retry={() => void q.refetch()} />;
  const { limits, usage } = q.data;
  const contact = href ? (
    <>
      {" "}
      <a
        href={href}
        className="font-medium underline underline-offset-4"
        data-testid="usage-contact"
      >
        {t(U.contact)}
      </a>
    </>
  ) : null;
  const states = ROWS.map((r) => limitState(usage[r.key], limits[r.key]));
  const value = (key: LimitKey, n: number) => (key === "storage_bytes" ? f.bytes(n) : f.number(n));
  return (
    <>
      <PageHeader title={t(U.title)} />
      <div className="flex max-w-3xl flex-col gap-4">
        {states.includes("reached") ? (
          <Alert tone="warning">
            {t(U.reachedAlert)}
            {contact}
          </Alert>
        ) : states.includes("near") ? (
          <Alert tone="info">
            {t(U.nearAlert)}
            {contact}
          </Alert>
        ) : null}
        <Card>
          <CardContent className="divide-y divide-border p-0">
            {ROWS.map((r, i) => {
              const used = usage[r.key];
              const limit = limits[r.key];
              const state = states[i]!;
              const text =
                limit === null
                  ? t(U.unlimited, { used: value(r.key, used) })
                  : t(U.of, { used: value(r.key, used), limit: value(r.key, limit) });
              return (
                <section
                  key={r.key}
                  aria-labelledby={`usage-${r.key}`}
                  data-testid={`usage-${r.key}`}
                  data-state={state}
                  className="flex flex-col gap-2 p-4"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                    <h2 id={`usage-${r.key}`} className="flex items-center gap-2 font-medium">
                      {t(r.label)}
                      {state === "reached" ? (
                        <Badge tone="warning">{t(U.reached)}</Badge>
                      ) : state === "near" ? (
                        <Badge tone="info">{t(U.near)}</Badge>
                      ) : null}
                    </h2>
                    <span className="text-sm text-muted-foreground tabular-nums">{text}</span>
                  </div>
                  {limit !== null ? (
                    <Progress
                      label={`${t(r.label)}: ${text}`}
                      value={used}
                      max={Math.max(limit, 1)}
                      tone={
                        state === "reached" ? "danger" : state === "near" ? "warning" : "default"
                      }
                    />
                  ) : null}
                  <p className="text-sm text-muted-foreground">{t(r.help)}</p>
                </section>
              );
            })}
          </CardContent>
        </Card>
      </div>
    </>
  );
}

/**
 * Whether AI agents (MCP) and API clients may connect to this install, read from
 * `GET /v1/instance/mcp`. Read-only: the operator turns it on and limits its scopes with
 * `odeon mcp enable [--scopes ...]`, for the install and per organization (`--org`); the page shows
 * what applies to this organization, not the command. Instance settings never change from the admin.
 */
import { msg } from "@openodeon/i18n";
import {
  Alert,
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@openodeon/ui";
import { useQuery } from "@tanstack/react-query";
import { PlugZap } from "lucide-react";
import { useOrg } from "../auth/session.tsx";
import { useT } from "../i18n/i18n.tsx";
import { Loading, LoadError, PageHeader, useDocumentTitle } from "../shell/page.tsx";
import { PERMISSION_LABELS } from "./members.tsx";
import { instanceMcpQuery } from "./queries.ts";

const MC = {
  title: msg("admin.mcp.title", "AI agents and API clients"),
  state: msg("admin.mcp.state", "On this install"),
  enabled: msg("admin.mcp.enabled", "Enabled"),
  disabled: msg("admin.mcp.disabled", "Not enabled"),
  enabledBody: msg(
    "admin.mcp.enabled_body",
    "Agents connect to {endpoint}, API clients to {api} with a bearer token.",
  ),
  disabledBody: msg(
    "admin.mcp.disabled_body",
    "The operator of this install turns it on. It cannot be turned on from the admin.",
  ),
  orgDisabledBody: msg(
    "admin.mcp.org_disabled_body",
    "It is on for this install but not for your organization. The operator of this install turns it on for your organization. It cannot be turned on from the admin.",
  ),
  scopes: msg("admin.mcp.scopes", "Allowed scopes"),
  scopesAll: msg(
    "admin.mcp.scopes_all",
    "No limit set by the operator: tokens may carry any of these scopes.",
  ),
  scopesLimited: msg(
    "admin.mcp.scopes_limited",
    "The operator limited tokens to these scopes. A token never does more than its user's role allows.",
  ),
  version: msg("admin.mcp.version", "Server version {version}"),
};

export function McpPage() {
  const t = useT();
  const { org } = useOrg();
  useDocumentTitle(t(MC.title));
  const q = useQuery(instanceMcpQuery(org.id));
  if (q.isLoading) return <Loading shape="form" />;
  if (q.error || !q.data) return <LoadError error={q.error} retry={() => void q.refetch()} />;
  const s = q.data;
  const on = s.organization.enabled;
  const origin = window.location.origin;
  const capped = s.organization.scopes;
  const scopes = (capped ?? s.scopesSupported).filter((x) => x !== "offline_access");
  const label = (scope: string) =>
    scope in PERMISSION_LABELS
      ? t(PERMISSION_LABELS[scope as keyof typeof PERMISSION_LABELS])
      : scope;
  return (
    <>
      <PageHeader title={t(MC.title)} />
      <div className="flex max-w-3xl flex-col gap-4">
        <Card>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2">
              <PlugZap className="size-5" aria-hidden="true" />
              {t(MC.state)}
              <Badge tone={on ? "success" : "neutral"} data-testid="mcp-state">
                {on ? t(MC.enabled) : t(MC.disabled)}
              </Badge>
            </CardTitle>
            <CardDescription>{t(MC.version, { version: s.version })}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 text-sm">
            {on ? (
              <p>{t(MC.enabledBody, { endpoint: `${origin}/mcp`, api: `${origin}/v1` })}</p>
            ) : (
              <Alert tone="info">{t(s.enabled ? MC.orgDisabledBody : MC.disabledBody)}</Alert>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>{t(MC.scopes)}</CardTitle>
            <CardDescription>{capped ? t(MC.scopesLimited) : t(MC.scopesAll)}</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col gap-1.5 text-sm">
              {scopes.map((x) => (
                <li key={x} className="flex flex-wrap items-baseline gap-2">
                  <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{x}</code>
                  <span className="text-muted-foreground">{label(x)}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>
    </>
  );
}

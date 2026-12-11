/**
 * The install's build machines and app shell rollouts, for instance admins only: agents with when
 * they were last seen, a new agent's token shown once with the command that starts it, revoking;
 * rollouts of a shell version to a ring with a prominent manual Stop. An event's ring is set on its
 * app's Identity tab.
 */
import { msg } from "@openodeon/i18n";
import { APP_RINGS, type AppRing } from "@openodeon/schema";
import type {
  BuildAgent,
  BuildAgentIssued,
  BuildRollout,
  BuildRolloutResult,
} from "@openodeon/sdk";
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  ConfirmDialog,
  Dialog,
  EmptyState,
  Field,
  Input,
  Select,
  Table,
  TBody,
  Td,
  Th,
  THead,
  Tr,
  useToast,
} from "@openodeon/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Cpu, Octagon, Plus, Rocket } from "lucide-react";
import { useState, type FormEvent } from "react";
import { api } from "../api/client.ts";
import { useWrite } from "../api/write.ts";
import { AI } from "../app/settings/identity.tsx";
import { PlatformMark } from "../app/settings/platform-icons.tsx";
import { AS, Panel } from "../app/settings/shared.tsx";
import { BS } from "../app/builds/strings.tsx";
import { useInstanceAdmin } from "../auth/instance.ts";
import { useOrg } from "../auth/session.tsx";
import { errorMessage } from "../i18n/errors.ts";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import { useNow } from "../shell/now.ts";
import { Loading, LoadError, PageHeader, useDocumentTitle } from "../shell/page.tsx";
import { buildAgentsQuery, buildRolloutsQuery, instanceKeys } from "./queries.ts";

const BA = {
  title: msg("admin.nav.build_agents", "Build machines"),
  forbidden: msg(
    "admin.build_agents.forbidden",
    "Only the install's instance admins manage build machines and rollouts.",
  ),
  agents: msg("admin.build_agents.agents", "Agents"),
  agentsHelp: msg(
    "admin.build_agents.agents_help",
    "Each agent has its own token. A revoked token stops working at once; the agent's builds go back to the queue.",
  ),
  add: msg("admin.build_agents.add", "Add an agent"),
  none: msg("admin.build_agents.none", "No build machine yet."),
  colName: msg("admin.build_agents.col.name", "Name"),
  colPlatforms: msg("admin.build_agents.col.platforms", "Builds"),
  colSeen: msg("admin.build_agents.col.seen", "Last seen"),
  colCreated: msg("admin.build_agents.col.created", "Added"),
  never: msg("admin.build_agents.never", "Never"),
  online: msg("admin.build_agents.online", "Online"),
  revoked: msg("admin.build_agents.revoked", "Revoked {when}"),
  revoke: msg("admin.build_agents.revoke", "Revoke"),
  revokeTitle: msg("admin.build_agents.revoke_title", "Revoke {name}?"),
  revokeBody: msg(
    "admin.build_agents.revoke_body",
    "Its token stops working at once. A build it holds goes back to the queue when its lease runs out. This cannot be undone: add a new agent to use the machine again.",
  ),
  revokedToast: msg("admin.build_agents.revoked_toast", "{name} revoked."),
  cancel: msg("admin.build_agents.cancel", "Cancel"),
  name: msg("admin.build_agents.name", "Name"),
  nameHelp: msg("admin.build_agents.name_help", "Which machine it is, like mac-mini-1."),
  platforms: msg("admin.build_agents.platforms", "Platforms it builds"),
  platformsNone: msg("admin.build_agents.platforms_none", "Choose at least one."),
  create: msg("admin.build_agents.create", "Create the token"),
  creating: msg("admin.build_agents.creating", "Creating…"),
  tokenTitle: msg("admin.build_agents.token_title", "The token of {name}"),
  tokenOnce: msg(
    "admin.build_agents.token_once",
    "Copy it now: it is shown this once and cannot be read again. Whoever has it can take builds, with every organization's store credentials for real builds.",
  ),
  token: msg("admin.build_agents.token", "Token"),
  command: msg(
    "admin.build_agents.command",
    "On the Mac, in a checkout of the release this server runs",
  ),
  commandHelp: msg(
    "admin.build_agents.command_help",
    "Add --dry-run to build without signing or uploading. apps/build-agent/README.md lists what the Mac needs.",
  ),
  copy: msg("admin.build_agents.copy", "Copy"),
  copied: msg("admin.build_agents.copied", "Copied."),
  done: msg("admin.build_agents.done", "I copied it"),
  jobNote: msg(
    "admin.build_agents.job_note",
    "What an agent is building shows on the build's page in its organization.",
  ),
  rollouts: msg("admin.build_agents.rollouts", "Rollouts"),
  rolloutsHelp: msg(
    "admin.build_agents.rollouts_help",
    "A rollout starts a build of one shell version for every app of a ring. Stop ends it: builds no agent has taken are cancelled, builds in progress finish.",
  ),
  newRollout: msg("admin.build_agents.new_rollout", "Start a rollout"),
  noRollouts: msg("admin.build_agents.no_rollouts", "No rollout yet."),
  colRing: msg("admin.build_agents.col.ring", "Ring"),
  colShell: msg("admin.build_agents.col.shell", "Shell"),
  colTarget: msg("admin.build_agents.col.target", "For"),
  colBuilds: msg("admin.build_agents.col.builds", "Builds"),
  colState: msg("admin.build_agents.col.state", "State"),
  running: msg("admin.build_agents.running", "Running"),
  stoppedAt: msg("admin.build_agents.stopped_at", "Stopped {when}"),
  stop: msg("admin.build_agents.stop", "Stop"),
  stopTitle: msg(
    "admin.build_agents.stop_title",
    "Stop the rollout of {shell} to the {ring} ring?",
  ),
  stopBody: msg(
    "admin.build_agents.stop_body",
    "Builds no agent has taken yet are cancelled and never handed out. Builds in progress finish. A stopped rollout cannot be resumed.",
  ),
  stopped: msg("admin.build_agents.stopped", "Rollout stopped."),
  ring: msg("admin.build_agents.ring", "Ring"),
  shell: msg("admin.build_agents.shell", "Shell version"),
  target: msg("admin.build_agents.target", "Upload to"),
  rolloutConfirm: msg("admin.build_agents.rollout_confirm", "Start the rollout"),
  rolloutBody: msg(
    "admin.build_agents.rollout_body",
    "Every app of the ring with an id for a chosen platform gets a real build, started in its organization with you as the person who started it.",
  ),
  rolloutResult: msg(
    "admin.build_agents.rollout_result",
    "{started, plural, one {# build started} other {# builds started}}, {skipped, plural, one {# app skipped} other {# apps skipped}}.",
  ),
  shellInvalid: msg("admin.build_agents.shell_invalid", "Three numbers, like 0.4.0."),
};

/** Seen this recently: it is polling for work now. */
const ONLINE_MS = 2 * 60_000;

export function BuildAgentsPage() {
  const t = useT();
  useDocumentTitle(t(BA.title));
  const admin = useInstanceAdmin();
  return (
    <>
      <PageHeader title={t(BA.title)} />
      {admin ? (
        <div className="flex max-w-5xl flex-col gap-5">
          <Agents />
          <Rollouts />
        </div>
      ) : (
        <Alert tone="info">{t(BA.forbidden)}</Alert>
      )}
    </>
  );
}

function Agents() {
  const t = useT();
  const now = useNow();
  const f = useFormat();
  const qc = useQueryClient();
  const { org } = useOrg();
  const q = useQuery(buildAgentsQuery(org.id));
  const [adding, setAdding] = useState(false);
  const [issued, setIssued] = useState<BuildAgentIssued | null>(null);
  const [revoking, setRevoking] = useState<BuildAgent | null>(null);
  const revoke = useWrite({
    run: (agent: BuildAgent) => api.instance.revokeBuildAgent(agent.id),
    done: (_r, agent) => t(BA.revokedToast, { name: agent.name }),
    invalidates: [instanceKeys.buildAgents(org.id)],
  });
  return (
    <Panel
      title={t(BA.agents)}
      description={t(BA.agentsHelp)}
      testId="build-agents"
      actions={
        <Button size="sm" onClick={() => setAdding(true)} data-testid="build-agent-add">
          <Plus aria-hidden="true" />
          {t(BA.add)}
        </Button>
      }
    >
      {q.isLoading ? (
        <Loading shape="table" />
      ) : q.error ? (
        <LoadError error={q.error} retry={() => void q.refetch()} />
      ) : !q.data?.items.length ? (
        <EmptyState icon={<Cpu />} title={t(BA.none)} />
      ) : (
        <Table>
          <THead>
            <Tr>
              <Th>{t(BA.colName)}</Th>
              <Th>{t(BA.colPlatforms)}</Th>
              <Th>{t(BA.colSeen)}</Th>
              <Th className="hidden md:table-cell">{t(BA.colCreated)}</Th>
              <Th>
                <span className="sr-only">{t(BA.revoke)}</span>
              </Th>
            </Tr>
          </THead>
          <TBody>
            {q.data.items.map((a) => {
              const online =
                !a.revokedAt && a.lastSeenAt && now - Date.parse(a.lastSeenAt) < ONLINE_MS;
              return (
                <Tr key={a.id} className={a.revokedAt ? "opacity-60" : undefined}>
                  <Td className="font-medium">{a.name}</Td>
                  <Td>
                    <span className="flex gap-1">
                      {a.platforms.map((p) => (
                        <PlatformMark key={p} platform={p} />
                      ))}
                    </span>
                  </Td>
                  <Td className="whitespace-nowrap">
                    {a.revokedAt ? (
                      <Badge tone="neutral">
                        {t(BA.revoked, { when: f.relative(a.revokedAt) })}
                      </Badge>
                    ) : online ? (
                      <Badge tone="success">{t(BA.online)}</Badge>
                    ) : a.lastSeenAt ? (
                      <time
                        dateTime={a.lastSeenAt}
                        title={f.dateTime(a.lastSeenAt)}
                        className="text-muted-foreground"
                      >
                        {f.relative(a.lastSeenAt)}
                      </time>
                    ) : (
                      <span className="text-muted-foreground">{t(BA.never)}</span>
                    )}
                  </Td>
                  <Td className="hidden whitespace-nowrap text-muted-foreground md:table-cell">
                    {f.dateTime(a.createdAt)}
                  </Td>
                  <Td className="text-end">
                    {a.revokedAt ? null : (
                      <Button size="sm" variant="ghost" onClick={() => setRevoking(a)}>
                        {t(BA.revoke)}
                      </Button>
                    )}
                  </Td>
                </Tr>
              );
            })}
          </TBody>
        </Table>
      )}
      <p className="text-xs text-muted-foreground">{t(BA.jobNote)}</p>
      <Dialog open={adding} onOpenChange={setAdding} title={t(BA.add)}>
        {adding ? (
          <NewAgentForm
            onDone={(r) => {
              setAdding(false);
              setIssued(r);
              void qc.invalidateQueries({ queryKey: instanceKeys.buildAgents(org.id) });
            }}
          />
        ) : null}
      </Dialog>
      <Dialog
        open={issued !== null}
        onOpenChange={(o) => !o && setIssued(null)}
        title={issued ? t(BA.tokenTitle, { name: issued.agent.name }) : ""}
        size="lg"
      >
        {issued ? <IssuedToken issued={issued} onDone={() => setIssued(null)} /> : null}
      </Dialog>
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(o) => !o && setRevoking(null)}
        title={t(BA.revokeTitle, { name: revoking?.name ?? "" })}
        description={t(BA.revokeBody)}
        confirmLabel={t(BA.revoke)}
        cancelLabel={t(BA.cancel)}
        destructive
        onConfirm={async () => {
          if (revoking) await revoke.attempt(revoking);
        }}
      />
    </Panel>
  );
}

function NewAgentForm({ onDone }: { onDone: (r: BuildAgentIssued) => void }) {
  const t = useT();
  const [name, setName] = useState("");
  const [platforms, setPlatforms] = useState<("ios" | "android")[]>(["ios", "android"]);
  const [errors, setErrors] = useState<{ name?: boolean; platforms?: boolean }>({});
  const create = useWrite({
    run: () => api.instance.createBuildAgent({ name: name.trim(), platforms }),
    after: onDone,
    // The error shows in the form.
    failure: "inline",
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const errs = { name: !name.trim(), platforms: platforms.length === 0 };
    setErrors(errs);
    if (!errs.name && !errs.platforms) create.mutate();
  };
  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-4">
      <Field
        label={t(BA.name)}
        help={t(BA.nameHelp)}
        error={errors.name ? t(BA.nameHelp) : undefined}
      >
        <Input value={name} autoComplete="off" onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field
        label={t(BA.platforms)}
        group
        error={errors.platforms ? t(BA.platformsNone) : undefined}
      >
        <div className="flex gap-4">
          {(["ios", "android"] as const).map((p) => (
            <label key={p} className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={platforms.includes(p)}
                onChange={(e) =>
                  setPlatforms((x) =>
                    e.currentTarget.checked ? [...new Set([...x, p])] : x.filter((y) => y !== p),
                  )
                }
              />
              {t(p === "ios" ? AS.ios : AS.android)}
            </label>
          ))}
        </div>
      </Field>
      {create.error ? <Alert tone="danger">{errorMessage(t, create.error)}</Alert> : null}
      <div className="flex justify-end">
        <Button type="submit" disabled={create.isPending}>
          {create.isPending ? t(BA.creating) : t(BA.create)}
        </Button>
      </div>
    </form>
  );
}

/** The agent's command line, from apps/build-agent/README.md. Shell commands are not translated. */
export function agentCommand(token: string, server: string, platforms: readonly string[]): string {
  const p = platforms.length === 1 ? ` --platform ${platforms[0]}` : "";
  return `export ODEON_BUILD_AGENT_TOKEN=${token}\nnode apps/build-agent/src/main.ts run --server ${server}${p}`;
}

function IssuedToken({ issued, onDone }: { issued: BuildAgentIssued; onDone: () => void }) {
  const t = useT();
  const toast = useToast();
  const command = agentCommand(issued.token, window.location.origin, issued.agent.platforms);
  const copy = async (text: string) => {
    await navigator.clipboard?.writeText(text);
    toast({ title: t(BA.copied), tone: "success" });
  };
  return (
    <div className="flex flex-col gap-4">
      <Alert tone="warning">{t(BA.tokenOnce)}</Alert>
      <Field label={t(BA.token)}>
        <div className="flex gap-2">
          <Input
            readOnly
            value={issued.token}
            className="font-mono text-xs"
            data-testid="build-agent-token"
            onFocus={(e) => e.currentTarget.select()}
          />
          <Button type="button" variant="outline" onClick={() => void copy(issued.token)}>
            <Copy aria-hidden="true" />
            {t(BA.copy)}
          </Button>
        </div>
      </Field>
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-medium">{t(BA.command)}</p>
          <Button type="button" size="sm" variant="ghost" onClick={() => void copy(command)}>
            <Copy aria-hidden="true" />
            {t(BA.copy)}
          </Button>
        </div>
        <pre className="overflow-x-auto rounded-md bg-rail p-3 font-mono text-xs leading-5 text-rail-foreground">
          <code>{command}</code>
        </pre>
        <p className="text-xs text-muted-foreground">{t(BA.commandHelp)}</p>
      </div>
      <div className="flex justify-end">
        <Button onClick={onDone}>{t(BA.done)}</Button>
      </div>
    </div>
  );
}

function Rollouts() {
  const t = useT();
  const f = useFormat();
  const qc = useQueryClient();
  const { org } = useOrg();
  const q = useQuery(buildRolloutsQuery(org.id));
  const [creating, setCreating] = useState(false);
  const [stopping, setStopping] = useState<BuildRollout | null>(null);
  const [result, setResult] = useState<BuildRolloutResult | null>(null);
  const stop = useWrite({
    run: (rollout: BuildRollout) => api.instance.stopBuildRollout(rollout.id),
    done: t(BA.stopped),
    invalidates: [instanceKeys.buildRollouts(org.id)],
  });
  return (
    <Panel
      title={t(BA.rollouts)}
      description={t(BA.rolloutsHelp)}
      testId="build-rollouts"
      actions={
        <Button size="sm" variant="outline" onClick={() => setCreating(true)}>
          <Rocket aria-hidden="true" />
          {t(BA.newRollout)}
        </Button>
      }
    >
      {result ? (
        <Alert
          tone="info"
          title={t(BA.rolloutResult, {
            started: result.started.length,
            skipped: result.skipped.length,
          })}
        >
          {result.skipped.length ? (
            <ul className="mt-1 list-disc ps-4 text-xs">
              {result.skipped.map((s) => (
                <li key={`${s.eventId}:${s.platform}`}>
                  <span className="font-mono">{s.eventId.slice(0, 8)}</span>{" "}
                  {t(s.platform === "ios" ? AS.ios : AS.android)}: {s.error}
                  {s.missing?.length ? ` (${s.missing.join(", ")})` : ""}
                </li>
              ))}
            </ul>
          ) : null}
        </Alert>
      ) : null}
      {q.isLoading ? (
        <Loading shape="table" />
      ) : q.error ? (
        <LoadError error={q.error} retry={() => void q.refetch()} />
      ) : !q.data?.items.length ? (
        <p className="text-sm text-muted-foreground">{t(BA.noRollouts)}</p>
      ) : (
        <Table>
          <THead>
            <Tr>
              <Th>{t(BA.colShell)}</Th>
              <Th>{t(BA.colRing)}</Th>
              <Th className="hidden md:table-cell">{t(BA.colTarget)}</Th>
              <Th className="text-end">{t(BA.colBuilds)}</Th>
              <Th>{t(BA.colState)}</Th>
            </Tr>
          </THead>
          <TBody>
            {q.data.items.map((r) => (
              <Tr key={r.id}>
                <Td>
                  <span className="flex items-center gap-2">
                    <code className="font-mono text-xs">{r.shellVersion}</code>
                    {r.platforms.map((p) => (
                      <PlatformMark key={p} platform={p} />
                    ))}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {f.dateTime(r.createdAt)}
                  </span>
                </Td>
                <Td>{t(AI.ringName[r.ring])}</Td>
                <Td className="hidden md:table-cell">{t(BS.target[r.target])}</Td>
                <Td className="text-end tabular-nums">{f.number(r.builds)}</Td>
                <Td>
                  {r.stoppedAt ? (
                    <Badge tone="neutral">
                      {t(BA.stoppedAt, { when: f.relative(r.stoppedAt) })}
                    </Badge>
                  ) : (
                    <span className="flex flex-wrap items-center gap-2">
                      <Badge tone="info">{t(BA.running)}</Badge>
                      <Button
                        size="sm"
                        variant="destructive"
                        onClick={() => setStopping(r)}
                        data-testid="rollout-stop"
                      >
                        <Octagon aria-hidden="true" />
                        {t(BA.stop)}
                      </Button>
                    </span>
                  )}
                </Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      )}
      <Dialog
        open={creating}
        onOpenChange={setCreating}
        title={t(BA.newRollout)}
        description={t(BA.rolloutBody)}
      >
        {creating ? (
          <NewRolloutForm
            onDone={(r) => {
              setCreating(false);
              setResult(r);
              void qc.invalidateQueries({ queryKey: instanceKeys.buildRollouts(org.id) });
            }}
          />
        ) : null}
      </Dialog>
      <ConfirmDialog
        open={stopping !== null}
        onOpenChange={(o) => !o && setStopping(null)}
        title={
          stopping
            ? t(BA.stopTitle, { shell: stopping.shellVersion, ring: t(AI.ringName[stopping.ring]) })
            : ""
        }
        description={t(BA.stopBody)}
        confirmLabel={t(BA.stop)}
        cancelLabel={t(BA.cancel)}
        destructive
        onConfirm={async () => {
          if (stopping) await stop.attempt(stopping);
        }}
      />
    </Panel>
  );
}

function NewRolloutForm({ onDone }: { onDone: (r: BuildRolloutResult) => void }) {
  const t = useT();
  const [ring, setRing] = useState<AppRing>("internal");
  const [shell, setShell] = useState("");
  const [platforms, setPlatforms] = useState<("ios" | "android")[]>(["ios", "android"]);
  const [target, setTarget] = useState<"internal" | "store">("internal");
  const [invalid, setInvalid] = useState(false);
  const create = useWrite({
    run: () =>
      api.instance.createBuildRollout({ ring, shellVersion: shell.trim(), platforms, target }),
    after: onDone,
    // The error shows in the form.
    failure: "inline",
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const bad = !/^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$/.test(shell.trim());
    setInvalid(bad);
    if (!bad && platforms.length) create.mutate();
  };
  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-4">
        <Field label={t(BA.ring)} className="w-40">
          <Select value={ring} onChange={(e) => setRing(e.target.value as AppRing)}>
            {APP_RINGS.map((r) => (
              <option key={r} value={r}>
                {t(AI.ringName[r])}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label={t(BA.shell)}
          error={invalid ? t(BA.shellInvalid) : undefined}
          className="w-40"
        >
          <Input
            value={shell}
            className="font-mono"
            placeholder="0.4.0"
            onChange={(e) => setShell(e.target.value)}
          />
        </Field>
        <Field label={t(BA.target)} className="w-56">
          <Select
            value={target}
            onChange={(e) => setTarget(e.target.value as "internal" | "store")}
          >
            <option value="internal">{t(BS.target.internal)}</option>
            <option value="store">{t(BS.target.store)}</option>
          </Select>
        </Field>
      </div>
      <Field
        label={t(BA.platforms)}
        group
        error={platforms.length ? undefined : t(BA.platformsNone)}
      >
        <div className="flex gap-4">
          {(["ios", "android"] as const).map((p) => (
            <label key={p} className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={platforms.includes(p)}
                onChange={(e) =>
                  setPlatforms((x) =>
                    e.currentTarget.checked ? [...new Set([...x, p])] : x.filter((y) => y !== p),
                  )
                }
              />
              {t(p === "ios" ? AS.ios : AS.android)}
            </label>
          ))}
        </div>
      </Field>
      {create.error ? <Alert tone="danger">{errorMessage(t, create.error)}</Alert> : null}
      <div className="flex justify-end">
        <Button type="submit" disabled={create.isPending}>
          {t(BA.rolloutConfirm)}
        </Button>
      </div>
    </form>
  );
}

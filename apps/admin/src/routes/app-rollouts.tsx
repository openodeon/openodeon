/**
 * App shell rollouts, for instance admins only: a shell version sent to a ring, as a build for
 * each of its apps, with a prominent manual Stop, and the install's apps with the ring each is
 * in, moved here. A rollout's builds go to testers like any build; each is sent for review from
 * its app's builds. The tokens of the machines that build are the operator's, issued with
 * `odeon build-agents` and never shown here.
 */
import { msg } from "@openodeon/i18n";
import { APP_RINGS, type AppRing } from "@openodeon/schema";
import type { BuildRollout, BuildRolloutResult, InstanceApp } from "@openodeon/sdk";
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  ConfirmDialog,
  Dialog,
  Field,
  Input,
  Select,
  Table,
  TBody,
  Td,
  Th,
  THead,
  Tr,
} from "@openodeon/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Octagon, Rocket } from "lucide-react";
import { useState, type Dispatch, type FormEvent, type SetStateAction } from "react";
import { api } from "../api/client.ts";
import { useWrite } from "../api/write.ts";
import { AI } from "../app/settings/identity.tsx";
import { PlatformMark } from "../app/settings/platform-icons.tsx";
import { AS, Panel } from "../app/settings/shared.tsx";
import { useInstanceAdmin } from "../auth/instance.ts";
import { useOrg } from "../auth/session.tsx";
import { errorMessage } from "../i18n/errors.ts";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import { Loading, LoadError, PageHeader, useDocumentTitle } from "../shell/page.tsx";
import { buildRolloutsQuery, instanceAppsQuery, instanceKeys } from "./queries.ts";

const BA = {
  title: msg("admin.nav.app_rollouts", "App rollouts"),
  forbidden: msg(
    "admin.build_agents.forbidden_rollouts",
    "Only the install's instance admins start and stop rollouts.",
  ),
  cancel: msg("admin.build_agents.cancel", "Cancel"),
  platforms: msg("admin.build_agents.platforms", "Platforms it builds"),
  platformsNone: msg("admin.build_agents.platforms_none", "Choose at least one."),
  rollouts: msg("admin.build_agents.rollouts", "Rollouts"),
  rolloutsHelp: msg(
    "admin.build_agents.rollouts_help",
    "A rollout starts a build of one shell version for every app of a ring. Stop ends it: builds no agent has taken are cancelled, builds in progress finish.",
  ),
  newRollout: msg("admin.build_agents.new_rollout", "Start a rollout"),
  noRollouts: msg("admin.build_agents.no_rollouts", "No rollout yet."),
  colRing: msg("admin.build_agents.col.ring", "Ring"),
  colShell: msg("admin.build_agents.col.shell", "Shell"),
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
  rolloutConfirm: msg("admin.build_agents.rollout_confirm", "Start the rollout"),
  rolloutBody: msg(
    "admin.build_agents.rollout_body",
    "Every app of the ring that a store already has on a chosen platform gets a build, started in its organization with you as the person who started it. An app that is still being set up is left alone. The builds go to testers: each is sent for review from its app's builds.",
  ),
  apps: msg("admin.build_agents.apps", "Apps"),
  appsHelp: msg(
    "admin.build_agents.apps_help",
    "New versions of the app shell reach apps ring by ring: internal first, then canary, then everyone else. Organizations do not see their ring.",
  ),
  noApps: msg("admin.build_agents.no_apps", "No app yet."),
  colApp: msg("admin.build_agents.col.app", "App"),
  colOrganization: msg("admin.build_agents.col.organization", "Organization"),
  ringOf: msg("admin.build_agents.ring_of", "Ring of {app}"),
  rolloutResult: msg(
    "admin.build_agents.rollout_result",
    "{started, plural, one {# build started} other {# builds started}}, {skipped, plural, one {# app skipped} other {# apps skipped}}.",
  ),
  shellInvalid: msg("admin.build_agents.shell_invalid", "Three numbers, like 0.4.0."),
};

export function AppRolloutsPage() {
  const t = useT();
  useDocumentTitle(t(BA.title));
  const admin = useInstanceAdmin();
  return (
    <>
      <PageHeader title={t(BA.title)} />
      {admin ? (
        <div className="flex max-w-5xl flex-col gap-5">
          <Rollouts />
          <Apps />
        </div>
      ) : (
        <Alert tone="info">{t(BA.forbidden)}</Alert>
      )}
    </>
  );
}

/** Every app of the install with its ring, which the select moves at once. */
function Apps() {
  const t = useT();
  const { org } = useOrg();
  const q = useQuery(instanceAppsQuery(org.id));
  const move = useWrite({
    run: ({ app, ring }: { app: InstanceApp; ring: AppRing }) =>
      api.instance.setAppRing({ ring }, { event: app.eventId }),
    done: (r) => t(AI.ringSaved, { ring: t(AI.ringName[r.ring]) }),
    invalidates: [instanceKeys.apps(org.id)],
  });
  return (
    <Panel title={t(BA.apps)} description={t(BA.appsHelp)} testId="instance-apps">
      {q.isLoading ? (
        <Loading shape="table" />
      ) : q.error ? (
        <LoadError error={q.error} retry={() => void q.refetch()} />
      ) : !q.data?.items.length ? (
        <p className="text-sm text-muted-foreground">{t(BA.noApps)}</p>
      ) : (
        <Table>
          <THead>
            <Tr>
              <Th>{t(BA.colApp)}</Th>
              <Th className="hidden md:table-cell">{t(BA.colOrganization)}</Th>
              <Th>{t(BA.colRing)}</Th>
            </Tr>
          </THead>
          <TBody>
            {q.data.items.map((app) => (
              <Tr key={app.eventId} data-testid="instance-app">
                <Td>
                  <span className="flex items-center gap-2 font-medium">
                    {app.eventName}
                    {app.platforms.map((p) => (
                      <PlatformMark key={p} platform={p} />
                    ))}
                  </span>
                </Td>
                <Td className="hidden md:table-cell">{app.orgName}</Td>
                <Td>
                  <Select
                    aria-label={t(BA.ringOf, { app: app.eventName })}
                    value={app.ring}
                    disabled={move.isPending}
                    className="w-auto"
                    onChange={(e) => move.mutate({ app, ring: e.target.value as AppRing })}
                  >
                    {APP_RINGS.map((r) => (
                      <option key={r} value={r}>
                        {t(AI.ringName[r])}
                      </option>
                    ))}
                  </Select>
                </Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      )}
    </Panel>
  );
}

function PlatformsField({
  value,
  onChange,
  invalid,
}: {
  value: ("ios" | "android")[];
  onChange: Dispatch<SetStateAction<("ios" | "android")[]>>;
  invalid: boolean;
}) {
  const t = useT();
  return (
    <Field label={t(BA.platforms)} group error={invalid ? t(BA.platformsNone) : undefined}>
      <div className="flex gap-4">
        {(["ios", "android"] as const).map((p) => (
          <label key={p} className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={value.includes(p)}
              onChange={(e) =>
                onChange((x) =>
                  e.currentTarget.checked ? [...new Set([...x, p])] : x.filter((y) => y !== p),
                )
              }
            />
            {t(p === "ios" ? AS.ios : AS.android)}
          </label>
        ))}
      </div>
    </Field>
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
  const [invalid, setInvalid] = useState(false);
  const create = useWrite({
    run: () => api.instance.createBuildRollout({ ring, shellVersion: shell.trim(), platforms }),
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
      </div>
      <PlatformsField value={platforms} onChange={setPlatforms} invalid={platforms.length === 0} />
      {create.error ? <Alert tone="danger">{errorMessage(t, create.error)}</Alert> : null}
      <div className="flex justify-end">
        <Button type="submit" disabled={create.isPending}>
          {t(BA.rolloutConfirm)}
        </Button>
      </div>
    </form>
  );
}

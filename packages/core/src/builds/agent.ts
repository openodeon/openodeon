/**
 * Build agents and their protocol. An agent runs on a machine started for one build (a CI
 * runner), possibly outside the server's network, and pulls work:
 *
 * 1. It authenticates every call with its agent token, which an instance admin issued (`odeon_ba_`
 *    and 43 characters; the server keeps its sha256). Any number of machines run on one token at
 *    once, each with the build it claimed.
 * 2. `claim` gives it the oldest build it can build: the frozen manifest and a job token
 *    (`odeon_bj_...`) valid while it holds the build.
 * 3. With the job token it fetches the files the manifest names, the build's credentials (only for
 *    a real build, only the kinds the manifest references, and for iOS the event's distribution
 *    certificate when it has one), stores the distribution certificate the build made when it had
 *    none, sends its log lines and its state, and reports what it built. Every call renews the
 *    lease (ten minutes).
 * 4. A build is queued again by itself only when what failed was the machine, never the build:
 *    its lease ran out (the machine died), or the agent failed with one of `RETRYABLE_ERRORS`
 *    (it crashed, or lost the server). Three attempts at most; then it fails, with
 *    `claim_expired` or the agent's code. A lane that failed, a credential that is missing or a
 *    toolchain that differs fails the build at once: the next attempt would fail the same way.
 * 5. After an upload, the store's review status is reported with the agent token alone (a store
 *    poller's hook).
 *
 * Agents act in a build's organization as `source: "job"` with the client name
 * `build-agent:<name>`, so every transition is in that organization's audit log.
 */
import { createHash, randomBytes } from "node:crypto";
import type { Db, Tx } from "@openodeon/db";
import {
  BUILD_PLATFORMS,
  buildManifestSchema,
  REVIEW_STATUSES,
  sha256Digest,
  uuid,
  type BuildManifest,
  type BuildPlatform,
  type StoreCredentialKind,
} from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { CallerContext } from "../access/context.ts";
import { ServiceError } from "../errors.ts";
import { pgArray } from "../resources/store.ts";
import type { SecretBox } from "../secrets.ts";
import { isoSql, trimInstant } from "../time.ts";
import { runWrite, type WriteScope } from "../write/path.ts";
import { adoptTeamDistCert, openStoreCredentials, storeAgentDistCert } from "./apps.ts";
import { auditBuild, readBuildRow, type BuildRow } from "./service.ts";

export const AGENT_TOKEN_PREFIX = "odeon_ba_";
export const JOB_TOKEN_PREFIX = "odeon_bj_";
export const LEASE_SECONDS = 600;
export const MAX_ATTEMPTS = 3;
/** Times a claim reads the queue again after losing every candidate to another machine. */
const CLAIM_ROUNDS_MAX = 50;
/**
 * The failures an agent reports that queue the build again: the agent itself broke (`agent_error`)
 * or the server did not answer it properly (`http_error`, `internal`). Every other code says the
 * build cannot be built as it is.
 */
export const RETRYABLE_ERRORS: readonly string[] = ["agent_error", "http_error", "internal"];
/** Lines one call may send, and the longest line kept. */
export const LOG_LINES_MAX = 500;
export const LOG_LINE_BYTES = 8000;
/** Lines kept per build; later ones are dropped. */
export const LOG_KEPT_MAX = 50_000;

const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const newToken = (prefix: string) => prefix + randomBytes(32).toString("base64url");

export const buildAgentSchema = z
  .object({
    id: uuid,
    name: z.string(),
    platforms: z.array(z.enum(BUILD_PLATFORMS)),
    createdAt: z.string(),
    lastSeenAt: z.string().nullable(),
    revokedAt: z.string().nullable(),
  })
  .meta({ id: "BuildAgent" });
export type BuildAgent = z.infer<typeof buildAgentSchema>;

export const buildAgentInputSchema = z
  .object({
    name: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}$/),
    platforms: z.array(z.enum(BUILD_PLATFORMS)).min(1).max(2),
  })
  .strict()
  .meta({ id: "BuildAgentInput" });

export const claimInputSchema = z
  .object({
    platforms: z
      .array(z.enum(BUILD_PLATFORMS))
      .min(1)
      .max(2)
      .optional()
      .describe("Platforms this run builds; the agent's own when absent."),
  })
  .strict();

export const claimSchema = z
  .object({
    buildId: uuid,
    platform: z.enum(BUILD_PLATFORMS),
    manifestSha256: z.string(),
    manifest: z.record(z.string(), z.unknown()),
    jobToken: z.string(),
    leaseSeconds: z.int(),
    attempt: z.int(),
    logFrom: z
      .int()
      .describe(
        "The `seq` this attempt's first log line takes: after the earlier attempts' lines.",
      ),
  })
  .meta({ id: "BuildClaim" });
export type BuildClaim = z.infer<typeof claimSchema>;

export const logInputSchema = z
  .object({
    from: z
      .int()
      .min(0)
      .describe("The `seq` of the first line: a retried call stores nothing twice."),
    lines: z.array(z.string()).min(1).max(LOG_LINES_MAX),
  })
  .strict();

export const statusInputSchema = z
  .object({
    state: z.enum(["building", "built", "uploaded", "failed"]),
    error: z
      .string()
      .regex(/^[a-z][a-z0-9_]{0,63}$/)
      .optional()
      .describe("Why it failed, as a code."),
  })
  .strict();

export const artifactsInputSchema = z
  .object({
    artifacts: z
      .array(
        z.object({
          name: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/),
          kind: z.enum(["ipa", "app", "aab", "apk", "dsym", "mapping"]),
          sha256: sha256Digest,
          size: z.int().min(0),
        }),
      )
      .min(1)
      .max(20),
  })
  .strict();

export const reviewInputSchema = z.object({ status: z.enum(REVIEW_STATUSES) }).strict();

export interface AgentCaller {
  id: string;
  name: string;
  platforms: BuildPlatform[];
}

interface AgentRow {
  id: string;
  name: string;
  platforms: BuildPlatform[];
  created_at: string;
  last_seen_at: string | null;
  revoked_at: string | null;
}

const agentOf = (r: AgentRow): BuildAgent => ({
  id: r.id,
  name: r.name,
  platforms: r.platforms,
  createdAt: trimInstant(r.created_at),
  lastSeenAt: r.last_seen_at ? trimInstant(r.last_seen_at) : null,
  revokedAt: r.revoked_at ? trimInstant(r.revoked_at) : null,
});

const AGENT_COLUMNS = sql`id, name, platforms, ${isoSql("created_at")} AS created_at,
  ${isoSql("last_seen_at")} AS last_seen_at, ${isoSql("revoked_at")} AS revoked_at`;

/** How an agent acts in a build's organization. */
function agentContext(agent: AgentCaller, orgId: string): CallerContext {
  return {
    orgId,
    userId: null,
    role: "owner",
    source: "job",
    clientName: `build-agent:${agent.name}`,
  };
}

/** The secret strings of opened credentials, longest first, for redacting log lines. */
function secretsOf(creds: { values: Record<string, string> }[]): string[] {
  const out = new Set<string>();
  for (const c of creds) {
    for (const [k, v] of Object.entries(c.values)) {
      if (
        [
          "issuerId",
          "keyId",
          "keyAlias",
          "keystoreSha256",
          "projectId",
          "clientEmail",
          "source",
          "name",
          "serial",
          "expiresAt",
          "fileSha256",
          "certificate",
        ].includes(k)
      ) {
        continue;
      }
      if (v.length >= 8) out.add(v);
      for (const line of v.split(/\r?\n/)) {
        if (line.length >= 16 && !line.startsWith("-----")) out.add(line);
      }
      if (k === "serviceAccount") {
        try {
          const key = (JSON.parse(v) as { private_key?: string }).private_key;
          if (key) for (const l of key.split(/\r?\n/)) if (l.length >= 16) out.add(l);
        } catch {
          // stored as checked JSON
        }
      }
    }
  }
  return [...out].sort((a, b) => b.length - a.length);
}

export interface BuildAgentService {
  createAgent(createdBy: string, input: unknown): Promise<{ agent: BuildAgent; token: string }>;
  listAgents(): Promise<BuildAgent[]>;
  revokeAgent(id: string): Promise<BuildAgent>;
  authenticate(header: string | undefined): Promise<AgentCaller>;
  claim(agent: AgentCaller, input: unknown): Promise<BuildClaim | null>;
  /**
   * A file the manifest of the held build names: its bytes, or a stream of a tile file the file
   * driver keeps (`build_files.storage_key`), opened after the call's transaction.
   */
  file(
    agent: AgentCaller,
    buildId: string,
    jobToken: string | undefined,
    sha256: string,
  ): Promise<{ body: Uint8Array | ReadableStream<Uint8Array>; size: number; contentType: string }>;
  credentials(
    agent: AgentCaller,
    buildId: string,
    jobToken: string | undefined,
  ): Promise<{ kind: StoreCredentialKind; values: Record<string, string> }[]>;
  /**
   * Stores the distribution certificate the held build made as the event's: a real iOS build
   * only (`409 build_takes_no_certificate`).
   */
  storeDistCert(
    agent: AgentCaller,
    buildId: string,
    jobToken: string | undefined,
    input: unknown,
  ): Promise<void>;
  logs(
    agent: AgentCaller,
    buildId: string,
    jobToken: string | undefined,
    input: unknown,
  ): Promise<{ next: number; kept: boolean }>;
  heartbeat(agent: AgentCaller, buildId: string, jobToken: string | undefined): Promise<void>;
  status(
    agent: AgentCaller,
    buildId: string,
    jobToken: string | undefined,
    input: unknown,
  ): Promise<{ state: string }>;
  artifacts(
    agent: AgentCaller,
    buildId: string,
    jobToken: string | undefined,
    input: unknown,
  ): Promise<void>;
  review(agent: AgentCaller, buildId: string, input: unknown): Promise<void>;
}

interface BuildAgentServiceDeps {
  db: Db;
  box: SecretBox;
  /** Told once a build is queued again after a failure of its machine, after the transaction. */
  onRequested?: (platform: BuildPlatform) => void;
  /** A file of the file driver as a stream, or null when it is not there (a frozen tile file). */
  openFile?: (key: string) => Promise<{ body: ReadableStream<Uint8Array>; size: number } | null>;
}

export function createBuildAgentService(deps: BuildAgentServiceDeps): BuildAgentService {
  const { db, box } = deps;

  async function orgOf(buildId: string): Promise<string> {
    if (!uuid.safeParse(buildId).success) throw new ServiceError("not_found", 404);
    const [row] = (await db.execute(sql`SELECT org_id FROM odeon_build_org(${buildId})`)).rows as {
      org_id: string;
    }[];
    if (!row) throw new ServiceError("not_found", 404);
    return row.org_id;
  }

  /** The build, held by this agent with this job token, locked; the lease renewed. */
  async function held(tx: Tx, agent: AgentCaller, buildId: string, jobToken: string | undefined) {
    const row = await readBuildRow(tx, buildId, true);
    if (!row) throw new ServiceError("not_found", 404);
    const [h] = (await tx.execute(sql`SELECT job_token_hash FROM builds WHERE id = ${buildId}`))
      .rows as { job_token_hash: string | null }[];
    if (row.state === "cancelled") throw new ServiceError("build_cancelled", 409);
    if (
      !jobToken ||
      row.agent_id !== agent.id ||
      !h?.job_token_hash ||
      h.job_token_hash !== hash(jobToken) ||
      (row.state !== "claimed" && row.state !== "building")
    ) {
      throw new ServiceError("job_not_held", 409);
    }
    await tx.execute(sql`
      UPDATE builds SET lease_until = now() + make_interval(secs => ${LEASE_SECONDS})
      WHERE id = ${buildId}`);
    return row;
  }

  /** Runs `fn` on a build the agent holds, in its organization, as one audited write. */
  async function onJob<T>(
    agent: AgentCaller,
    buildId: string,
    jobToken: string | undefined,
    fn: (w: WriteScope, row: BuildRow, orgId: string) => Promise<T>,
  ): Promise<T> {
    const orgId = await orgOf(buildId);
    return runWrite(db, agentContext(agent, orgId), [], async (w) => {
      const row = await held(w.tx, agent, buildId, jobToken);
      return fn(w, row, orgId);
    });
  }

  async function manifestOf(tx: Tx, buildId: string): Promise<BuildManifest> {
    const [row] = (await tx.execute(sql`SELECT manifest FROM builds WHERE id = ${buildId}`))
      .rows as { manifest: BuildManifest }[];
    return row!.manifest;
  }

  return {
    async createAgent(createdBy, input) {
      const a = buildAgentInputSchema.parse(input);
      const token = newToken(AGENT_TOKEN_PREFIX);
      const [row] = (
        await db.execute(sql`
          INSERT INTO build_agents (name, token_hash, platforms, created_by)
          VALUES (${a.name}, ${hash(token)}, ${pgArray(a.platforms)}::text[], ${createdBy})
          RETURNING ${AGENT_COLUMNS}`)
      ).rows as unknown as AgentRow[];
      return { agent: agentOf(row!), token };
    },

    async listAgents() {
      const rows = (
        await db.execute(sql`SELECT ${AGENT_COLUMNS} FROM build_agents ORDER BY created_at, id`)
      ).rows as unknown as AgentRow[];
      return rows.map(agentOf);
    },

    async revokeAgent(id) {
      if (!uuid.safeParse(id).success) throw new ServiceError("not_found", 404);
      const [row] = (
        await db.execute(sql`
          UPDATE build_agents SET revoked_at = coalesce(revoked_at, now()) WHERE id = ${id}
          RETURNING ${AGENT_COLUMNS}`)
      ).rows as unknown as AgentRow[];
      if (!row) throw new ServiceError("not_found", 404);
      return agentOf(row);
    },

    async authenticate(header) {
      const token = /^Bearer\s+(\S+)$/i.exec(header ?? "")?.[1];
      if (!token?.startsWith(AGENT_TOKEN_PREFIX)) {
        throw new ServiceError("agent_unauthorized", 401);
      }
      const [row] = (
        await db.execute(sql`
          UPDATE build_agents SET last_seen_at = now()
          WHERE token_hash = ${hash(token)} AND revoked_at IS NULL
          RETURNING id, name, platforms`)
      ).rows as { id: string; name: string; platforms: BuildPlatform[] }[];
      if (!row) throw new ServiceError("agent_unauthorized", 401);
      return row;
    },

    async claim(agent, input) {
      const c = claimInputSchema.parse(input ?? {});
      const platforms = (c.platforms ?? agent.platforms).filter((p) => agent.platforms.includes(p));
      if (!platforms.length) throw new ServiceError("platform_not_allowed", 403);
      // Until the queue is empty: machines claim in bursts and stop when told there is nothing,
      // so a machine that lost its candidates to others asks again rather than give up.
      for (let round = 0; round < CLAIM_ROUNDS_MAX; round++) {
        const candidates = (
          await db.execute(
            sql`SELECT org_id, build_id FROM odeon_build_queue(${pgArray(platforms)}::text[], 5)`,
          )
        ).rows as { org_id: string; build_id: string }[];
        if (!candidates.length) return null;
        for (const cand of candidates) {
          const token = newToken(JOB_TOKEN_PREFIX);
          const got = await runWrite(db, agentContext(agent, cand.org_id), [], async (w) => {
            const row = await readBuildRow(w.tx, cand.build_id, true);
            if (!row) return null;
            const [lease] = (
              await w.tx.execute(sql`
                SELECT lease_until < now() AS expired FROM builds WHERE id = ${cand.build_id}`)
            ).rows as { expired: boolean | null }[];
            const claimable =
              row.state === "requested" ||
              ((row.state === "claimed" || row.state === "building") && lease?.expired === true);
            if (!claimable) return null;
            if (row.state !== "requested" && row.attempts >= MAX_ATTEMPTS) {
              await w.tx.execute(sql`
                UPDATE builds SET state = 'failed', error = 'claim_expired', job_token_hash = NULL,
                  lease_until = NULL, finished_at = now(), updated_at = now()
                WHERE id = ${cand.build_id}`);
              auditBuild(w, "failed", row, { error: "claim_expired" });
              return null;
            }
            await w.tx.execute(sql`
              UPDATE builds SET state = 'claimed', agent_id = ${agent.id},
                job_token_hash = ${hash(token)},
                lease_until = now() + make_interval(secs => ${LEASE_SECONDS}),
                attempts = attempts + 1, claimed_at = now(), error = NULL, updated_at = now()
              WHERE id = ${cand.build_id}`);
            auditBuild(w, "claim", row, {
              agent: agent.name,
              attempt: row.attempts + 1,
              ...(row.state !== "requested" ? { from: row.state, leaseExpired: true } : {}),
            });
            const manifest = await manifestOf(w.tx, cand.build_id);
            const [logs] = (
              await w.tx.execute(sql`
                SELECT coalesce(max(seq) + 1, 0)::int AS next FROM build_logs
                WHERE build_id = ${cand.build_id}`)
            ).rows as { next: number }[];
            return {
              buildId: row.id,
              platform: row.platform,
              manifestSha256: row.manifest_sha256!,
              manifest: manifest as unknown as Record<string, unknown>,
              jobToken: token,
              leaseSeconds: LEASE_SECONDS,
              attempt: row.attempts + 1,
              logFrom: logs?.next ?? 0,
            };
          });
          if (got) return got;
        }
      }
      return null;
    },

    async file(agent, buildId, jobToken, sha256) {
      if (!sha256Digest.safeParse(sha256).success) throw new ServiceError("not_found", 404);
      const row = await onJob(agent, buildId, jobToken, async (w) => {
        const m = buildManifestSchema.parse(await manifestOf(w.tx, buildId));
        const named = [...m.assets, ...m.content.files].some((f) => f.sha256 === sha256);
        if (!named) throw new ServiceError("not_found", 404);
        const [found] = (
          await w.tx.execute(
            sql`SELECT body, storage_key, size, content_type FROM build_files
              WHERE sha256 = ${sha256}`,
          )
        ).rows as {
          body: Buffer | null;
          storage_key: string | null;
          size: string | number;
          content_type: string;
        }[];
        if (!found) throw new ServiceError("not_found", 404);
        return found;
      });
      if (row.body) {
        return { body: row.body, size: row.body.length, contentType: row.content_type };
      }
      const opened = row.storage_key ? await deps.openFile?.(row.storage_key) : null;
      if (!opened) throw new ServiceError("not_found", 404);
      return { body: opened.body, size: opened.size, contentType: row.content_type };
    },

    async credentials(agent, buildId, jobToken) {
      return onJob(agent, buildId, jobToken, async (w, row, orgId) => {
        const m = buildManifestSchema.parse(await manifestOf(w.tx, buildId));
        if (m.dryRun) throw new ServiceError("dry_run_has_no_credentials", 409);
        const kinds = m.credentials.map((c) => c.kind);
        // A certificate is the Apple team's: an event without one takes the one another event
        // of the organization on the same team has, before a build makes yet another.
        if (m.platform === "ios") {
          const from = await adoptTeamDistCert(w.tx, box, orgId, row.event_id);
          if (from) {
            w.audit({
              action: "store_credentials.update",
              entityType: "event",
              entityId: row.event_id,
              summary: { kind: "apple_dist_cert", fromEvent: from, build: buildId },
            });
          }
        }
        const opened = await openStoreCredentials(
          w.tx,
          box,
          orgId,
          row.event_id,
          kinds,
          m.platform === "ios" ? ["apple_dist_cert"] : [],
        );
        // Which credentials went to which agent; never a value.
        auditBuild(w, "credentials", row, {
          kinds: opened.map((c) => c.kind),
          agent: agent.name,
        });
        return opened;
      });
    },

    async storeDistCert(agent, buildId, jobToken, input) {
      await onJob(agent, buildId, jobToken, async (w, row, orgId) => {
        const m = buildManifestSchema.parse(await manifestOf(w.tx, buildId));
        if (m.dryRun || m.platform !== "ios") {
          throw new ServiceError("build_takes_no_certificate", 409);
        }
        const pub = await storeAgentDistCert(w.tx, box, orgId, row.event_id, input);
        w.audit({
          action: "store_credentials.update",
          entityType: "event",
          entityId: row.event_id,
          summary: { kind: "apple_dist_cert", ...pub, build: buildId, agent: agent.name },
        });
      });
    },

    async logs(agent, buildId, jobToken, input) {
      const l = logInputSchema.parse(input);
      return onJob(agent, buildId, jobToken, async (w, row, orgId) => {
        if (l.from >= LOG_KEPT_MAX) return { next: l.from + l.lines.length, kept: false };
        const m = buildManifestSchema.parse(await manifestOf(w.tx, buildId));
        // The agent redacts what it knows; the server also masks the job's own secrets, in case.
        const secrets = m.dryRun
          ? []
          : secretsOf(
              await openStoreCredentials(
                w.tx,
                box,
                orgId,
                row.event_id,
                m.credentials.map((c) => c.kind),
                m.platform === "ios" ? ["apple_dist_cert"] : [],
              ).catch(() => []),
            );
        const lines = l.lines.slice(0, LOG_KEPT_MAX - l.from).map((raw) => {
          let line = raw.length > LOG_LINE_BYTES ? raw.slice(0, LOG_LINE_BYTES) : raw;
          for (const s of secrets) line = line.split(s).join("***");
          return line.replaceAll("\u0000", "");
        });
        await w.tx.execute(sql`
          INSERT INTO build_logs (org_id, build_id, seq, line)
          SELECT ${orgId}, ${buildId}, ${l.from} + o.n - 1, o.line
          FROM unnest(${pgArray(lines)}::text[]) WITH ORDINALITY AS o(line, n)
          ON CONFLICT (build_id, seq) DO NOTHING`);
        return { next: l.from + l.lines.length, kept: true };
      });
    },

    async heartbeat(agent, buildId, jobToken) {
      await onJob(agent, buildId, jobToken, async () => undefined);
    },

    async status(agent, buildId, jobToken, input) {
      const s = statusInputSchema.parse(input);
      const out = await onJob(agent, buildId, jobToken, async (w, row) => {
        if (s.state === "building") {
          if (row.state === "building") return { state: row.state };
          await w.tx.execute(sql`
            UPDATE builds SET state = 'building', updated_at = now() WHERE id = ${buildId}`);
          auditBuild(w, "building", row, { agent: agent.name });
          return { state: "building" };
        }
        if (s.state === "uploaded" && row.dry_run) {
          throw new ServiceError("dry_run_not_uploaded", 409);
        }
        if (s.state !== "failed" && row.state !== "building") {
          throw new ServiceError("build_not_building", 409);
        }
        const error = s.state === "failed" ? (s.error ?? "agent_failed") : null;
        // The machine failed, not the build: back in the queue for another one.
        if (error && RETRYABLE_ERRORS.includes(error) && row.attempts < MAX_ATTEMPTS) {
          await w.tx.execute(sql`
            UPDATE builds SET state = 'requested', error = NULL, job_token_hash = NULL,
              lease_until = NULL, requested_at = now(), updated_at = now()
            WHERE id = ${buildId}`);
          auditBuild(w, "retry", row, { agent: agent.name, error, attempt: row.attempts });
          return { state: "requested", platform: row.platform };
        }
        await w.tx.execute(sql`
          UPDATE builds SET state = ${s.state}, error = ${error}, job_token_hash = NULL,
            lease_until = NULL, finished_at = now(), updated_at = now(),
            review_status = ${s.state === "uploaded" ? "processing" : null},
            review_updated_at = ${s.state === "uploaded" ? sql`now()` : null}
          WHERE id = ${buildId}`);
        auditBuild(w, s.state, row, { agent: agent.name, ...(error ? { error } : {}) });
        return { state: s.state };
      });
      if ("platform" in out && out.platform) deps.onRequested?.(out.platform);
      return { state: out.state };
    },

    async artifacts(agent, buildId, jobToken, input) {
      const a = artifactsInputSchema.parse(input);
      await onJob(agent, buildId, jobToken, async (w, row, orgId) => {
        for (const art of a.artifacts) {
          await w.tx.execute(sql`
            INSERT INTO build_artifacts (org_id, build_id, name, kind, sha256, size)
            VALUES (${orgId}, ${buildId}, ${art.name}, ${art.kind}, ${art.sha256}, ${art.size})
            ON CONFLICT (build_id, name) DO UPDATE SET kind = excluded.kind,
              sha256 = excluded.sha256, size = excluded.size`);
        }
        auditBuild(w, "artifacts", row, {
          artifacts: a.artifacts.map((x) => `${x.kind}:${x.name}`),
        });
      });
    },

    async review(agent, buildId, input) {
      const r = reviewInputSchema.parse(input);
      const orgId = await orgOf(buildId);
      await runWrite(db, agentContext(agent, orgId), [], async (w) => {
        const row = await readBuildRow(w.tx, buildId, true);
        if (!row) throw new ServiceError("not_found", 404);
        if (row.state !== "uploaded") throw new ServiceError("build_not_uploaded", 409);
        if (row.review_status === r.status) return;
        await w.tx.execute(sql`
          UPDATE builds SET review_status = ${r.status}, review_updated_at = now(),
            updated_at = now()
          WHERE id = ${buildId}`);
        auditBuild(w, "review", row, { from: row.review_status, to: r.status });
      });
    },
  };
}

/** The stored form of an agent token, as `odeon build-agents add` writes it. */
export const agentTokenHash = hash;

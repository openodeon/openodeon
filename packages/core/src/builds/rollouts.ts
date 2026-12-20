/**
 * Rollouts: a new app shell goes to the apps of one ring
 * at a time, internal, then canary, then general, with a manual stop. This is the generic hook an
 * operator, or fleet automation outside this repository, drives:
 *
 * - an instance admin starts a rollout of a shell version to a ring: every app of that ring that
 *   a store already has for the platform gets a build (an app still being set up is skipped,
 *   `not_in_store`: its first build is its organizer's to make), started at once in the app's organization, recorded in
 *   its audit log with the instance admin as the actor. It goes where any build goes: to testers
 *   (TestFlight, Play's internal testing track), and to store review by a promotion after;
 * - stopping a rollout cancels its builds no agent has claimed, and the queue never hands out a
 *   build of a stopped rollout. Builds already claimed finish.
 *
 * Choosing batches inside a ring, waiting between rings and watching crash rates are the fleet's
 * business and stay out of the product.
 */
import type { Db } from "@openodeon/db";
import { APP_RINGS, appVersion, BUILD_PLATFORMS, uuid } from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { CallerContext } from "../access/context.ts";
import { ServiceError } from "../errors.ts";
import { pgArray } from "../resources/store.ts";
import { isoSql, trimInstant } from "../time.ts";
import { runWrite } from "../write/path.ts";
import type { BuildService } from "./service.ts";
import { auditBuild, readBuildRow } from "./service.ts";

export const rolloutInputSchema = z
  .object({
    ring: z.enum(APP_RINGS),
    shellVersion: appVersion,
    platforms: z.array(z.enum(BUILD_PLATFORMS)).min(1).max(2),
  })
  .strict()
  .meta({ id: "BuildRolloutInput" });

export const rolloutSchema = z
  .object({
    id: uuid,
    ring: z.enum(APP_RINGS),
    shellVersion: z.string(),
    platforms: z.array(z.enum(BUILD_PLATFORMS)),
    builds: z.int().describe("Builds the rollout started."),
    createdAt: z.string(),
    stoppedAt: z.string().nullable(),
  })
  .meta({ id: "BuildRollout" });
export type Rollout = z.infer<typeof rolloutSchema>;

export const rolloutResultSchema = z
  .object({
    rollout: rolloutSchema,
    started: z.array(z.object({ orgId: z.string(), eventId: uuid, buildId: uuid })),
    skipped: z
      .array(
        z.object({
          orgId: z.string(),
          eventId: uuid,
          platform: z.enum(BUILD_PLATFORMS),
          error: z.string(),
          missing: z.array(z.string()).optional(),
        }),
      )
      .describe("Apps of the ring that got no build, with why."),
  })
  .meta({ id: "BuildRolloutResult" });
export type RolloutResult = z.infer<typeof rolloutResultSchema>;

interface RolloutRow {
  id: string;
  ring: Rollout["ring"];
  shell_version: string;
  platforms: Rollout["platforms"];
  builds: number;
  created_at: string;
  stopped_at: string | null;
}

const COLUMNS = sql`id, ring, shell_version, platforms, builds,
  ${isoSql("created_at")} AS created_at, ${isoSql("stopped_at")} AS stopped_at`;

const rolloutOf = (r: RolloutRow): Rollout => ({
  id: r.id,
  ring: r.ring,
  shellVersion: r.shell_version,
  platforms: r.platforms,
  builds: r.builds,
  createdAt: trimInstant(r.created_at),
  stoppedAt: r.stopped_at ? trimInstant(r.stopped_at) : null,
});

/** An instance admin acting in an organization for the operator, member of it or not. */
export function operatorCaller(orgId: string, userId: string, requestId?: string): CallerContext {
  return { orgId, userId, role: "owner", source: "admin", clientName: "operator", requestId };
}

export interface RolloutService {
  list(): Promise<Rollout[]>;
  create(userId: string, input: unknown, requestId?: string): Promise<RolloutResult>;
  stop(userId: string, id: string, requestId?: string): Promise<Rollout>;
}

export function createRolloutService(deps: { db: Db; builds: BuildService }): RolloutService {
  const { db, builds } = deps;
  return {
    async list() {
      const rows = (
        await db.execute(sql`SELECT ${COLUMNS} FROM build_rollouts ORDER BY created_at DESC, id`)
      ).rows as unknown as RolloutRow[];
      return rows.map(rolloutOf);
    },

    async create(userId, input, requestId) {
      const r = rolloutInputSchema.parse(input);
      const [row] = (
        await db.execute(sql`
          INSERT INTO build_rollouts (ring, shell_version, platforms, target, created_by)
          VALUES (${r.ring}, ${r.shellVersion}, ${pgArray(r.platforms)}::text[], 'internal', ${userId})
          RETURNING id`)
      ).rows as { id: string }[];
      const rolloutId = row!.id;
      const apps = (await db.execute(sql`SELECT org_id, event_id FROM odeon_ring_apps(${r.ring})`))
        .rows as { org_id: string; event_id: string }[];
      const started: RolloutResult["started"] = [];
      const skipped: RolloutResult["skipped"] = [];
      for (const app of apps) {
        const ctx = operatorCaller(app.org_id, userId, requestId);
        for (const platform of r.platforms) {
          let draftId: string | null = null;
          try {
            // A new shell goes to apps that are out: an app no store has yet is left alone.
            if (!(await builds.inStore(ctx, app.event_id, platform))) {
              throw new ServiceError("not_in_store", 409);
            }
            const draft = await builds.createDraft(ctx, {
              event: app.event_id,
              platform,
              shellVersion: r.shellVersion,
            });
            draftId = draft.id;
            await runWrite(db, ctx, [], async (w) => {
              await w.tx.execute(
                sql`UPDATE builds SET rollout_id = ${rolloutId} WHERE id = ${draft.id}`,
              );
            });
            await builds.start(ctx, draft.id);
            started.push({ orgId: app.org_id, eventId: app.event_id, buildId: draft.id });
          } catch (err) {
            if (!(err instanceof ServiceError)) throw err;
            if (draftId) await builds.deleteDraft(ctx, draftId).catch(() => {});
            const missing = err.details.missing;
            skipped.push({
              orgId: app.org_id,
              eventId: app.event_id,
              platform,
              error: err.code,
              ...(Array.isArray(missing) ? { missing: missing.map(String) } : {}),
            });
          }
        }
      }
      const [done] = (
        await db.execute(sql`
          UPDATE build_rollouts SET builds = ${started.length} WHERE id = ${rolloutId}
          RETURNING ${COLUMNS}`)
      ).rows as unknown as RolloutRow[];
      return { rollout: rolloutOf(done!), started, skipped };
    },

    async stop(userId, id, requestId) {
      if (!uuid.safeParse(id).success) throw new ServiceError("not_found", 404);
      const [row] = (
        await db.execute(sql`
          UPDATE build_rollouts SET stopped_at = coalesce(stopped_at, now()) WHERE id = ${id}
          RETURNING ${COLUMNS}`)
      ).rows as unknown as RolloutRow[];
      if (!row) throw new ServiceError("not_found", 404);
      const pending = (
        await db.execute(sql`SELECT org_id, build_id FROM odeon_rollout_builds(${id})`)
      ).rows as { org_id: string; build_id: string }[];
      for (const p of pending) {
        await runWrite(db, operatorCaller(p.org_id, userId, requestId), [], async (w) => {
          const b = await readBuildRow(w.tx, p.build_id, true);
          if (!b || b.state !== "requested") return;
          await w.tx.execute(sql`
            UPDATE builds SET state = 'cancelled', error = 'rollout_stopped',
              finished_at = now(), updated_at = now()
            WHERE id = ${p.build_id}`);
          auditBuild(w, "cancel", b, { from: "requested", rollout: id });
        });
      }
      return rolloutOf(row);
    },
  };
}

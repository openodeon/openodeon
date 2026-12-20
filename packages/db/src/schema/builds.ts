/** Native app builds, their agents, rollouts and app link taps. */
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  customType,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { organizations, users } from "./auth.ts";
import { translatableJson, tz } from "./columns.ts";

// Native app builds. app_identities, app_store_credentials, builds, build_logs,
// build_artifacts and build_files are tenant tables; build_agents and build_rollouts are
// instance-level.

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

/** Identity and store configuration of an event's apps. */
export const appIdentities = pgTable(
  "app_identities",
  {
    orgId: text("org_id").notNull(),
    eventId: uuid("event_id").notNull(),
    iosBundleId: text("ios_bundle_id"),
    androidApplicationId: text("android_application_id"),
    displayName: translatableJson("display_name"),
    urlScheme: text("url_scheme"),
    version: text().notNull().default("1.0.0"),
    appleTeamId: text("apple_team_id"),
    ascAppId: text("asc_app_id"),
    // Not read: an Android build for testers always goes to Play's internal testing track.
    playTrack: text("play_track").notNull().default("internal"),
    ring: text().$type<"internal" | "canary" | "general">().notNull().default("general"),
    iosStoreListed: boolean("ios_store_listed").notNull().default(false),
    androidStoreListed: boolean("android_store_listed").notNull().default(false),
    androidCertFingerprints: text("android_cert_fingerprints")
      .array()
      .notNull()
      .default(sql`'{}'`),
    updatedBy: text("updated_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: tz("created_at").notNull().defaultNow(),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.eventId] })],
);

/** A store credential of an event's apps: the secret part sealed, the rest shown back. */
export const appStoreCredentials = pgTable(
  "app_store_credentials",
  {
    orgId: text("org_id").notNull(),
    eventId: uuid("event_id").notNull(),
    kind: text().notNull(),
    sealed: text().notNull(),
    keyId: text("key_id").notNull(),
    public: jsonb().$type<Record<string, string>>().notNull().default({}),
    updatedBy: text("updated_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: tz("created_at").notNull().defaultNow(),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.eventId, t.kind] })],
);

/** An agent that builds apps for the install. `tokenHash` is the sha256 of its token. */
export const buildAgents = pgTable("build_agents", {
  id: uuid().primaryKey().defaultRandom(),
  name: text().notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  platforms: text().array().notNull(),
  createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: tz("created_at").notNull().defaultNow(),
  lastSeenAt: tz("last_seen_at"),
  revokedAt: tz("revoked_at"),
});

/** A shell version rolled out to the apps of one ring. */
export const buildRollouts = pgTable("build_rollouts", {
  id: uuid().primaryKey().defaultRandom(),
  ring: text().notNull(),
  shellVersion: text("shell_version").notNull(),
  platforms: text().array().notNull(),
  // Always `internal`: a rollout's builds go to testers, like any build.
  target: text().notNull(),
  builds: integer().notNull().default(0),
  createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: tz("created_at").notNull().defaultNow(),
  stoppedAt: tz("stopped_at"),
});

/** A build of an event's app, from draft to uploaded. */
export const builds = pgTable(
  "builds",
  {
    id: uuid().primaryKey().defaultRandom(),
    orgId: text("org_id").notNull(),
    eventId: uuid("event_id").notNull(),
    platform: text().$type<"ios" | "android">().notNull(),
    state: text().notNull().default("draft"),
    shellVersion: text("shell_version").notNull(),
    version: text(),
    buildNumber: integer("build_number"),
    releaseNotes: translatableJson("release_notes"),
    target: text().notNull().default("internal"),
    dryRun: boolean("dry_run").notNull().default(false),
    caps: text().array(),
    rolloutId: uuid("rollout_id").references(() => buildRollouts.id),
    /** The build a promotion sends for review; null on a build that compiles. */
    promotes: uuid(),
    manifest: jsonb().$type<Record<string, unknown>>(),
    manifestSha256: text("manifest_sha256"),
    agentId: uuid("agent_id").references(() => buildAgents.id),
    jobTokenHash: text("job_token_hash"),
    leaseUntil: tz("lease_until"),
    attempts: integer().notNull().default(0),
    error: text(),
    reviewStatus: text("review_status"),
    reviewUpdatedAt: tz("review_updated_at"),
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    requestedBy: text("requested_by").references(() => users.id, { onDelete: "set null" }),
    requestedAt: tz("requested_at"),
    claimedAt: tz("claimed_at"),
    finishedAt: tz("finished_at"),
    createdAt: tz("created_at").notNull().defaultNow(),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [unique().on(t.orgId, t.id)],
);

/** One line of a build's log. */
export const buildLogs = pgTable(
  "build_logs",
  {
    orgId: text("org_id").notNull(),
    buildId: uuid("build_id").notNull(),
    seq: integer().notNull(),
    line: text().notNull(),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.buildId, t.seq] })],
);

/** A file a build produced, as its agent reported it. */
export const buildArtifacts = pgTable(
  "build_artifacts",
  {
    orgId: text("org_id").notNull(),
    buildId: uuid("build_id").notNull(),
    name: text().notNull(),
    kind: text().notNull(),
    sha256: text().notNull(),
    size: bigint({ mode: "number" }).notNull(),
    storageKey: text("storage_key"),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.buildId, t.name] })],
);

/** A file a manifest names, by its sha256. */
export const buildFiles = pgTable(
  "build_files",
  {
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id),
    sha256: text().notNull(),
    contentType: text("content_type").notNull(),
    size: bigint({ mode: "number" }).notNull(),
    /** The bytes, or null when `storageKey` names them in the file driver. */
    body: bytea(),
    storageKey: text("storage_key"),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.sha256] })],
);

/**
 * A tap on an app link's App Store button: the link's target and a keyed hash of the
 * client's address, for the app's first launch to claim within the hour.
 */
export const appLinkTaps = pgTable("app_link_taps", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  target: text().notNull(),
  addressHash: text("address_hash").notNull(),
  createdAt: tz("created_at").notNull().defaultNow(),
});

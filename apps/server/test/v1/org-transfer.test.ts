/**
 * Exporting, importing and deleting an organization, and support access.
 *
 * The source install holds two organizations: `acme`, with a row in every tenant table, and
 * `other`. `acme` is exported through the operator API, its archive checked for `other`'s data,
 * imported into a second install whose database owner is neither superuser nor BYPASSRLS, and
 * compared table by table and file by file; a feed and a website snapshot are then read there.
 * Finally `acme` is deleted on the source, and nothing of it is left while `other` is untouched.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  checkCoverage,
  EXCLUDED_TABLES,
  importOrganization,
  readCatalog,
  seedFixtures,
  transferPlan,
  type ImportResult,
  type Organization,
  type TransferFiles,
} from "@openodeon/core";
import { createDb } from "@openodeon/db";
import type { JobHelpers } from "graphile-worker";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  hashTarEntry,
  readTarEntry,
  readTarIndex,
} from "../../../../packages/core/src/organizations/tar.ts";
import type { Config } from "../../src/config.ts";
import { createStorage, type Storage } from "../../src/storage/index.ts";
import { freshDatabase, localFiles, testServer } from "../helpers.ts";
import { feedSettled, json } from "./helpers.ts";

type Server = Awaited<ReturnType<typeof testServer>>;

let src: Server;
let dst: Server;
let srcFiles: Config["files"];
let dstFiles: Config["files"];
let srcStorage: Storage;
let dstStorage: Storage;
let srcOwner: pg.Pool;
let dstOwner: pg.Pool;
let token: string;
let adminCookie: string;
let acme: string;
let other: string;
let eventId: string;
let editionId: string;
let otherEventId: string;
let exportId: string;
let archive: string;
let imported: ImportResult;
let feedCursor: string;
let purgedSessionId: string;

const SEALED = "sealed-secret-never-exported";

function files(s: Storage): TransferFiles {
  return {
    list: (p) => s.list(p),
    get: (k) => s.get(k),
    putFile: (k, p, t, h) => s.putFile(k, p, t, h),
    delete: (k) => s.delete(k),
  };
}

const helpers = (attempts = 1) =>
  ({
    job: { id: "1", attempts, max_attempts: 3, key: null },
    abortSignal: new AbortController().signal,
    addJob: async () => {},
  }) as unknown as JobHelpers;

/** Runs a task of `s`'s queue, which works with the storage of `s`. */
async function runTask(s: Server, name: string, data: unknown) {
  await s.jobs.taskList[name]!({ orgId: null, runId: null, data }, helpers());
}

async function call<T = Record<string, unknown>>(
  s: Server,
  method: string,
  path: string,
  o: { body?: unknown; token?: string; cookie?: string } = {},
) {
  const headers: Record<string, string> = {};
  if (o.token) headers.authorization = `Bearer ${o.token}`;
  const res = await s.request(path, {
    method,
    headers,
    ...(o.cookie ? { cookie: o.cookie } : {}),
    ...(o.body !== undefined ? { json: o.body } : {}),
  });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : null) as T };
}
const op = <T = Record<string, unknown>>(method: string, path: string, body?: unknown) =>
  call<T>(src, method, path, { token, body });

/** Every tenant table's rows of `orgId`, as the owner reads them (feed positions left out). */
async function orgRows(pool: pg.Pool, orgId: string): Promise<Map<string, string[]>> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query("SELECT set_config('odeon.org_id', $1, true)", [orgId]);
    const tenant = await readCatalog(c);
    const out = new Map<string, string[]>();
    for (const t of tenant.values()) {
      const drop = t.feed ? " - 'xid' - 'seq'" : "";
      const r = await c.query<{ line: string }>(
        `SELECT ((to_jsonb(t)${drop}))::text AS line FROM public."${t.name}" t WHERE org_id = $1`,
        [orgId],
      );
      out.set(t.name, r.rows.map((x) => x.line).sort());
    }
    await c.query("COMMIT");
    return out;
  } finally {
    c.release();
  }
}

async function issueToken(pool: pg.Pool): Promise<string> {
  const t = `odeon_op_${randomBytes(32).toString("base64url")}`;
  await pool.query("INSERT INTO operator_tokens (name, token_hash) VALUES ('console', $1)", [
    createHash("sha256").update(t).digest("hex"),
  ]);
  return t;
}

/** Writes one row into every tenant table the fixtures leave empty, as the owner. */
async function seedTheRest(orgId: string, userId: string, fileKey: string, fileId: string) {
  const c = await srcOwner.connect();
  try {
    await c.query("BEGIN");
    await c.query("SELECT set_config('odeon.org_id', $1, true)", [orgId]);
    const q = (text: string, values: unknown[] = []) => c.query(text, [orgId, ...values]);
    await q(
      `INSERT INTO site_domains (org_id, event_id, kind, hostname, status, verified_at, is_primary)
        VALUES ($1, $2, 'custom', 'acme-fest.example', 'verified', now(), true)`,
      [eventId],
    );
    await q(
      `INSERT INTO app_identities (org_id, event_id, ios_bundle_id, android_application_id, updated_by)
        VALUES ($1, $2, 'org.acme.fest', 'org.acme.fest', $3)`,
      [eventId, userId],
    );
    // The service gives seasons to a venue only; the table takes any event's.
    await q(
      `INSERT INTO seasons (org_id, event_id, name, starts_on, ends_on, schema_version)
        VALUES ($1, $2, '{"en": "2026/27"}', '2026-09-01', '2027-06-30', 1)`,
      [eventId],
    );
    for (const table of ["push_credentials"]) {
      await q(
        `INSERT INTO ${table} (org_id, event_id, platform, sealed, key_id, public)
          VALUES ($1, $2, 'ios', $3, 'k1', '{"keyId":"ABC","teamId":"TEAM123456"}')`,
        [eventId, SEALED],
      );
    }
    await q(
      `INSERT INTO app_store_credentials (org_id, event_id, kind, sealed, key_id, public)
        VALUES ($1, $2, 'asc_api_key', $3, 'k1', '{"keyId":"KEY"}')`,
      [eventId, SEALED],
    );
    // Ticketing: an account with its sealed credentials, and an edition's catalog.
    const account = (
      await q(
        `INSERT INTO payment_accounts (org_id, name, mode, provider, legal_name, street_address,
            schema_version)
          VALUES ($1, 'Main', 'live', 'stripe', 'Acme SL', 'Calle 1', 1) RETURNING id`,
      )
    ).rows[0].id;
    await q(
      `INSERT INTO payment_account_credentials (org_id, payment_account_id, sealed, key_id, public)
        VALUES ($1, $2, $3, 'k1', '{"keyLast4":"1234"}')`,
      [account, SEALED],
    );
    const ticketEdition = (
      await q(`SELECT id FROM editions WHERE org_id = $1 AND event_id = $2 ORDER BY id LIMIT 1`, [
        eventId,
      ])
    ).rows[0].id;
    const ticketSession = (
      await q(`SELECT id FROM sessions WHERE org_id = $1 AND edition_id = $2 ORDER BY id LIMIT 1`, [
        ticketEdition,
      ])
    ).rows[0].id;
    await q(
      `INSERT INTO ticket_settings (org_id, event_id, edition_id, currency, live_account_id,
          schema_version) VALUES ($1, $2, $3, 'EUR', $4, 1)`,
      [eventId, ticketEdition, account],
    );
    const ticketType = (
      await q(
        `INSERT INTO ticket_types (org_id, event_id, edition_id, name, kind, scope, price, position,
            status, schema_version)
          VALUES ($1, $2, $3, '{"en":"Adult"}', 'admission', 'session', 1200, 1, 'published', 1)
          RETURNING id`,
        [eventId, ticketEdition],
      )
    ).rows[0].id;
    const priceList = (
      await q(
        `INSERT INTO price_lists (org_id, event_id, edition_id, name, prices, schema_version)
          VALUES ($1, $2, $3, 'Standard', $4, 1) RETURNING id`,
        [eventId, ticketEdition, JSON.stringify([{ ticketTypeId: ticketType, price: 1400 }])],
      )
    ).rows[0].id;
    const room = (
      await q(
        `INSERT INTO allocations (org_id, event_id, edition_id, session_id, all_types, size,
            taken, schema_version) VALUES ($1, $2, $3, $4, true, 100, 3, 1) RETURNING id`,
        [eventId, ticketEdition, ticketSession],
      )
    ).rows[0].id;
    await q(
      `INSERT INTO session_tickets (org_id, event_id, edition_id, session_id, price_list_id,
          room_allocation_id, schema_version) VALUES ($1, $2, $3, $4, $5, $6, 1)`,
      [eventId, ticketEdition, ticketSession, priceList, room],
    );
    // A paid order of three tickets, its payment, a refund, a dispute, a cancelled ticket and the
    // edition's signing keys. Access secrets and public keys travel; the private key does not.
    await q(
      `INSERT INTO edition_signing_keys (org_id, event_id, edition_id, kid, public_key)
        VALUES ($1, $2, $3, 1, $4)`,
      [eventId, ticketEdition, "A".repeat(43)],
    );
    await q(
      `INSERT INTO edition_signing_private_keys (org_id, edition_id, kid, sealed, key_id)
        VALUES ($1, $2, 1, $3, 'k1')`,
      [ticketEdition, SEALED],
    );
    const order = (
      await q(
        `INSERT INTO orders (org_id, event_id, edition_id, code, state, source, currency, total,
            payment_account_id, receipt_number, access_secret, email, paid_at)
          VALUES ($1, $2, $3, 'ABC234', 'paid', 'web', 'EUR', 3600, $4, 1, $5, 'b@acme.test', now())
          RETURNING id`,
        [eventId, ticketEdition, account, "s".repeat(22)],
      )
    ).rows[0].id;
    await q(
      `INSERT INTO org_counters (org_id, payment_account_id, kind, value) VALUES ($1, $2, 'receipt', 1)`,
      [account],
    );
    // A code the order's line took, as its own row: codes travel with the order that names them.
    const code = (
      await q(
        `INSERT INTO codes (org_id, event_id, edition_id, code, effect, value, applies_to, used,
            schema_version)
          VALUES ($1, $2, $3, 'ACME-PRESS', 'subtract', 100, 'allTypes', 3, 1) RETURNING id`,
        [eventId, ticketEdition],
      )
    ).rows[0].id;
    const line = (
      await q(
        `INSERT INTO order_lines (org_id, order_id, position, ticket_type_id, session_id, quantity,
            list_price, discount, price, tax, code_id, allocation_ids)
          VALUES ($1, $2, 0, $3, $4, 3, 1300, 100, 1200, 109, $5, ARRAY[$6]::uuid[]) RETURNING id`,
        [order, ticketType, ticketSession, code, room],
      )
    ).rows[0].id;
    const ticket = (
      await q(
        `INSERT INTO tickets (org_id, event_id, edition_id, order_id, line_id, position,
            ticket_type_id, session_id, list_price, price, tax, state, kid, seed, secret,
            access_secret, allocation_ids)
          VALUES ($1, $2, $3, $4, $5, 0, $6, $7, 1200, 1200, 109, 'cancelled', 1,
            'AAAAAAAAAAAAAAAA', 'SECRET', $8, ARRAY[$9]::uuid[]) RETURNING id`,
        [eventId, ticketEdition, order, line, ticketType, ticketSession, "t".repeat(22), room],
      )
    ).rows[0].id;
    await q(
      `INSERT INTO ticket_revocations (org_id, edition_id, ticket_id, seed, reason)
        VALUES ($1, $2, $3, 'AAAAAAAAAAAAAAAA', 'cancelled')`,
      [ticketEdition, ticket],
    );
    // A booking that ticket made: a ticket with no line of its own, which names it.
    await q(
      `INSERT INTO tickets (org_id, event_id, edition_id, order_id, booked_with, position,
          ticket_type_id, session_id, list_price, price, tax, state, kid, seed, secret,
          access_secret)
        VALUES ($1, $2, $3, $4, $5, 1, $6, $7, 0, 0, 0, 'valid', 1,
          'BBBBBBBBBBBBBBBB', 'SECRET2', $8)`,
      [eventId, ticketEdition, order, ticket, ticketType, ticketSession, "b".repeat(22)],
    );
    // Check-in: a list, a paired device, its pairing code and a scan.
    const checkinList = (
      await q(
        `INSERT INTO checkin_lists (org_id, event_id, edition_id, admits, session_id, automatic,
            schema_version)
          VALUES ($1, $2, $3, 'session', $4, true, 1) RETURNING id`,
        [eventId, ticketEdition, ticketSession],
      )
    ).rows[0].id;
    const checkinDevice = (
      await q(
        `INSERT INTO checkin_devices (org_id, event_id, edition_id, name, profile, token_hash)
          VALUES ($1, $2, $3, 'Gate 1', 'gate', $4) RETURNING id`,
        [eventId, ticketEdition, "a".repeat(64)],
      )
    ).rows[0].id;
    await q(
      `INSERT INTO checkin_pairings (org_id, event_id, edition_id, code_hash, name, profile,
          expires_at, used_at, device_id)
        VALUES ($1, $2, $3, $4, 'Gate 1', 'gate', now(), now(), $5)`,
      [eventId, ticketEdition, "b".repeat(64), checkinDevice],
    );
    await q(
      `INSERT INTO checkin_scans (org_id, event_id, edition_id, list_id, ticket_id, seed,
          device_id, nonce, scanned_at)
        VALUES ($1, $2, $3, $4, $5, 'AAAAAAAAAAAAAAAA', $6, 'nonce-nonce-nonce-1', now())`,
      [eventId, ticketEdition, checkinList, ticket, checkinDevice],
    );
    await q(
      `INSERT INTO ticket_ledger (org_id, event_id, edition_id, order_id, ticket_id, kind,
          amount, tax, currency, test)
        VALUES ($1, $2, $3, $4, $5, 'sold', 1200, 109, 'EUR', false)`,
      [eventId, ticketEdition, order, ticket],
    );
    const attempt = (
      await q(
        `INSERT INTO payment_attempts (org_id, order_id, number, state, checkout_session_id)
          VALUES ($1, $2, 1, 'completed', 'cs_acme') RETURNING id`,
        [order],
      )
    ).rows[0].id;
    const payment = (
      await q(
        `INSERT INTO order_payments (org_id, order_id, attempt_id, provider, amount, currency, state,
            checkout_session_id, charge_id)
          VALUES ($1, $2, $3, 'stripe', 3600, 'EUR', 'confirmed', 'cs_acme', 'ch_acme') RETURNING id`,
        [order, attempt],
      )
    ).rows[0].id;
    await q(
      `INSERT INTO order_refunds (org_id, order_id, payment_id, amount, currency, state, source,
          provider_refund_id)
        VALUES ($1, $2, $3, 1200, 'EUR', 'succeeded', 'provider', 're_acme')`,
      [order, payment],
    );
    await q(
      `INSERT INTO order_disputes (org_id, order_id, dispute_id, charge_id, amount, currency,
          status)
        VALUES ($1, $2, 'dp_acme', 'ch_acme', 3600, 'EUR', 'won')`,
      [order],
    );
    await q(
      `INSERT INTO payment_events (org_id, payment_account_id, event_id, type)
        VALUES ($1, $2, 'evt_acme', 'checkout.session.completed')`,
      [account],
    );
    const device = (
      await q(
        `INSERT INTO devices (org_id, event_id, secret_hash, platform, app_version, locale, push_token)
          VALUES ($1, $2, 'h', 'ios', '1.0.0', 'en', 'tok') RETURNING id`,
        [eventId],
      )
    ).rows[0].id;
    await q(
      `INSERT INTO device_favorites (org_id, device_id, event_id, item_id, kind, ref_id, favorite,
          updated_at_ms, writer) VALUES ($1, $2, $3, 'session:x', 'session', 'x', true, 1, $4)`,
      [device, eventId, String(device)],
    );
    // What the install claimed with a buyer's links (G3).
    await q(
      `INSERT INTO device_orders (org_id, device_id, order_id, claimed_token_version)
        VALUES ($1, $2, $3, 1)`,
      [device, order],
    );
    await q(
      `INSERT INTO device_tickets (org_id, device_id, ticket_id, order_id, claimed_token_version,
          capability) VALUES ($1, $2, $3, $4, 1, 'manage')`,
      [device, ticket, order],
    );
    // The address it verified, and a code waiting for another.
    await q(
      `INSERT INTO device_emails (org_id, device_id, email) VALUES ($1, $2, 'buyer@example.test')`,
      [device],
    );
    await q(
      `INSERT INTO device_email_codes (org_id, device_id, email, code_hash, expires_at)
        VALUES ($1, $2, 'other@example.test', $3, now() + interval '10 minutes')`,
      [device, "c".repeat(64)],
    );
    // The claim code of a checkout it opened.
    await q(`INSERT INTO device_checkouts (org_id, device_id, claim_hash) VALUES ($1, $2, $3)`, [
      device,
      "d".repeat(64),
    ]);
    await q(
      `INSERT INTO stat_hours (org_id, event_id, surface, hour, metric, kind, ref_id, count,
          daily_uniques, new_uniques) VALUES ($1, $2, 'app', '2026-07-03 16:00Z', 'view', 'session', 'x', 3, 1, 1)`,
      [eventId],
    );
    await q(
      `INSERT INTO stat_hours (org_id, event_id, surface, hour, metric, count)
        VALUES ($1, $2, 'app', '2026-07-03 18:00Z', 'session', 2)`,
      [eventId],
    );
    await q(
      `INSERT INTO stat_visitors (org_id, site_id, day, hash)
        SELECT $1, id, '2026-07-03', $3 FROM sites WHERE event_id = $2`,
      [eventId, "a".repeat(64)],
    );
    await q(
      `INSERT INTO app_link_taps (org_id, event_id, target, address_hash)
        VALUES ($1, $2, 'session/x', $3)`,
      [eventId, "a".repeat(64)],
    );
    const push = (
      await q(
        `INSERT INTO push_notifications (org_id, event_id, title, state, schema_version)
          VALUES ($1, $2, '{"en":"Doors open"}', 'sent', 1) RETURNING id`,
        [eventId],
      )
    ).rows[0].id;
    await q(
      `INSERT INTO push_deliveries (org_id, notification_id, device_id, platform, status)
        VALUES ($1, $2, $3, 'ios', 'sent')`,
      [push, device],
    );
    const form = (
      await q(
        `INSERT INTO forms (org_id, event_id, key, name, status, schema_version)
          VALUES ($1, $2, 'contact', 'Contact', 'published', 1) RETURNING id`,
        [eventId],
      )
    ).rows[0].id;
    await q(
      `INSERT INTO form_settings (id, org_id, event_id, form_id, mail_locale, schema_version)
        VALUES ($2, $1, $3, $2, 'en', 1)`,
      [form, eventId],
    );
    await q(
      `INSERT INTO form_submissions (org_id, event_id, form_id, data, locale, source,
          schema_version)
        VALUES ($1, $2, $3, '{"name":"Ada"}', 'en', 'web', 1)`,
      [eventId, form],
    );
    await q(`INSERT INTO form_challenges (org_id, nonce, expires_at) VALUES ($1, 'n', now())`);
    await q(`INSERT INTO glossary_terms (org_id, term) VALUES ($1, 'Odeon')`);
    await q(
      `INSERT INTO string_overrides (org_id, event_id, catalog, locale, message_id, value, updated_by)
        VALUES ($1, $2, 'site', 'en', 'm', 'v', $3)`,
      [eventId, userId],
    );
    await q(
      `INSERT INTO import_refs (org_id, source, entity_type, external_id, entity_id)
        VALUES ($1, 'csv', 'session', 'x1', $2)`,
      [randomUUID()],
    );
    const run = (
      await q(
        `INSERT INTO job_runs (org_id, kind, key, status) VALUES ($1, 'import.apply', 'r1', 'succeeded')
          RETURNING id`,
      )
    ).rows[0].id;
    const imp = (
      await q(
        `INSERT INTO imports (org_id, event_id, kind, file_id, job_run_id, status, created_by)
          VALUES ($1, $2, 'csv', $3, $4, 'applied', $5) RETURNING id`,
        [eventId, fileId, run, userId],
      )
    ).rows[0].id;
    await q(
      `INSERT INTO import_items (org_id, import_id, row_number, seq, kind, outcome, entity_type,
          entity_id) VALUES ($1, $2, 1, 0, 'row', 'created', 'session', $3)`,
      [imp, randomUUID()],
    );
    await q(
      `INSERT INTO translation_imports (org_id, event_id, locale, format, units, unit_count, source,
          created_by) VALUES ($1, $2, 'fr', 'csv', '[]', 0, 'admin', $3)`,
      [eventId, userId],
    );
    await q(
      `INSERT INTO translation_state (org_id, event_id, entity_type, entity_id, field, locale,
          value_hash, origin, updated_by) VALUES ($1, $2, 'event', $2, 'name', 'en', 'h', 'admin', $3)`,
      [eventId, userId],
    );
    await q(`INSERT INTO map_styles (org_id, name, body) VALUES ($1, $2, '{"version":8}')`, [
      "b".repeat(64),
    ]);
    await q(`INSERT INTO organization_limits (org_id, key, value) VALUES ($1, 'events', 10)`);
    await q(
      `INSERT INTO event_products (org_id, event_id, product, enabled) VALUES ($1, $2, 'app', false)`,
      [eventId],
    );
    // The mail identity travels (a tenant table); the operator's MCP switch does not.
    await q(
      `INSERT INTO organization_mail (org_id, from_name, reply_to)
        VALUES ($1, 'Acme Festival', 'hello@acme.example')`,
    );
    await q(
      `UPDATE organizations SET mcp_enabled = false, mcp_scopes = '{content:read}' WHERE id = $1`,
    );
    await q(
      `INSERT INTO mcp_confirmations (org_id, token_hash, user_id, client_id, tool, args_hash,
          state_hash, expires_at) VALUES ($1, 't', $2, 'c', 'publish', 'a', 's', now())`,
      [userId],
    );
    const build = (
      await q(
        `INSERT INTO builds (org_id, event_id, platform, state, shell_version, version, build_number,
            manifest, manifest_sha256, created_by)
          VALUES ($1, $2, 'ios', 'built', '1.0.0', '1.0.0', 1, '{}', $3, $4) RETURNING id`,
        [eventId, "a".repeat(64), userId],
      )
    ).rows[0].id;
    await q(`INSERT INTO build_logs (org_id, build_id, seq, line) VALUES ($1, $2, 0, 'ok')`, [
      build,
    ]);
    await q(
      `INSERT INTO build_artifacts (org_id, build_id, name, kind, sha256, size)
        VALUES ($1, $2, 'App.ipa', 'ipa', $3, 10)`,
      [build, "c".repeat(64)],
    );
    await q(
      `INSERT INTO build_files (org_id, sha256, content_type, size, body)
        VALUES ($1, $2, 'application/json', 2, '\\x7b7d')`,
      ["d".repeat(64)],
    );
    await q(
      `INSERT INTO build_files (org_id, sha256, content_type, size, storage_key)
        VALUES ($1, $2, 'application/octet-stream', 5, $3)`,
      ["e".repeat(64), fileKey],
    );
    const caps = "f".repeat(64);
    await c.query(
      "INSERT INTO client_capabilities (caps_hash, block_types) VALUES ($1, '{schedule}') ON CONFLICT DO NOTHING",
      [caps],
    );
    await q(
      `INSERT INTO layout_snapshots (org_id, name, event_id, proto, schema_version, locale, caps_hash, body)
        VALUES ($1, $2, $3, 1, 1, 'en', $4, '{}')`,
      ["1".repeat(64), eventId, caps],
    );
    await q(
      `INSERT INTO layout_snapshot_index (org_id, event_id, key, name) VALUES ($1, $2, $3, $4)`,
      [eventId, "2".repeat(64), "1".repeat(64)],
    );
    await c.query("COMMIT");
  } finally {
    c.release();
  }
}

beforeAll(async () => {
  srcFiles = localFiles(10 * 1024 * 1024);
  dstFiles = localFiles(10 * 1024 * 1024);
  src = await testServer(srcFiles);
  dst = await testServer(dstFiles, { restrictedOwner: true });
  srcStorage = createStorage(srcFiles);
  dstStorage = createStorage(dstFiles);
  srcOwner = new pg.Pool({ connectionString: src.ownerUrl });
  dstOwner = new pg.Pool({ connectionString: dst.ownerUrl });
  token = await issueToken(srcOwner);

  adminCookie = await src.signIn("admin@operator.test");
  other = await src.createOrg(adminCookie, "other");
  acme = await src.createOrg(adminCookie, "acme");
  // A member of acme only, who is removed with it; and one of other only, never exported.
  await src.memberWithRole("editor@acme.test", acme, "editor");
  await src.memberWithRole("solo@other.test", other, "viewer");
  const ownerCookie = await src.memberWithRole("owner@acme.test", acme, "owner");
  const seed = await seedFixtures(createDb(src.pool), acme);
  eventId = seed.eventId;
  editionId = seed.editionId;
  // A stored file with bytes, through the API, and a map tile file.
  const upload = await src.request("/v1/files", {
    method: "POST",
    cookie: ownerCookie,
    headers: { "content-type": "text/plain" },
    body: "hello from acme",
  });
  expect(upload.status).toBe(201);
  const uploaded = await json<{ id: string }>(upload);
  const fileKey = `map-tiles/${acme}/${"9".repeat(64)}.pmtiles`;
  await srcStorage.put(fileKey, new TextEncoder().encode("tiles"), "application/octet-stream");
  const editorId = (await srcOwner.query("SELECT id FROM users WHERE email = 'editor@acme.test'"))
    .rows[0].id;
  await seedTheRest(acme, editorId, fileKey, uploaded.id);
  // An open invitation of acme, and audit entries from an API write.
  await srcOwner.query(
    `INSERT INTO invitations (id, organization_id, email, role, status, expires_at, created_at)
      VALUES ('inv-acme', $1, 'later@acme.test', 'editor', 'pending', now() + interval '3 days', now())`,
    [acme],
  );
  const glossary = await src.request("/v1/glossary", {
    method: "POST",
    cookie: ownerCookie,
    json: { term: "Lineup" },
  });
  expect(glossary.status).toBeLessThan(300);
  // A session removed for good: its tombstone is a row of the organization too.
  const gone = await src.request("/v1/sessions", {
    method: "POST",
    cookie: ownerCookie,
    json: {
      editionId,
      label: { en: "Removed for good" },
      status: "published",
    },
  });
  expect(gone.status).toBe(201);
  purgedSessionId = (await json<{ id: string }>(gone)).id;
  for (const [method, path] of [
    ["DELETE", `/v1/sessions/${purgedSessionId}`],
    ["POST", `/v1/sessions/${purgedSessionId}/purge`],
  ] as const) {
    expect((await src.request(path, { method, cookie: ownerCookie })).status).toBe(204);
  }

  // other: an event and a file of its own.
  const c = await srcOwner.connect();
  await c.query("BEGIN");
  await c.query("SELECT set_config('odeon.org_id', $1, true)", [other]);
  otherEventId = (
    await c.query(
      `INSERT INTO events (org_id, slug, perpetual, default_locale, enabled_locales, schema_version)
        VALUES ($1, 'other-fest', false, 'en', '{en}', 1) RETURNING id`,
      [other],
    )
  ).rows[0].id;
  await c.query("COMMIT");
  c.release();
  await srcStorage.put(`${other}/secret.txt`, new TextEncoder().encode("other"), "text/plain");

  // A cursor an app holds from the source.
  await feedSettled(src.pool);
  const feed = await src.request(`/v1/feeds/sessions?edition=${editionId}&locale=en`);
  expect(feed.status).toBe(200);
  feedCursor = (await json<{ cursor: string }>(feed)).cursor;
}, 120_000);

afterAll(async () => {
  await srcOwner?.end();
  await dstOwner?.end();
  await src?.close();
  await dst?.close();
});

describe("the catalog", () => {
  it("has no reference out of the tenant tables the export has no rule for", async () => {
    const tenant = await readCatalog(srcOwner);
    expect(checkCoverage(tenant)).toEqual([]);
    expect(() => transferPlan(tenant)).not.toThrow();
  });

  it("reports a new tenant table whose references the export cannot carry", async () => {
    const url = await freshDatabase();
    const c = new pg.Client({ connectionString: url });
    await c.connect();
    await c.query(`CREATE TABLE organizations (id text PRIMARY KEY);
      CREATE TABLE users (id text PRIMARY KEY);
      CREATE TABLE build_agents (id uuid PRIMARY KEY);
      CREATE TABLE gadgets (org_id text NOT NULL REFERENCES organizations (id), id uuid PRIMARY KEY,
        reviewed_by text, agent_id uuid REFERENCES build_agents (id));
      CREATE TABLE plain (org_id text NOT NULL REFERENCES organizations (id), id uuid PRIMARY KEY);`);
    const problems = checkCoverage(await readCatalog(c));
    await c.end();
    expect(problems.some((p) => p.startsWith("gadgets (gadgets_agent_id_fkey)"))).toBe(true);
    // A plain new tenant table is exported as it is: nothing to decide.
    expect(problems.some((p) => p.includes("plain"))).toBe(false);
  });

  it("seeds a row in every tenant table of acme", async () => {
    const rows = await orgRows(srcOwner, acme);
    const empty = [...rows].filter(([, r]) => r.length === 0).map(([t]) => t);
    expect(empty).toEqual([]);
  });
});

describe("export", () => {
  it("starts as a job and answers a signed download link once done", async () => {
    const r = await op<{ id: string; status: string; downloadUrl: string | null }>(
      "POST",
      `/v1/instance/organizations/${acme}/exports`,
    );
    expect(r.status).toBe(202);
    expect(r.body).toMatchObject({ status: "queued", downloadUrl: null, organizationId: acme });
    exportId = r.body.id;
    await runTask(src, "organizations.export", { exportId });
    const done = await op<{
      status: string;
      downloadUrl: string;
      sha256: string;
      bytes: number;
      progress: { done: number; total: number };
    }>("GET", `/v1/instance/organizations/${acme}/exports/${exportId}`);
    expect(done.status).toBe(200);
    expect(done.body.status).toBe("done");
    expect(done.body.progress.done).toBe(done.body.progress.total);
    const url = new URL(done.body.downloadUrl);
    const res = await src.request(url.pathname + url.search);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/x-tar");
    const bytes = Buffer.from(await res.arrayBuffer());
    expect(bytes.length).toBe(done.body.bytes);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(done.body.sha256);
    archive = join(await mkdtemp(join(tmpdir(), "odeon-archive-")), "acme.tar");
    await writeFile(archive, bytes);

    url.searchParams.set("signature", "x".repeat(43));
    expect((await src.request(url.pathname + url.search)).status).toBe(403);
    // The export, like every operator change, is in the organization's log.
    const log = await srcOwner.query(
      "SELECT action, source FROM audit_log WHERE org_id = $1 AND action = 'organization.export'",
      [acme],
    );
    expect(log.rows).toEqual([{ action: "organization.export", source: "operator" }]);
  });

  it("holds acme's rows, members and files, and nothing of the other organization", async () => {
    const index = await readTarIndex(archive);
    const names = index.map((e) => e.name);
    expect(names[0]).toBe("odeon-export.json");
    const manifest = JSON.parse((await readTarEntry(archive, index[0]!)).toString());
    expect(manifest.organization).toMatchObject({ id: acme, slug: "acme" });
    for (const e of index) {
      if (e.name.startsWith("files/")) {
        expect(
          e.name.startsWith(`files/${acme}/`) || e.name.startsWith(`files/map-tiles/${acme}/`),
        ).toBe(true);
      }
      const part =
        manifest.tables[e.name.slice(7, -6)] ??
        manifest.files.objects.find((f: { key: string }) => `files/${f.key}` === e.name);
      if (part) expect(await hashTarEntry(archive, e)).toBe(part.sha256);
    }
    const whole = await readFile(archive, "latin1");
    expect(whole).not.toContain(other);
    expect(whole).not.toContain(otherEventId);
    expect(whole).not.toContain("solo@other.test");
    expect(whole).not.toContain(SEALED);
    for (const t of Object.keys(EXCLUDED_TABLES)) expect(manifest.tables[t]).toBeUndefined();
    const org = JSON.parse(
      (
        await readTarEntry(
          archive,
          index.find((e) => e.name === "organization.json")!,
        )
      ).toString(),
    );
    expect(org.users.map((u: { email: string }) => u.email).sort()).toEqual([
      "admin@operator.test",
      "editor@acme.test",
      "owner@acme.test",
    ]);
    expect(org.invitations.map((i: { email: string }) => i.email)).toEqual(["later@acme.test"]);
    expect(manifest.secretsToReenter.map((x: { table: string }) => x.table).sort()).toEqual([
      "app_store_credentials",
      "payment_account_credentials",
      "push_credentials",
    ]);
    expect(manifest.files.objects.map((f: { key: string }) => f.key)).toContain(
      `map-tiles/${acme}/${"9".repeat(64)}.pmtiles`,
    );
  });
});

describe("import", () => {
  it("refuses an archive that was changed", async () => {
    const bytes = await readFile(archive);
    const index = await readTarIndex(archive);
    const e = index.find((x) => x.name === "tables/sessions.jsonl")!;
    bytes[e.offset + 10] = bytes[e.offset + 10]! ^ 1;
    const bad = join(await mkdtemp(join(tmpdir(), "odeon-bad-")), "bad.tar");
    await writeFile(bad, bytes);
    await expect(
      importOrganization({
        pool: dstOwner,
        files: files(dstStorage),
        archivePath: bad,
        actor: { userId: null, clientName: "odeon" },
      }),
    ).rejects.toMatchObject({ code: "archive_invalid", details: { reason: "checksum" } });
  });

  it("refuses an install whose migrations differ", async () => {
    const before = (await dstOwner.query("SELECT sha256 FROM odeon_migrations WHERE version = 1"))
      .rows[0].sha256;
    await dstOwner.query("UPDATE odeon_migrations SET sha256 = 'other' WHERE version = 1");
    try {
      await expect(
        importOrganization({
          pool: dstOwner,
          files: files(dstStorage),
          archivePath: archive,
          actor: { userId: null, clientName: "odeon" },
        }),
      ).rejects.toMatchObject({ code: "migration_mismatch" });
    } finally {
      await dstOwner.query("UPDATE odeon_migrations SET sha256 = $1 WHERE version = 1", [before]);
    }
  });

  it("takes the archive into an install whose owner does not bypass row-level security", async () => {
    // The owner already has an account there, under another id: matched by email.
    await dstOwner.query(
      "INSERT INTO users (id, name, email, email_verified) VALUES ('dst-owner', 'O', 'OWNER@acme.test', true)",
    );
    imported = await importOrganization({
      pool: dstOwner,
      files: files(dstStorage),
      archivePath: archive,
      actor: { userId: null, clientName: "odeon", summary: { command: "org import" } },
    });
    expect(imported.organization).toMatchObject({ id: acme, slug: "acme" });
    expect(imported.users).toEqual({ matched: 1, created: 2 });
    expect(BigInt(imported.feedEpoch)).toBeGreaterThan(0n);
  });

  it("brings every exported table's rows and every file as they were", async () => {
    const before = await orgRows(srcOwner, acme);
    const after = await orgRows(dstOwner, acme);
    const ownerSrc = (await srcOwner.query("SELECT id FROM users WHERE email = 'owner@acme.test'"))
      .rows[0].id as string;
    const plan = transferPlan(await readCatalog(srcOwner));
    // The owner's account was matched to the one the install had: its user columns name that one.
    const remap = (table: string, line: string) => {
      const row = JSON.parse(line) as Record<string, unknown>;
      for (const u of plan.userColumns.get(table) ?? []) {
        if (row[u.column] === ownerSrc) row[u.column] = "dst-owner";
      }
      return JSON.stringify(row);
    };
    const canon = (line: string) => JSON.stringify(JSON.parse(line));
    for (const [table, rows] of before) {
      if (Object.hasOwn(EXCLUDED_TABLES, table)) {
        expect(after.get(table), table).toEqual([]);
        continue;
      }
      const want = rows.map((l) => remap(table, l)).sort();
      // The import's own entry is the only row it adds.
      let got = after.get(table)!.map(canon);
      if (table === "audit_log") got = got.filter((l) => !l.includes('"organization.import"'));
      expect(got.sort(), table).toEqual(want);
    }
    for (const prefix of [`${acme}/`, `map-tiles/${acme}/`]) {
      const a = await srcStorage.list(prefix);
      const b = await dstStorage.list(prefix);
      expect(b.map((x) => x.key)).toEqual(a.map((x) => x.key));
      for (const f of a) {
        const x = Buffer.from(
          await new Response((await srcStorage.get(f.key))!.body).arrayBuffer(),
        );
        const y = Buffer.from(
          await new Response((await dstStorage.get(f.key))!.body).arrayBuffer(),
        );
        expect(createHash("sha256").update(y).digest("hex")).toBe(
          createHash("sha256").update(x).digest("hex"),
        );
      }
    }
    expect(await dstStorage.list(`${other}/`)).toEqual([]);
    const members = await dstOwner.query(
      `SELECT u.email, m.role FROM members m JOIN users u ON u.id = m.user_id
        WHERE m.organization_id = $1 ORDER BY u.email`,
      [acme],
    );
    expect(members.rows.map((r) => r.email)).toEqual([
      "admin@operator.test",
      "editor@acme.test",
      "OWNER@acme.test",
    ]);
    // The operator's MCP switch is this install's term, like the limits: it does not travel.
    const mcp = await dstOwner.query(
      "SELECT mcp_enabled, mcp_scopes FROM organizations WHERE id = $1",
      [acme],
    );
    expect(mcp.rows).toEqual([{ mcp_enabled: null, mcp_scopes: null }]);
  });

  it("answers an app's cursor from the source with one full sync, and serves the rows", async () => {
    await feedSettled(dst.pool);
    const resumed = await dst.request(
      `/v1/feeds/sessions?edition=${editionId}&locale=en&since=${feedCursor}`,
    );
    expect(resumed.status).toBe(200);
    const body = await json<{ full: boolean; epoch: number; upserts: unknown[] }>(resumed);
    const first = await json<{ upserts: unknown[]; epoch: number }>(
      await src.request(`/v1/feeds/sessions?edition=${editionId}&locale=en`),
    );
    expect(body.full).toBe(true);
    expect(body.epoch).toBeGreaterThan(first.epoch);
    // The tombstone of the session removed for good on the source came along.
    const tombstones = (
      await json<{ tombstones: { id: string }[] }>(
        await dst.request(`/v1/feeds/sessions?edition=${editionId}&locale=en`),
      )
    ).tombstones.map((t) => t.id);
    expect(tombstones).toContain(purgedSessionId);
    // One transaction wrote them all on this install, so their order within it is its own.
    const byId = (xs: unknown[]) =>
      [...(xs as { id: string }[])].sort((a, b) => (a.id < b.id ? -1 : 1));
    expect(byId(body.upserts)).toEqual(byId(first.upserts));
  });

  it("renders the website the same", async () => {
    const pointer = (s: Server) =>
      s.request(`/v1/snapshots/current?event=${eventId}&surface=web&locale=en`);
    const a = await pointer(src);
    const b = await pointer(dst);
    expect(b.status).toBe(a.status);
    expect(a.status).toBe(200);
    const sa = await src.request(`/v1/snapshots/${(await json<{ name: string }>(a)).name}`);
    const sb = await dst.request(`/v1/snapshots/${(await json<{ name: string }>(b)).name}`);
    expect(await sb.text()).toBe(await sa.text());
  });

  it("refuses the same archive again, storing nothing", async () => {
    await expect(
      importOrganization({
        pool: dstOwner,
        files: files(dstStorage),
        archivePath: archive,
        actor: { userId: null, clientName: "odeon" },
      }),
    ).rejects.toMatchObject({ code: "organization_exists" });
  });

  it("refuses a slug, an event slug, a verified hostname or an app identity in use", async () => {
    const third = await testServer(localFiles());
    const owner = new pg.Pool({ connectionString: third.ownerUrl });
    const thirdStorage = createStorage(localFiles());
    const tryImport = () =>
      importOrganization({
        pool: owner,
        files: files(thirdStorage),
        archivePath: archive,
        actor: { userId: null, clientName: "odeon" },
      });
    try {
      const cookie = await third.signIn("x@third.test");
      const id = await third.createOrg(cookie, "acme");
      await expect(tryImport()).rejects.toMatchObject({ code: "slug_taken" });
      await owner.query("UPDATE organizations SET slug = 'acme-two' WHERE id = $1", [id]);
      const c = await owner.connect();
      await c.query("BEGIN");
      await c.query("SELECT set_config('odeon.org_id', $1, true)", [id]);
      const ev = (
        await c.query(
          `INSERT INTO events (org_id, slug, perpetual, default_locale, enabled_locales, schema_version)
            VALUES ($1, 'fest', false, 'en', '{en}', 1) RETURNING id, slug`,
          [id],
        )
      ).rows[0];
      await c.query("COMMIT");
      c.release();
      const slug = (await srcOwner.query("SELECT slug FROM events WHERE id = $1", [eventId]))
        .rows[0].slug;
      await owner.query("UPDATE events SET slug = $1 WHERE id = $2", [slug, ev.id]);
      await expect(tryImport()).rejects.toMatchObject({ code: "event_slug_taken" });
      await owner.query("UPDATE events SET slug = 'fest-two' WHERE id = $1", [ev.id]);
      await owner.query(
        `INSERT INTO site_domains (org_id, event_id, kind, hostname, status, verified_at)
          VALUES ($1, $2, 'custom', 'acme-fest.example', 'verified', now())`,
        [id, ev.id],
      );
      await expect(tryImport()).rejects.toMatchObject({
        code: "domain_taken",
        details: { hostnames: ["acme-fest.example"] },
      });
      await owner.query("DELETE FROM site_domains WHERE hostname = 'acme-fest.example'");
      await owner.query(
        `INSERT INTO app_identities (org_id, event_id, ios_bundle_id) VALUES ($1, $2, 'org.acme.fest')`,
        [id, ev.id],
      );
      await expect(tryImport()).rejects.toMatchObject({ code: "app_identity_taken" });
      expect((await owner.query("SELECT 1 FROM organizations WHERE id = $1", [acme])).rows).toEqual(
        [],
      );
      expect(await thirdStorage.list(`${acme}/`)).toEqual([]);
    } finally {
      await owner.end();
      await third.close();
    }
  }, 60_000);
});

describe("support access", () => {
  let staff: string;

  it("gives a staff address a time-boxed membership that needs no approval", async () => {
    const r = await op<{ expiresAt: string; adminUrl: string }>(
      "POST",
      `/v1/instance/organizations/${other}/support-access`,
      { email: "Staff@Operator.test", minutes: 30 },
    );
    expect(r.status).toBe(200);
    expect(r.body.adminUrl).toBe("http://localhost:3000/admin/o/other");
    const left = Date.parse(r.body.expiresAt) - Date.now();
    expect(left).toBeGreaterThan(29 * 60_000);
    expect(left).toBeLessThan(31 * 60_000);
    staff = await src.signIn("staff@operator.test");
    const active = await src.request("/api/auth/organization/set-active", {
      method: "POST",
      cookie: staff,
      json: { organizationId: other },
    });
    expect(active.status).toBe(200);
    const me = await call<{ role: string }>(src, "GET", "/v1/me", { cookie: staff });
    expect(me.status).toBe(200);
    const log = await srcOwner.query(
      "SELECT action, source FROM audit_log WHERE org_id = $1 AND action LIKE 'support_access.%'",
      [other],
    );
    expect(log.rows).toEqual([{ action: "support_access.grant", source: "operator" }]);
    const members = await op<{
      items: { email: string; role: string; supportExpiresAt: string }[];
    }>("GET", `/v1/instance/organizations/${other}/members`);
    expect(members.body.items.find((m) => m.email === "staff@operator.test")).toMatchObject({
      role: "support",
      supportExpiresAt: r.body.expiresAt,
    });
  });

  it("cannot invite, change roles or replace credentials", async () => {
    const invite = await src.request("/api/auth/organization/invite-member", {
      method: "POST",
      cookie: staff,
      json: { email: "friend@x.test", role: "viewer" },
    });
    expect(invite.status).toBe(403);
    const cred = await call(src, "DELETE", `/v1/push-credentials/ios?event=${otherEventId}`, {
      cookie: staff,
    });
    expect(cred.status).toBe(403);
    expect(cred.body).toMatchObject({
      error: { code: "forbidden", permission: "credentials:manage" },
    });
  });

  it("is not counted toward the members limit, and works while suspended", async () => {
    await op("PUT", `/v1/instance/organizations/${other}/limits`, { members: 2 });
    const usage = await op<{ usage: { members: number } }>(
      "GET",
      `/v1/instance/organizations/${other}/usage`,
    );
    expect(usage.body.usage.members).toBe(2);
    await op("POST", `/v1/instance/organizations/${other}/suspend`, {});
    const again = await op("POST", `/v1/instance/organizations/${other}/support-access`, {
      email: "staff2@operator.test",
    });
    expect(again.status).toBe(200);
    expect((await call(src, "GET", "/v1/me", { cookie: staff })).status).toBe(200);
    await op("POST", `/v1/instance/organizations/${other}/resume`);
  });

  it("refuses the support role through Better Auth", async () => {
    const memberId = (
      await srcOwner.query(
        `SELECT m.id FROM members m JOIN users u ON u.id = m.user_id
          WHERE m.organization_id = $1 AND u.email = 'staff@operator.test'`,
        [other],
      )
    ).rows[0].id;
    const res = await src.request("/api/auth/organization/update-member-role", {
      method: "POST",
      cookie: adminCookie,
      json: { memberId, role: "admin", organizationId: other },
    });
    expect(res.status).toBe(403);
  });

  it("ends by itself at request time", async () => {
    await srcOwner.query(
      `UPDATE members SET support_expires_at = now() - interval '1 second'
        WHERE user_id = (SELECT id FROM users WHERE email = 'staff@operator.test')`,
    );
    const me = await call(src, "GET", "/v1/me", { cookie: staff });
    expect(me.status).toBe(403);
    const left = await srcOwner.query(
      `SELECT 1 FROM members m JOIN users u ON u.id = m.user_id
        WHERE u.email = 'staff@operator.test'`,
    );
    expect(left.rows).toEqual([]);
    const log = await srcOwner.query(
      "SELECT action, source, summary FROM audit_log WHERE org_id = $1 AND action = 'support_access.end'",
      [other],
    );
    expect(log.rows).toHaveLength(1);
    expect(log.rows[0]).toMatchObject({ source: "operator", summary: { reason: "expired" } });
  });
});

describe("delete", () => {
  let otherBefore: Map<string, string[]>;

  it("needs a finished export of the organization and its slug", async () => {
    otherBefore = await orgRows(srcOwner, other);
    const path = `/v1/instance/organizations/${acme}`;
    expect(
      (await op("DELETE", path, { confirmSlug: "acme", exportId: randomUUID() })).body,
    ).toMatchObject({ error: { code: "export_not_found" } });
    expect((await op("DELETE", path, { confirmSlug: "nope", exportId })).body).toMatchObject({
      error: { code: "confirm_slug_mismatch" },
    });
  });

  it("turns it deleting at once: dark, without members", async () => {
    const r = await op<Organization>("DELETE", `/v1/instance/organizations/${acme}`, {
      confirmSlug: "acme",
      exportId,
    });
    expect(r.status).toBe(202);
    expect(r.body.status).toBe("deleting");
    const feed = await src.request(`/v1/feeds/sessions?edition=${editionId}&locale=en`);
    expect(feed.status).toBe(503);
    const members = await srcOwner.query("SELECT 1 FROM members WHERE organization_id = $1", [
      acme,
    ]);
    expect(members.rows).toEqual([]);
    expect((await op("POST", `/v1/instance/organizations/${acme}/resume`)).status).toBe(409);
    expect((await op("POST", `/v1/instance/organizations/${acme}/exports`)).status).toBe(409);
  });

  it("removes every row, file and orphaned account, and leaves the other organization", async () => {
    await runTask(src, "organizations.delete", { orgId: acme });
    // Running it again (a retry after a crash) does nothing more.
    await runTask(src, "organizations.delete", { orgId: acme });
    const c = await srcOwner.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('odeon.org_id', $1, true)", [acme]);
      for (const t of (await readCatalog(c)).keys()) {
        const r = await c.query(`SELECT count(*)::int AS n FROM public."${t}" WHERE org_id = $1`, [
          acme,
        ]);
        expect(r.rows[0].n, t).toBe(0);
      }
      await c.query("COMMIT");
    } finally {
      c.release();
    }
    expect(await srcStorage.list(`${acme}/`)).toEqual([]);
    expect(await srcStorage.list(`map-tiles/${acme}/`)).toEqual([]);
    expect(
      (await srcOwner.query("SELECT 1 FROM organizations WHERE id = $1", [acme])).rows,
    ).toEqual([]);
    const users = (await srcOwner.query("SELECT email FROM users ORDER BY email")).rows.map(
      (r) => r.email,
    );
    expect(users).not.toContain("editor@acme.test");
    expect(users).not.toContain("owner@acme.test");
    expect(users).toContain("admin@operator.test");
    expect(await orgRows(srcOwner, other)).toEqual(otherBefore);
    expect((await srcStorage.list(`${other}/`)).map((f) => f.key)).toEqual([`${other}/secret.txt`]);

    const d = await op<{ status: string; exportId: string; requestedBy: string }>(
      "GET",
      `/v1/instance/organizations/${acme}/deletion`,
    );
    expect(d.body).toMatchObject({ status: "done", exportId, requestedBy: "token:console" });
    expect((await op("GET", `/v1/instance/organizations/${acme}`)).status).toBe(404);
    // The export it was made with can still be downloaded until it expires.
    const e = await srcOwner.query("SELECT storage_key FROM organization_exports WHERE id = $1", [
      exportId,
    ]);
    expect(await srcStorage.head(e.rows[0].storage_key)).not.toBeNull();
  });

  it("sends the apps of its events where it moved, once the operator says where", async () => {
    const path = `/v1/instance/organizations/${acme}/deletion/moved-to`;
    const feed = `/v1/feeds/sessions?edition=${editionId}&locale=en`;
    // Nowhere yet: what any unknown edition gets.
    expect((await src.request(feed)).status).toBe(404);
    expect((await op("PUT", path, { movedTo: "http://new.example" })).status).toBe(400);
    expect((await op("PUT", path, { movedTo: "https://new.example/x?y=1" })).status).toBe(400);
    const set = await op<{ movedTo: string; events: number; movedUntil: string }>("PUT", path, {
      movedTo: "https://new.example/odeon/",
    });
    expect(set.status).toBe(200);
    expect(set.body).toMatchObject({ movedTo: "https://new.example/odeon", events: 1 });
    expect(Date.parse(set.body.movedUntil)).toBeGreaterThan(Date.now() + 700 * 86_400_000);

    const moved = async (url: string, init?: RequestInit) => {
      const r = await src.request(url, init);
      const body = (await r.json()) as { error: { code: string; apiUrl: string } };
      return { status: r.status, location: r.headers.get("location"), body };
    };
    // A feed by its edition, the pointer by the event, a device call by the header.
    expect(await moved(feed)).toEqual({
      status: 308,
      location: `https://new.example/odeon${feed}`,
      body: { error: { code: "event_moved", apiUrl: "https://new.example/odeon" } },
    });
    const pointer = `/v1/snapshots/current?event=${eventId}&locale=en&surface=app`;
    expect((await moved(pointer)).location).toBe(`https://new.example/odeon${pointer}`);
    const device = await moved(`/v1/devices/${randomUUID()}`, {
      headers: { "x-odeon-event": eventId },
    });
    expect(device.status).toBe(308);
    // Another organization's event, and a route no app calls, are not touched.
    expect((await src.request(`/v1/snapshots/current?event=${otherEventId}`)).status).not.toBe(308);
    expect((await src.request(`/v1/app-identity?event=${eventId}`)).status).not.toBe(308);

    const d = await op<{ movedTo: string | null }>(
      "GET",
      `/v1/instance/organizations/${acme}/deletion`,
    );
    expect(d.body.movedTo).toBe("https://new.example/odeon");
    expect((await op("PUT", path, { movedTo: null })).body).toMatchObject({ movedTo: null });
    expect((await src.request(feed)).status).toBe(404);
    expect(
      (
        await op("PUT", `/v1/instance/organizations/${randomUUID()}/deletion/moved-to`, {
          movedTo: null,
        })
      ).status,
    ).toBe(404);
  });
});

describe("on an install whose owner does not bypass row-level security", () => {
  it("exports and deletes the imported organization", async () => {
    const dstToken = await issueToken(dstOwner);
    const e = await call<{ id: string }>(
      dst,
      "POST",
      `/v1/instance/organizations/${acme}/exports`,
      {
        token: dstToken,
      },
    );
    expect(e.status).toBe(202);
    await runTask(dst, "organizations.export", { exportId: e.body.id });
    const r = await call(dst, "DELETE", `/v1/instance/organizations/${acme}`, {
      token: dstToken,
      body: { confirmSlug: "acme", exportId: e.body.id },
    });
    expect(r.status).toBe(202);
    await runTask(dst, "organizations.delete", { orgId: acme });
    const rows = await orgRows(dstOwner, acme);
    expect([...rows].filter(([, v]) => v.length > 0).map(([t]) => t)).toEqual([]);
    expect(await dstStorage.list(`${acme}/`)).toEqual([]);
    // Every member was in no other organization of this install, and none is an instance admin.
    const left = (await dstOwner.query("SELECT email FROM users ORDER BY email")).rows;
    expect(left.map((u) => u.email)).toEqual([]);
  });
});

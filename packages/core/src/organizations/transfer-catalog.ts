/**
 * What an organization export carries, read from the database's catalog. Every table
 * of the `public` schema with an `org_id` column is a tenant table and goes into the
 * archive unless it is excluded below, with all its columns but the feed position (`xid` and the
 * `seq` beside it), which belongs to the cluster that wrote the row. A new tenant table is
 * therefore exported without anyone listing it. What cannot follow it is a reference out of the
 * organization's rows: `checkCoverage` reports every foreign key, or column that holds a user id,
 * that leaves the tenant tables without a rule here, and the export refuses to run while there is
 * one (`packages/core/test/transfer-catalog.test.ts` fails on the same).
 *
 * The same catalog orders the import (parents before children) and the deletion (children
 * first), and names the later references: the columns of a table's foreign key to itself, and
 * those of `LATER_REFERENCES`, which the import fills after every row is in.
 */

/** Anything with pg's `query`. */
export interface Queryable {
  query<R = Record<string, unknown>>(text: string, values?: unknown[]): Promise<{ rows: R[] }>;
}

/** Tenant tables the archive leaves out, and why. */
export const EXCLUDED_TABLES: Readonly<Record<string, string>> = {
  push_credentials:
    "sealed with this install's key, which another install cannot open: listed in the manifest's secretsToReenter, to be entered again",
  app_store_credentials:
    "sealed with this install's key, which another install cannot open: listed in the manifest's secretsToReenter, to be entered again",
  payment_account_credentials:
    "sealed with this install's key, which another install cannot open: listed in the manifest's secretsToReenter, to be entered again",
  edition_signing_private_keys:
    "an edition's private ticket-signing key, sealed with this install's key: the other install makes the edition a new key with the next kid when it next sells, and the public keys (edition_signing_keys) keep the tickets sold here verifiable",
  mcp_confirmations: "single-use MCP confirmation tokens that expire within minutes",
  form_challenges: "proof-of-work challenges of forms that expire within minutes",
  checkin_pairings:
    "single-use pairing codes of check-in devices that expire within minutes, or within two days when sent as a link",
  device_checkouts:
    "the claim codes of checkouts app installs opened in the last days: the orders made with them are already tied to their installs (device_orders)",
  device_email_codes:
    "single-use codes mailed to verify an app install's address, kept as HMACs keyed with this install's secret, that expire within minutes",
  stat_visitors:
    "the website's visitors of today and yesterday as hashes salted with this install's key, which match no visitor on another install",
  app_link_taps:
    "taps on an app link's App Store button of the last hour, as hashes keyed with this install's key, which match no install on another one",
  organization_limits:
    "the operator's terms on this install; the operator of the other install sets its own",
  event_products:
    "the operator's terms on this install, as organization_limits; the operator of the other install sets its own",
};

/** Instance-level tables (no `org_id`) that hold things of an organization, and what happens to them. */
export const INSTANCE_TABLES: Readonly<Record<string, string>> = {
  organizations:
    "the organization row is in organization.json, without the operator's MCP switch (mcp_enabled, mcp_scopes) and white-label switch (white_label): the other install's operator sets its own, as for organization_limits",
  members: "the organization's members are in organization.json, support access memberships aside",
  users:
    "the members' and inviters' accounts (id, name, email, email_verified, image, admin_locale, dates) are in organization.json; the import matches them by email",
  invitations: "open invitations are in organization.json",
  accounts: "left out: email-code sign-in needs no account row",
  auth_sessions: "left out: everyone signs in again on the other install",
  verifications: "left out: pending sign-in codes",
  instance_admins: "left out: the other install has its own operator",
  operator_tokens: "left out: the other install has its own operator",
  operator_requests: "left out",
  rate_limits: "left out: this install's sign-in counts, as hashes keyed with its secret",
  instance_settings: "left out; the feed epoch is recorded in the manifest",
  client_capabilities:
    "the capability sets the organization's layout snapshots name are in organization.json; the import adds the missing ones",
  oauth_clients:
    "left out: MCP and API clients register and authorize again with the other install, whose tokens they need",
  oauth_resources: "left out",
  oauth_client_resources: "left out",
  oauth_refresh_tokens: "left out",
  oauth_access_tokens: "left out",
  oauth_consents: "left out",
  oauth_client_assertions: "left out",
  build_agents:
    "left out: the operator's build machines; builds lose their agent, and unfinished ones are cancelled on import",
  build_rollouts: "left out: the operator's rollouts; builds lose their rollout",
  organization_exports: "left out: this install's own record",
  organization_deletions: "left out: this install's own record",
  moved_events:
    "left out: where this install sends the apps of organizations it deleted; the import removes the imported organization's",
  site_retired_labels:
    "left out: the platform labels this install keeps from being given to another event; the import's events get labels of the other install",
  odeon_migrations: "left out; the head and checksums are in the manifest",
};

/** Columns that hold a user id without a foreign key (they keep the id after the user is gone). */
export const USER_ID_COLUMNS_WITHOUT_FK: Readonly<Record<string, readonly string[]>> = {
  audit_log: ["actor_user_id"],
  site_versions: ["created_by"],
  app_versions: ["created_by"],
};

/**
 * Nullable foreign keys that point back up the tree (a parent naming one of its children), which
 * the order of tables ignores: the import fills them after every row is in. Deleting the child
 * empties them (`ON DELETE SET NULL`), so the deletion needs nothing more.
 */
export const LATER_REFERENCES: Readonly<Record<string, readonly string[]>> = {
  events: ["current_edition_id"],
};

/**
 * References of a table to itself that a check keeps from being empty on the rows that hold them
 * (a booking is a ticket with `booked_with` and no order line). They are never cleared: their
 * foreign key is deferrable, so the import puts them in with the row, and the deletion removes
 * the rows that hold one before the rows they point at. Such a row is never pointed at itself.
 */
export const BOUND_SELF_REFERENCES: Readonly<Record<string, readonly string[]>> = {
  tickets: ["booked_with"],
};

/**
 * The nullable columns of `t`'s foreign keys to itself: `cleared` are emptied while rows go in or
 * out, `bound` are its `BOUND_SELF_REFERENCES`.
 */
export function selfReferences(t: CatalogTable): { cleared: string[]; bound: string[] } {
  const bound = BOUND_SELF_REFERENCES[t.name] ?? [];
  const self = t.foreignKeys
    .filter((f) => f.refTable === t.name)
    .flatMap((f) => f.columns)
    .filter((c) => c !== "org_id" && t.columns.find((x) => x.name === c)?.nullable);
  return {
    cleared: [...new Set(self.filter((c) => !bound.includes(c)))],
    bound: [...new Set(self.filter((c) => bound.includes(c)))],
  };
}

/** The columns of `t` filled after every row is in: its references to itself and later ones. */
function laterColumns(t: CatalogTable): string[] {
  return [...new Set([...selfReferences(t).cleared, ...(LATER_REFERENCES[t.name] ?? [])])];
}

/** Foreign keys to instance tables that are not exported, emptied in the archive. */
export const CLEARED_REFERENCES: Readonly<Record<string, readonly string[]>> = {
  builds: ["agent_id", "rollout_id"],
};

/** A column whose name says it holds a user id. */
const USERISH = /(^|_)(user_id|created_by|updated_by|requested_by|deleted_by|actor_user_id)$/;

export interface CatalogColumn {
  name: string;
  type: string;
  nullable: boolean;
  generated: boolean;
}

export interface CatalogForeignKey {
  name: string;
  columns: string[];
  refTable: string;
  refColumns: string[];
}

export interface CatalogTable {
  name: string;
  columns: CatalogColumn[];
  foreignKeys: CatalogForeignKey[];
  /** The primary key's columns; empty for a table without one. */
  primaryKey: string[];
  /** True for a table with feed columns: `xid` (xid8) and `seq`. */
  feed: boolean;
}

export interface TransferPlan {
  /** Every tenant table, by name. */
  tenant: Map<string, CatalogTable>;
  /** Exported tables, parents before children. */
  order: string[];
  /** Per exported table, the columns the archive carries (not `xid` or a feed `seq`). */
  columns: Map<string, string[]>;
  /**
   * Per table, the columns filled after every row is in: its nullable foreign keys to itself and
   * its `LATER_REFERENCES`.
   */
  laterRefs: Map<string, string[]>;
  /** Per exported table, the columns that hold a user id: `fk` ones are emptied for unknown users. */
  userColumns: Map<string, { column: string; fk: boolean }[]>;
  /** Per exported table, columns emptied in the archive (references to instance tables). */
  cleared: Map<string, string[]>;
}

/** Reads the tenant tables from the catalog of the connected database. */
export async function readCatalog(db: Queryable): Promise<Map<string, CatalogTable>> {
  const cols = await db.query<{
    table: string;
    name: string;
    type: string;
    nullable: boolean;
    generated: boolean;
  }>(`SELECT c.relname AS table, a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type,
        NOT a.attnotnull AS nullable, a.attgenerated <> '' AS generated
      FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
      WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
        AND EXISTS (SELECT 1 FROM pg_catalog.pg_attribute o WHERE o.attrelid = c.oid
          AND o.attname = 'org_id' AND NOT o.attisdropped)
      ORDER BY c.relname, a.attnum`);
  const fks = await db.query<{
    table: string;
    name: string;
    columns: string[];
    ref_table: string;
    ref_columns: string[];
  }>(`SELECT c.relname AS table, k.conname AS name,
        ARRAY(SELECT a.attname::text FROM unnest(k.conkey) WITH ORDINALITY u(n, i)
          JOIN pg_catalog.pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = u.n ORDER BY u.i)
          AS columns,
        r.relname AS ref_table,
        ARRAY(SELECT a.attname::text FROM unnest(k.confkey) WITH ORDINALITY u(n, i)
          JOIN pg_catalog.pg_attribute a ON a.attrelid = k.confrelid AND a.attnum = u.n ORDER BY u.i)
          AS ref_columns
      FROM pg_catalog.pg_constraint k
      JOIN pg_catalog.pg_class c ON c.oid = k.conrelid
      JOIN pg_catalog.pg_class r ON r.oid = k.confrelid
      WHERE k.contype = 'f' AND c.relnamespace = 'public'::regnamespace
      ORDER BY c.relname, k.conname`);
  const pks = await db.query<{ table: string; columns: string[] }>(`SELECT c.relname AS table,
        ARRAY(SELECT a.attname::text FROM unnest(k.conkey) WITH ORDINALITY u(n, i)
          JOIN pg_catalog.pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = u.n ORDER BY u.i)
          AS columns
      FROM pg_catalog.pg_constraint k JOIN pg_catalog.pg_class c ON c.oid = k.conrelid
      WHERE k.contype = 'p' AND c.relnamespace = 'public'::regnamespace`);
  const pkOf = new Map(pks.rows.map((r) => [r.table, r.columns]));
  const out = new Map<string, CatalogTable>();
  for (const c of cols.rows) {
    let t = out.get(c.table);
    if (!t) {
      t = {
        name: c.table,
        columns: [],
        foreignKeys: [],
        primaryKey: pkOf.get(c.table) ?? [],
        feed: false,
      };
      out.set(c.table, t);
    }
    t.columns.push({ name: c.name, type: c.type, nullable: c.nullable, generated: c.generated });
    if (c.name === "xid" && c.type === "xid8") t.feed = true;
  }
  for (const k of fks.rows) {
    out.get(k.table)?.foreignKeys.push({
      name: k.name,
      columns: k.columns,
      refTable: k.ref_table,
      refColumns: k.ref_columns,
    });
  }
  return out;
}

/** True for a column the archive leaves out: the feed position, which belongs to the cluster. */
export function isFeedPosition(t: CatalogTable, column: string): boolean {
  return t.feed && (column === "xid" || column === "seq");
}

/**
 * Everything about the catalog the export cannot carry faithfully, as sentences. Empty when every
 * tenant table and every reference out of one is covered.
 */
export function checkCoverage(tenant: Map<string, CatalogTable>): string[] {
  const problems: string[] = [];
  for (const name of Object.keys(EXCLUDED_TABLES)) {
    if (!tenant.has(name)) problems.push(`excluded table ${name} is not a tenant table`);
  }
  for (const [name, cols] of Object.entries(USER_ID_COLUMNS_WITHOUT_FK)) {
    const t = tenant.get(name);
    for (const c of cols) {
      if (!t?.columns.some((x) => x.name === c)) problems.push(`user column ${name}.${c} is gone`);
    }
  }
  for (const [name, cols] of Object.entries(LATER_REFERENCES)) {
    const t = tenant.get(name);
    for (const c of cols) {
      const col = t?.columns.find((x) => x.name === c);
      if (!col) problems.push(`later reference ${name}.${c} is gone`);
      else if (!col.nullable) problems.push(`later reference ${name}.${c} is not nullable`);
    }
  }
  for (const [name, cols] of Object.entries(BOUND_SELF_REFERENCES)) {
    const t = tenant.get(name);
    for (const c of cols) {
      if (!t?.foreignKeys.some((f) => f.refTable === name && f.columns.includes(c)))
        problems.push(`bound self-reference ${name}.${c} is not a foreign key to its own table`);
    }
  }
  for (const [name, cols] of Object.entries(CLEARED_REFERENCES)) {
    const t = tenant.get(name);
    for (const c of cols) {
      const col = t?.columns.find((x) => x.name === c);
      if (!col) problems.push(`cleared column ${name}.${c} is gone`);
      else if (!col.nullable) problems.push(`cleared column ${name}.${c} is not nullable`);
    }
  }
  for (const t of tenant.values()) {
    if (Object.hasOwn(EXCLUDED_TABLES, t.name)) continue;
    for (const c of t.columns) {
      if (c.generated) problems.push(`${t.name}.${c.name} is a generated column`);
    }
    for (const fk of t.foreignKeys) {
      const ref = fk.refTable;
      if (tenant.has(ref)) {
        if (Object.hasOwn(EXCLUDED_TABLES, ref)) {
          problems.push(`${t.name} (${fk.name}) references ${ref}, which is not exported`);
        }
        if (ref === t.name) {
          if (t.primaryKey.length === 0) {
            problems.push(`${t.name} references its own table but has no primary key`);
          }
          const free = fk.columns.filter((c) => c !== "org_id");
          const nullable = free.filter((c) => t.columns.find((x) => x.name === c)?.nullable);
          if (nullable.length === 0) {
            problems.push(
              `${t.name} (${fk.name}) references its own table through no nullable column`,
            );
          }
        }
        continue;
      }
      if (ref === "organizations" && fk.columns.length === 1 && fk.columns[0] === "org_id")
        continue;
      if (ref === "users" && fk.columns.length === 1) {
        const col = t.columns.find((x) => x.name === fk.columns[0]);
        if (!col?.nullable) {
          problems.push(`${t.name}.${fk.columns[0]} references users but is not nullable`);
        }
        continue;
      }
      if (
        fk.columns.length === 1 &&
        (CLEARED_REFERENCES[t.name] ?? []).includes(fk.columns[0]!) &&
        Object.hasOwn(INSTANCE_TABLES, ref)
      ) {
        continue;
      }
      problems.push(
        `${t.name} (${fk.name}) references the instance table ${ref}: decide what the export does with it (CLEARED_REFERENCES or INSTANCE_TABLES)`,
      );
    }
    const fkUser = new Set(
      t.foreignKeys.filter((f) => f.refTable === "users").flatMap((f) => f.columns),
    );
    for (const c of t.columns) {
      if (!USERISH.test(c.name) || fkUser.has(c.name)) continue;
      if ((USER_ID_COLUMNS_WITHOUT_FK[t.name] ?? []).includes(c.name)) continue;
      problems.push(
        `${t.name}.${c.name} looks like a user id without a foreign key: list it in USER_ID_COLUMNS_WITHOUT_FK`,
      );
    }
  }
  return problems;
}

/**
 * Tables parents before children (foreign keys to the same table and `LATER_REFERENCES` aside).
 * Throws on a cycle.
 */
export function parentsFirst(tenant: Map<string, CatalogTable>, names: Set<string>): string[] {
  const order: string[] = [];
  const state = new Map<string, "visiting" | "done">();
  const visit = (name: string, path: string[]) => {
    const s = state.get(name);
    if (s === "done") return;
    if (s === "visiting")
      throw new Error(`foreign keys form a cycle: ${[...path, name].join(" -> ")}`);
    state.set(name, "visiting");
    const t = tenant.get(name)!;
    const later = LATER_REFERENCES[name] ?? [];
    const parents = [
      ...new Set(
        t.foreignKeys
          .filter((f) => !f.columns.some((c) => later.includes(c)))
          .map((f) => f.refTable),
      ),
    ]
      .filter((r) => r !== name && names.has(r))
      .sort();
    for (const p of parents) visit(p, [...path, name]);
    state.set(name, "done");
    order.push(name);
  };
  for (const n of [...names].sort()) visit(n, []);
  return order;
}

/** The exported tables, parents before children, and the per-table rules. Throws on a cycle. */
export function transferPlan(tenant: Map<string, CatalogTable>): TransferPlan {
  const exported = [...tenant.values()]
    .filter((t) => !Object.hasOwn(EXCLUDED_TABLES, t.name))
    .sort((a, b) => (a.name < b.name ? -1 : 1));
  const order = parentsFirst(tenant, new Set(exported.map((t) => t.name)));

  const columns = new Map<string, string[]>();
  const laterRefs = new Map<string, string[]>();
  const userColumns = new Map<string, { column: string; fk: boolean }[]>();
  const cleared = new Map<string, string[]>();
  for (const t of tenant.values()) {
    const later = laterColumns(t);
    if (later.length > 0) laterRefs.set(t.name, later);
  }
  for (const t of exported) {
    columns.set(
      t.name,
      t.columns.filter((c) => !c.generated && !isFeedPosition(t, c.name)).map((c) => c.name),
    );
    const users = [
      ...t.foreignKeys
        .filter((f) => f.refTable === "users" && f.columns.length === 1)
        .map((f) => ({ column: f.columns[0]!, fk: true })),
      ...(USER_ID_COLUMNS_WITHOUT_FK[t.name] ?? []).map((c) => ({ column: c, fk: false })),
    ];
    if (users.length > 0) userColumns.set(t.name, users);
    const c = CLEARED_REFERENCES[t.name];
    if (c) cleared.set(t.name, [...c]);
  }
  return { tenant, order, columns, laterRefs, userColumns, cleared };
}

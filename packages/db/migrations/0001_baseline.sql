-- The schema of an install, in one file.
--
-- Conventions:
-- - Tenant tables carry org_id, with row-level security enabled and forced and the org_isolation
--   policy: their rows are visible and writable only inside withOrg for their
--   organization. Instance-level tables (identity, settings) have no org_id and no RLS.
-- - Foreign keys between tenant tables include org_id, so a row can never point at another
--   organization's row (foreign key checks are not subject to RLS). Where the referencing row has
--   its owner's id (event_id, edition_id) they include that too, so a session can only name a place
--   or category of its own event. Sessions and the entries that put a participant, an activity, a
--   place or a partner in an edition also carry the edition's event_id, with the foreign key (org_id,
--   event_id, edition_id) to editions, so they name event-owned rows of the same event only.
-- - Translatable columns hold {locale: value} jsonb objects; an empty object means "not set".
-- - Every row that is a stored document carries schema_version. It is 1 everywhere.
-- - No length limits on text: the schema layer enforces the 64 KB limit (TEXT_MAX_BYTES).

-- ---------------------------------------------------------------------------
-- App role
-- ---------------------------------------------------------------------------

-- The server connects as a login role that is a member of odeon_app. odeon_app owns nothing, has no
-- BYPASSRLS and only gets data privileges, so row-level security always applies to it.
-- The migrate step runs as the owner role. It also creates the login role itself (ensureAppRole in
-- src/roles.ts), because its name and password come from the install's config.

-- Roles are per cluster, so odeon_app may already exist from another install's database on the same
-- cluster, possibly being created at this very moment.
DO $$
BEGIN
  CREATE ROLE odeon_app NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
EXCEPTION
  WHEN duplicate_object OR unique_violation THEN NULL;
END
$$;

GRANT USAGE ON SCHEMA public TO odeon_app;

-- Every table and sequence the owner creates from here on is usable by the app role.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO odeon_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO odeon_app;

-- The runner creates odeon_migrations before it runs this file. The server reads it for /readyz.
GRANT SELECT ON odeon_migrations TO odeon_app;

-- ---------------------------------------------------------------------------
-- Identity
-- ---------------------------------------------------------------------------

-- Better Auth tables for the email OTP and organization plugins. Generated with Better Auth's
-- getMigrations for the options in apps/server/src/auth.ts, then reformatted. Column names are
-- snake_case through Better Auth's field mapping, and the login session table is auth_sessions so
-- it is never confused with the event sessions table.
--
-- These are instance-level identity tables, not tenant tables: Better Auth reads them across
-- organizations (a user's memberships, invitations), so they carry no org_id and no RLS.
-- organizations.id is the org_id every tenant table points at.

-- users.admin_locale is Better Auth's user `additionalFields` `adminLocale`: the admin language
-- per user, separate from the event's content locales. A BCP 47 tag, or null when the user has
-- not chosen one: the admin then follows the browser.

CREATE TABLE users (
  id text PRIMARY KEY,
  name text NOT NULL,
  email text NOT NULL UNIQUE,
  email_verified boolean NOT NULL,
  image text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  admin_locale text
);

CREATE TABLE auth_sessions (
  id text PRIMARY KEY,
  expires_at timestamptz NOT NULL,
  token text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL,
  ip_address text,
  user_agent text,
  user_id text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  active_organization_id text
);
CREATE INDEX auth_sessions_user_id_idx ON auth_sessions (user_id);

CREATE TABLE accounts (
  id text PRIMARY KEY,
  account_id text NOT NULL,
  provider_id text NOT NULL,
  user_id text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  access_token text,
  refresh_token text,
  id_token text,
  access_token_expires_at timestamptz,
  refresh_token_expires_at timestamptz,
  scope text,
  password text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL
);
CREATE INDEX accounts_user_id_idx ON accounts (user_id);

CREATE TABLE verifications (
  id text PRIMARY KEY,
  identifier text NOT NULL,
  value text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX verifications_identifier_idx ON verifications (identifier);

-- organizations.suspended_at and suspended_reason are ours, not Better Auth's: set while
-- the operator has suspended the organization, which is dark on every public surface then.
-- deleting_at, also ours, is set when the operator deletes it: suspended_at is set with
-- it, so it is dark the same way, its memberships are gone, and a job removes its rows.
-- feed_epoch is the organization's own floor under the install's feed epoch: an
-- organization imported from another install starts above every epoch that install issued, so
-- cursors its apps hold from there read from the start once. mcp_enabled and mcp_scopes, ours too
--, are the operator's switch for MCP and API clients of this
-- organization under the install's: null follows the install's `mcp.organizations` default, and
-- the scopes (null: the install's) narrow the install's list. white_label, ours as well, is the
-- operator's switch that takes the "Built with openodeon" attribution off the organization's
-- website, ticket pages and ticket mails; it applies while the install holds a commercial license
-- (ODEON_LICENSE) that gives white_label. Better Auth reads none of them.
CREATE TABLE organizations (
  id text PRIMARY KEY,
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  logo text,
  created_at timestamptz NOT NULL,
  metadata text,
  suspended_at timestamptz,
  suspended_reason text CHECK (length(suspended_reason) <= 500),
  deleting_at timestamptz,
  feed_epoch bigint NOT NULL DEFAULT 0 CHECK (feed_epoch >= 0),
  mcp_enabled boolean,
  mcp_scopes text[] CHECK (cardinality(mcp_scopes) <= 64),
  white_label boolean NOT NULL DEFAULT false,
  CHECK (deleting_at IS NULL OR suspended_at IS NOT NULL)
);

-- support_expires_at is ours: set on a support access membership the operator
-- granted to a staff address, with the role `support`, and the instant it ends. Requests check it,
-- so an expired one grants nothing even before the cleanup job removes it. Such a membership does
-- not count toward the members limit. Better Auth returns it as `supportExpiresAt`, read-only.
-- A user is a member of an organization once, so has one role there: the unique constraint, whose
-- index also serves lookups by organization.
CREATE TABLE members (
  id text PRIMARY KEY,
  organization_id text NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  role text NOT NULL,
  created_at timestamptz NOT NULL,
  support_expires_at timestamptz,
  UNIQUE (organization_id, user_id),
  CHECK ((support_expires_at IS NULL) = (role <> 'support'))
);
CREATE INDEX members_user_id_idx ON members (user_id);

CREATE TABLE invitations (
  id text PRIMARY KEY,
  organization_id text NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  email text NOT NULL,
  role text,
  status text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Null for an invitation the operator made: an operator token or the CLI is no user.
  -- Better Auth's accept and list endpoints do not read this column, so they work without it.
  inviter_id text REFERENCES users (id) ON DELETE CASCADE
);
CREATE INDEX invitations_organization_id_idx ON invitations (organization_id);
CREATE INDEX invitations_email_idx ON invitations (email);

-- Instance admins: users who run the whole install rather than one organization. Only they may
-- create organizations (allowUserToCreateOrganization in apps/server/src/auth.ts) and call the
-- operator API with a session. `odeon init` adds the first one (the operator of
-- `--operator-email`, else the first owner); `odeon admin add|remove` manages them.
-- Instance-level, so no org_id and no RLS.
--
-- A separate table rather than a role column on users: users belongs to Better Auth, and its admin
-- plugin would bring a whole set of columns and endpoints we do not use.

CREATE TABLE instance_admins (
  user_id text PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- The server only reads this table. Instance admins are added with owner rights (odeon), never
-- through the API, so a server bug cannot make someone an instance admin.
REVOKE INSERT, UPDATE, DELETE ON instance_admins FROM odeon_app;

-- Operator tokens: the machine credential of the operator API (/v1/instance), for a
-- console that manages the install's organizations. `odeon operator token create` issues one with
-- owner rights and shows it once (`odeon_op_` and 43 characters); `token_hash` is its sha256. The
-- server reads them and records when each was last used, nothing more, so a server bug can neither
-- issue nor revive one. Revoked, never deleted: the audit log names them.
CREATE TABLE operator_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (name ~ '^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}$'),
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
REVOKE INSERT, UPDATE, DELETE ON operator_tokens FROM odeon_app;
GRANT UPDATE (last_used_at) ON operator_tokens TO odeon_app;

-- Idempotency keys of the operator API: a mutating call with `Idempotency-Key` stores its
-- answer here, and a repeat by the same caller with the same key gets that answer back. `status`
-- is null while the first call runs. `actor` is `token:<id>` or `user:<id>`. Kept a day.
CREATE TABLE operator_requests (
  actor text NOT NULL,
  key text NOT NULL CHECK (key ~ '^[A-Za-z0-9._:-]{1,200}$'),
  method text NOT NULL,
  path text NOT NULL,
  status integer,
  body jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (actor, key)
);

-- Rate limits of sign-in and of /api/auth, shared by every server process: one row per
-- key and fixed window, counted by one INSERT ... ON CONFLICT DO UPDATE per hit. `key` is an
-- HMAC-SHA256 (hex) under a key derived from the server's secret of what is counted (an email
-- address, a client address, Better Auth's address and path), never the value itself.
-- `rate_limits.cleanup` removes rows past expires_at. Instance-level: it belongs to no
-- organization, so no org_id and no RLS. The server role reads, writes and deletes it (default
-- privileges): it counts every hit and its cleanup job removes the rows, and a row holds only a
-- hash and a count.
CREATE TABLE rate_limits (
  key text PRIMARY KEY CHECK (key ~ '^[0-9a-f]{64}$'),
  window_start timestamptz NOT NULL,
  count integer NOT NULL CHECK (count > 0),
  expires_at timestamptz NOT NULL CHECK (expires_at > window_start)
);
CREATE INDEX rate_limits_expires_idx ON rate_limits (expires_at);

-- Exports of one organization: its rows, the accounts it needs and its files, as one
-- archive another install can import (`odeon org import`). The `organizations.export` job writes
-- the archive through the file driver under `exports/<organization id>/<id>.tar`, outside the
-- organization's own files and limits, and `organizations.exports_cleanup` removes it at
-- expires_at. Instance-level, with no foreign key to the organization: an export outlives the
-- organization it was made of, since deleting one needs one (organization_deletions).
-- requested_by is `token:<name>`, `user:<id>` or `odeon`.
CREATE TABLE organization_exports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id text NOT NULL,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'done', 'failed', 'expired')),
  done integer NOT NULL DEFAULT 0 CHECK (done >= 0),
  total integer CHECK (total >= 0),
  bytes bigint CHECK (bytes >= 0),
  sha256 text CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  storage_key text,
  error text CHECK (error ~ '^[a-z][a-z0-9_.]*$'),
  requested_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz,
  expires_at timestamptz NOT NULL,
  CHECK (status <> 'done' OR (bytes IS NOT NULL AND sha256 IS NOT NULL AND storage_key IS NOT NULL))
);
CREATE INDEX organization_exports_org_idx ON organization_exports (organization_id, created_at DESC);
CREATE INDEX organization_exports_expiry_idx ON organization_exports (expires_at)
  WHERE status IN ('done', 'failed');

-- Deletions of organizations: the record that survives the organization, whose own
-- audit log goes with it. Written when the operator deletes one (the export it named, who and
-- when) and completed by the `organizations.delete` job, which removes the organization's rows,
-- files, memberships and the organization itself in steps it can resume. member_user_ids are the
-- users who were members when it began: those left in no organization are removed at the end,
-- instance admins aside. The server adds and updates these rows, never removes them.
CREATE TABLE organization_deletions (
  organization_id text PRIMARY KEY,
  slug text NOT NULL,
  name text NOT NULL,
  export_id uuid NOT NULL REFERENCES organization_exports (id),
  requested_by text NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  member_user_ids text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'done')),
  step text NOT NULL DEFAULT 'rows' CHECK (step IN ('rows', 'files', 'identity', 'done')),
  rows_deleted bigint NOT NULL DEFAULT 0 CHECK (rows_deleted >= 0),
  files_deleted integer NOT NULL DEFAULT 0 CHECK (files_deleted >= 0),
  users_deleted integer NOT NULL DEFAULT 0 CHECK (users_deleted >= 0),
  finished_at timestamptz,
  -- Where the organization's apps went: the API address on the install that imported
  -- it, which the server sends the apps of its events to (`moved_events`) until moved_until.
  -- Null while the operator has not said; set at deletion or later.
  moved_to text CHECK (moved_to ~ '^https?://[^/?#@[:space:]]+(/[^?#[:space:]]*)?$'),
  moved_until timestamptz NOT NULL DEFAULT now() + interval '24 months'
);
REVOKE DELETE, TRUNCATE ON organization_deletions FROM odeon_app;

-- The events of a deleted organization, by id with the ids of their editions, which
-- feed and live requests name instead of the event: while the deletion has `moved_to` and
-- `moved_until` has not passed, a request of an app for one of them is answered `308` to the
-- same path on `moved_to`. Written when the deletion is requested, before the rows go; removed
-- by `organizations.moved_cleanup` after moved_until, and by an import of the organization into
-- this install. Instance-level like the deletion it belongs to: no org_id (the export catalog
-- would take a table with one for a tenant table) and no RLS. The server role reads it for every
-- organization's requests, writes it when it deletes one, and its cleanup removes rows.
CREATE TABLE moved_events (
  event_id uuid PRIMARY KEY,
  organization_id text NOT NULL REFERENCES organization_deletions (organization_id),
  edition_ids uuid[] NOT NULL DEFAULT '{}'
);
CREATE INDEX moved_events_org_idx ON moved_events (organization_id);
REVOKE UPDATE, TRUNCATE ON moved_events FROM odeon_app;

-- ---------------------------------------------------------------------------
-- Instance settings
-- ---------------------------------------------------------------------------

-- Settings for the whole install, set by the operator. Not tenant data, so no org_id.

CREATE TABLE instance_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- MCP is off on a new install.
INSERT INTO instance_settings (key, value) VALUES ('mcp.enabled', 'false');

-- `odeon products` sets two keys: `products.default`, the products an event has when the
-- operator set nothing for it (a list of `site` and `app`; absent: both), and
-- `products.contact_url`, the address the admin links to when a product is off for an event (a
-- string; absent: no link).

-- ---------------------------------------------------------------------------
-- Feed positions
-- ---------------------------------------------------------------------------

-- Clients sync by reading a feed: the rows of a scope that changed since their cursor. Every table
-- served as a feed carries the feed columns seq, xid, updated_at and deleted_at, and a touch
-- trigger (odeon_touch_feed_row) that sets them on every insert and update. Rows are soft-deleted:
-- setting deleted_at keeps the row as a tombstone that feeds serve. Feeds read "rows of a scope
-- after the cursor (xid, seq)", so each served table has an index on (scope, xid, seq), the scope
-- being the edition for edition-owned entities, the event for event-owned ones, the organization
-- for media and the collection for collection items. A deleted row can be removed for good: its
-- tombstone then stays in feed_tombstones, at the row's position (see that table).
--
-- status ('draft' or 'published') and published_at (may be in the future) are on every entity that
-- has them. An item becomes public when published_at passes, without a write, so a job must touch
-- those rows to move them up the feed: the partial index on published_at finds them.

-- One sequence for every feed table. A row takes a new value on each insert and update.
CREATE SEQUENCE odeon_feed_seq AS bigint;

-- A sequence value is taken before its transaction commits, so a row can become visible after a
-- row with a higher seq has already been served: "seq > cursor" would skip it. Each row also stores
-- the id of the transaction that last wrote it. A feed only serves rows whose transaction is older
-- than the oldest transaction still running (pg_snapshot_xmin of the reader's snapshot). Those
-- transactions have all ended, so no row can appear behind the cursor later. Rows are ordered by
-- (xid, seq), and the cursor encodes that pair (see packages/core/src/feed.ts).
--
-- updated_at orders upserts in client merges, so it must grow with every write of a row,
-- even when two transactions write it in an order that differs from their start times:
-- clock_timestamp() at write time, and never earlier than the previous value. A tombstone takes the
-- time of the write that deletes the row, so it sorts after every upsert of that row.
CREATE FUNCTION odeon_touch_feed_row() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.seq := nextval('public.odeon_feed_seq');
  NEW.xid := pg_current_xact_id();
  NEW.updated_at := clock_timestamp();
  IF TG_OP = 'UPDATE' AND NEW.updated_at <= OLD.updated_at THEN
    NEW.updated_at := OLD.updated_at + interval '1 microsecond';
  END IF;
  IF NEW.deleted_at IS NOT NULL AND (TG_OP = 'INSERT' OR OLD.deleted_at IS NULL) THEN
    NEW.deleted_at := NEW.updated_at;
  END IF;
  RETURN NEW;
END
$$;

-- ---------------------------------------------------------------------------
-- Events and editions
-- ---------------------------------------------------------------------------

-- Organization > Event > Edition. Deleting an event or edition keeps the row as a tombstone
-- (deleted_at), like the content it owns.

CREATE TABLE events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL REFERENCES organizations (id),
  name jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(name) = 'object'),
  slug text NOT NULL,
  -- Whether the event runs a year-round programme (a venue), set when it is made. A perpetual
  -- event has one edition, without dates; a dated event runs editions with dates.
  perpetual boolean NOT NULL,
  default_locale text NOT NULL,
  enabled_locales text[] NOT NULL,
  schema_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  -- The edition the organizer made current, whatever the dates say (odeon_current_edition); null
  -- picks it by dates. Its foreign key follows the editions table.
  current_edition_id uuid,
  -- What the event calls its activities ("Film", "Films"), both or neither (the API checks).
  activity_name jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(activity_name) = 'object'),
  activity_name_plural jsonb NOT NULL DEFAULT '{}'
    CHECK (jsonb_typeof(activity_name_plural) = 'object'),
  UNIQUE (org_id, id),
  UNIQUE (org_id, slug),
  CHECK (default_locale = ANY (enabled_locales))
);

ALTER TABLE events ENABLE ROW LEVEL SECURITY;
ALTER TABLE events FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON events
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- time_zone is the IANA zone the edition's days and local times are in; day_starts_at is local
-- HH:MM, null means 00:00 (DAY_STARTS_AT_DEFAULT).
CREATE TABLE editions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  name jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(name) = 'object'),
  starts_on date,
  ends_on date,
  time_zone text NOT NULL,
  schema_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  day_starts_at text CHECK (day_starts_at ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  -- The next short id of the edition's ticket types (odeon_assign_short_id): a ticket's signed
  -- secret names it in two bytes.
  next_ticket_type_short_id integer NOT NULL DEFAULT 1
    CHECK (next_ticket_type_short_id BETWEEN 1 AND 65536),
  UNIQUE (org_id, id),
  UNIQUE (org_id, event_id, id),
  FOREIGN KEY (org_id, event_id) REFERENCES events (org_id, id),
  CHECK (ends_on >= starts_on)
);
CREATE INDEX editions_event_id_idx ON editions (event_id);

ALTER TABLE editions ENABLE ROW LEVEL SECURITY;
ALTER TABLE editions FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON editions
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- A pinned edition belongs to the same event; deleting the edition row unpins it.
ALTER TABLE events ADD FOREIGN KEY (org_id, id, current_edition_id)
  REFERENCES editions (org_id, event_id, id) ON DELETE SET NULL (current_edition_id);

-- The instant festival day p_day of a zone starts, for days that start at p_day_starts_at (local
-- HH:MM, null for 00:00): the first instant the zone's clock shows that day and time or later
--. A time inside a skipped hour starts the day when the clocks jump; one inside a
-- repeated hour starts it on its first pass. The same rule as `day_start` of crates/core/src/time.rs
-- and `dayStart` of packages/schema/src/days.ts, held to vectors/days.json by a test.
CREATE FUNCTION odeon_day_start(p_day date, p_time_zone text, p_day_starts_at text)
RETURNS timestamptz
LANGUAGE plpgsql STABLE AS $$
DECLARE
  w timestamp := p_day + coalesce(p_day_starts_at, '00:00')::time;
  offsets interval[];
  found timestamptz;
  lo double precision;
  hi double precision;
  mid double precision;
BEGIN
  -- The zone's offsets a day either side of w, read as UTC.
  SELECT array_agg(DISTINCT (t AT TIME ZONE p_time_zone) - (t AT TIME ZONE 'UTC'))
    INTO offsets
    FROM unnest(ARRAY[w - interval '1 day', w, w + interval '1 day']) x(v),
      LATERAL (SELECT x.v AT TIME ZONE 'UTC' AS t) l;
  -- The instants whose clock shows w; the first of them.
  SELECT min(c) INTO found
    FROM (SELECT (w - o) AT TIME ZONE 'UTC' AS c FROM unnest(offsets) o) cs
    WHERE c AT TIME ZONE p_time_zone = w;
  IF found IS NOT NULL THEN
    RETURN found;
  END IF;
  -- The clocks jump over w: the first second that shows w or later.
  SELECT extract(epoch FROM ((w - max(o)) AT TIME ZONE 'UTC')),
      extract(epoch FROM ((w - min(o)) AT TIME ZONE 'UTC'))
    INTO lo, hi FROM unnest(offsets) o;
  WHILE hi - lo > 1 LOOP
    mid := floor((lo + hi) / 2);
    IF to_timestamp(mid) AT TIME ZONE p_time_zone >= w THEN hi := mid; ELSE lo := mid; END IF;
  END LOOP;
  RETURN to_timestamp(hi);
END
$$;

-- The current edition of an event at p_at: what a snapshot reads, and the time zone of what is
-- counted by day without naming an edition (odeon_event_time_zone, UTC before the event has an
-- edition). The first that applies:
--
-- 1. The edition the organizer pinned (events.current_edition_id), unless it is deleted.
-- 2. Of the editions with both dates that have not ended, the one that starts first. An edition
--    ends when its last festival day does: at day_starts_at on the day after ends_on, in its own
--    time zone (the window of `moment` in crates/core/src/moment.rs), so an overnight
--    last day stays current until the next morning.
-- 3. Of the editions with both dates, the one that ended last.
-- 4. Of the editions without both dates, the one created last.
--
-- An edition without dates never wins over one with dates: after a festival its edition stays
-- current until the next one has dates or the organizer pins it. A venue's one edition has no
-- dates, so it is current by rule 4. Ties go to the edition created first. Both functions run
-- with the caller's rights, so row-level security applies.
CREATE FUNCTION odeon_current_edition(p_event_id uuid, p_at timestamptz DEFAULT now())
RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT coalesce(
    (SELECT ed.id FROM events e JOIN editions ed ON ed.id = e.current_edition_id
      WHERE e.id = p_event_id AND ed.deleted_at IS NULL),
    (SELECT w.id FROM (
        SELECT ed.id, ed.created_at,
          CASE WHEN ed.starts_on IS NOT NULL AND ed.ends_on IS NOT NULL
            THEN odeon_day_start(ed.starts_on, ed.time_zone, NULL) END AS starts,
          CASE WHEN ed.starts_on IS NOT NULL AND ed.ends_on IS NOT NULL
            THEN odeon_day_start(ed.ends_on + 1, ed.time_zone, ed.day_starts_at) END AS ends
        FROM editions ed
        WHERE ed.event_id = p_event_id AND ed.deleted_at IS NULL) w
      ORDER BY CASE WHEN w.ends > p_at THEN 0 WHEN w.ends IS NOT NULL THEN 1 ELSE 2 END,
        CASE WHEN w.ends > p_at THEN w.starts END ASC,
        CASE WHEN w.ends <= p_at THEN w.ends END DESC,
        CASE WHEN w.ends IS NULL THEN w.created_at END DESC,
        w.created_at, w.id
      LIMIT 1))
$$;

CREATE FUNCTION odeon_event_time_zone(p_event_id uuid) RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT coalesce(
    (SELECT ed.time_zone FROM editions ed WHERE ed.id = odeon_current_edition(p_event_id)), 'UTC')
$$;

-- ---------------------------------------------------------------------------
-- Files and media
-- ---------------------------------------------------------------------------

-- Uploaded files. The bytes live in the storage driver (local disk or S3) under `key`; this row
-- is the record of them.

CREATE TABLE files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL REFERENCES organizations (id),
  key text NOT NULL UNIQUE,
  content_type text NOT NULL,
  size bigint NOT NULL CHECK (size >= 0),
  sha256 text NOT NULL,
  -- An image's size in pixels as the server read it from the bytes; null for any other file.
  width integer CHECK (width > 0),
  height integer CHECK (height > 0),
  created_by text REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id)
);
-- Covering: an organization's stored bytes (its storage_bytes usage) are an index-only scan.
CREATE INDEX files_org_id_idx ON files (org_id) INCLUDE (size);

ALTER TABLE files ENABLE ROW LEVEL SECURITY;
ALTER TABLE files FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON files
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- Media: an uploaded file of the organization's library, with its alt text and credit.
CREATE TABLE media (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL REFERENCES organizations (id),
  file_id uuid NOT NULL,
  content_type text NOT NULL,
  size bigint NOT NULL CHECK (size >= 0),
  width integer CHECK (width >= 1),
  height integer CHECK (height >= 1),
  alt jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(alt) = 'object'),
  credit jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(credit) = 'object'),
  schema_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  seq bigint NOT NULL DEFAULT nextval('odeon_feed_seq'),
  xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, file_id) REFERENCES files (org_id, id)
);
CREATE INDEX media_org_xid_idx ON media (org_id, xid, seq);
CREATE INDEX media_file_id_idx ON media (file_id);

ALTER TABLE media ENABLE ROW LEVEL SECURITY;
ALTER TABLE media FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON media
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- ---------------------------------------------------------------------------
-- Festival content
-- ---------------------------------------------------------------------------

-- The festival pack: tags, participants and the lineup, places, categories, sessions,
-- partners, FAQs, articles, pages and custom collections.

-- Tags of an event, grouped by an organizer-chosen kind (a slug).
--
-- Entities reference tags as a uuid[] column (tag_ids), not a join table. tagIds is an ordered
-- list read and served with its row (a participant's are listed before its lineup entry's), so an
-- array keeps it in the row the feed already reads, and a change to it is a write of that row,
-- which the touch trigger already turns into a feed position. A join table would need its own
-- touch trigger and a join on every feed read. The cost is that Postgres cannot check array
-- elements against tags: the API checks that every id is a live tag of the same event, and
-- deleting a tag removes its id from every array (odeon_tag_deleted below). A GIN index on each
-- tag_ids column serves that removal and "items with tag X" filters.
CREATE TABLE tags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(name) = 'object'),
  icon_id uuid,
  position integer NOT NULL,
  schema_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  seq bigint NOT NULL DEFAULT nextval('odeon_feed_seq'),
  xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, event_id) REFERENCES events (org_id, id),
  FOREIGN KEY (org_id, icon_id) REFERENCES media (org_id, id)
);
CREATE INDEX tags_event_xid_idx ON tags (event_id, xid, seq);
CREATE INDEX tags_icon_id_idx ON tags (icon_id) WHERE icon_id IS NOT NULL;

ALTER TABLE tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE tags FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON tags
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- Participants belong to the event; a lineup entry puts one on an edition's lineup. slug is
-- translatable and names the participant's detail page on the website (see Slugs below). A
-- participant, a place and a partner have no publication state of their own: each is public in an
-- edition exactly when its entry there is.
CREATE TABLE participants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('person', 'group')),
  name jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(name) = 'object'),
  bio jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(bio) = 'object'),
  sort_name text,
  member_of_id uuid CHECK (member_of_id <> id),
  image_id uuid,
  links jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(links) = 'object'),
  details jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(details) = 'object'),
  tag_ids uuid[] NOT NULL DEFAULT '{}',
  schema_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  seq bigint NOT NULL DEFAULT nextval('odeon_feed_seq'),
  xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  slug jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(slug) = 'object'),
  UNIQUE (org_id, id),
  UNIQUE (org_id, event_id, id),
  FOREIGN KEY (org_id, event_id) REFERENCES events (org_id, id),
  FOREIGN KEY (org_id, event_id, member_of_id) REFERENCES participants (org_id, event_id, id),
  FOREIGN KEY (org_id, image_id) REFERENCES media (org_id, id)
);
CREATE INDEX participants_event_xid_idx ON participants (event_id, xid, seq);
CREATE INDEX participants_member_of_id_idx ON participants (member_of_id)
  WHERE member_of_id IS NOT NULL;
CREATE INDEX participants_image_id_idx ON participants (image_id) WHERE image_id IS NOT NULL;
CREATE INDEX participants_tag_ids_idx ON participants USING gin (tag_ids);

ALTER TABLE participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE participants FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON participants
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- event_id is not a field of the document: it is the edition's event, stored so the foreign keys
-- can check that the edition and the participant belong to the same event.
--
-- The participants feed of an edition is served from these rows joined to participants, at the
-- lineup entry's position (xid, seq): odeon_participant_changed touches the entries of a
-- participant on every write of it. A feed item's id is the participant's, so a participant is on
-- an edition's lineup at most once (among live entries).
CREATE TABLE lineup_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  edition_id uuid NOT NULL,
  participant_id uuid NOT NULL,
  position integer NOT NULL,
  rank integer CHECK (rank >= 1),
  tag_ids uuid[] NOT NULL DEFAULT '{}',
  status text NOT NULL CHECK (status IN ('draft', 'published')),
  published_at timestamptz,
  schema_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  seq bigint NOT NULL DEFAULT nextval('odeon_feed_seq'),
  xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, event_id, edition_id) REFERENCES editions (org_id, event_id, id),
  FOREIGN KEY (org_id, event_id, participant_id) REFERENCES participants (org_id, event_id, id)
);
CREATE UNIQUE INDEX lineup_entries_edition_participant_key ON lineup_entries (edition_id, participant_id)
  WHERE deleted_at IS NULL;
CREATE INDEX lineup_entries_edition_xid_idx ON lineup_entries (edition_id, xid, seq);
CREATE INDEX lineup_entries_participant_id_idx ON lineup_entries (participant_id);
CREATE INDEX lineup_entries_tag_ids_idx ON lineup_entries USING gin (tag_ids);
CREATE INDEX lineup_entries_scheduled_idx ON lineup_entries (published_at)
  WHERE status = 'published' AND published_at IS NOT NULL;

ALTER TABLE lineup_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE lineup_entries FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON lineup_entries
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- Activity types of an event ("Film", "Concert"): always public, like a category. json_schema is
-- the fields of its activities (the custom collection subset, checked by the API) and roles the
-- ordered [{ key, label }] a participant of one of its activities can have. Deleting a type an
-- activity names is refused by the API (in_use).
CREATE TABLE activity_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  name jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(name) = 'object'),
  name_plural jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(name_plural) = 'object'),
  sessions_name jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(sessions_name) = 'object'),
  json_schema jsonb CHECK (json_schema IS NULL OR jsonb_typeof(json_schema) = 'object'),
  roles jsonb CHECK (roles IS NULL OR jsonb_typeof(roles) = 'array'),
  position integer NOT NULL,
  schema_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  seq bigint NOT NULL DEFAULT nextval('odeon_feed_seq'),
  xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  UNIQUE (org_id, id),
  UNIQUE (org_id, event_id, id),
  FOREIGN KEY (org_id, event_id) REFERENCES events (org_id, id)
);
CREATE INDEX activity_types_event_xid_idx ON activity_types (event_id, xid, seq);

ALTER TABLE activity_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE activity_types FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON activity_types
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- Activities belong to the event, like participants: a film, a show, a talk, everything descriptive
-- about it, once, however many sessions name it. An activity entry puts one in an edition. slug is
-- translatable and names the activity's page on the website (see Slugs below). data holds the
-- values of its type's fields, checked by the API against the type's json_schema.
CREATE TABLE activities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  activity_type_id uuid,
  title jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(title) = 'object'),
  slug jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(slug) = 'object'),
  description jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(description) = 'object'),
  image_id uuid,
  data jsonb CHECK (data IS NULL OR jsonb_typeof(data) = 'object'),
  duration_minutes integer CHECK (duration_minutes >= 1),
  minimum_age integer CHECK (minimum_age BETWEEN 0 AND 21),
  links jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(links) = 'object'),
  tag_ids uuid[] NOT NULL DEFAULT '{}',
  schema_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  seq bigint NOT NULL DEFAULT nextval('odeon_feed_seq'),
  xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  UNIQUE (org_id, id),
  UNIQUE (org_id, event_id, id),
  FOREIGN KEY (org_id, event_id) REFERENCES events (org_id, id),
  FOREIGN KEY (org_id, event_id, activity_type_id) REFERENCES activity_types (org_id, event_id, id),
  FOREIGN KEY (org_id, image_id) REFERENCES media (org_id, id)
);
CREATE INDEX activities_event_xid_idx ON activities (event_id, xid, seq);
CREATE INDEX activities_activity_type_id_idx ON activities (activity_type_id)
  WHERE activity_type_id IS NOT NULL;
CREATE INDEX activities_image_id_idx ON activities (image_id) WHERE image_id IS NOT NULL;
CREATE INDEX activities_tag_ids_idx ON activities USING gin (tag_ids);

ALTER TABLE activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE activities FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON activities
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- The ordered participants of an activity, each with an optional role (a key of the type's roles),
-- with real foreign keys. Not a feed table: a change here advances the activity's feed position
-- (odeon_activity_participants_touch). position is the participant's place in the list, from 1;
-- the API rewrites the list whole. A participant is listed at most once per role.
CREATE TABLE activity_participants (
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  activity_id uuid NOT NULL,
  participant_id uuid NOT NULL,
  role text CHECK (role ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  position integer NOT NULL,
  PRIMARY KEY (activity_id, position),
  FOREIGN KEY (org_id, event_id, activity_id) REFERENCES activities (org_id, event_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (org_id, event_id, participant_id) REFERENCES participants (org_id, event_id, id)
);
CREATE UNIQUE INDEX activity_participants_role_key
  ON activity_participants (activity_id, participant_id, coalesce(role, ''));
CREATE INDEX activity_participants_participant_id_idx ON activity_participants (participant_id);

ALTER TABLE activity_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE activity_participants FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON activity_participants
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- An activity in an edition, as a lineup entry is a participant. event_id is the edition's event,
-- stored so the foreign keys can check that the edition and the activity belong to the same event.
--
-- The activities feed of an edition is served from these rows joined to activities, at the entry's
-- position (xid, seq): odeon_activity_changed touches the entries of an activity on every write of
-- it. A feed item's id is the activity's, so an activity is in an edition at most once (among live
-- entries).
CREATE TABLE activity_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  edition_id uuid NOT NULL,
  activity_id uuid NOT NULL,
  position integer NOT NULL,
  tag_ids uuid[] NOT NULL DEFAULT '{}',
  status text NOT NULL CHECK (status IN ('draft', 'published')),
  published_at timestamptz,
  schema_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  seq bigint NOT NULL DEFAULT nextval('odeon_feed_seq'),
  xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, event_id, edition_id) REFERENCES editions (org_id, event_id, id),
  FOREIGN KEY (org_id, event_id, activity_id) REFERENCES activities (org_id, event_id, id)
);
CREATE UNIQUE INDEX activity_entries_edition_activity_key
  ON activity_entries (edition_id, activity_id) WHERE deleted_at IS NULL;
CREATE INDEX activity_entries_edition_xid_idx ON activity_entries (edition_id, xid, seq);
CREATE INDEX activity_entries_activity_id_idx ON activity_entries (activity_id);
CREATE INDEX activity_entries_tag_ids_idx ON activity_entries USING gin (tag_ids);
CREATE INDEX activity_entries_scheduled_idx ON activity_entries (published_at)
  WHERE status = 'published' AND published_at IS NOT NULL;

ALTER TABLE activity_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE activity_entries FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON activity_entries
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- Places belong to the event, so the main stage is one row every year; a place entry puts one in
-- an edition, as a lineup entry does a participant. A place's slug is translatable, like a
-- participant's, and names its detail page on the website.
CREATE TABLE places (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('venue', 'stage', 'room', 'pitch', 'poi')),
  parent_id uuid CHECK (parent_id <> id),
  name jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(name) = 'object'),
  description jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(description) = 'object'),
  image_id uuid,
  latitude double precision CHECK (latitude BETWEEN -90 AND 90),
  longitude double precision CHECK (longitude BETWEEN -180 AND 180),
  floor_plan_id uuid,
  links jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(links) = 'object'),
  tag_ids uuid[] NOT NULL DEFAULT '{}',
  schema_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  seq bigint NOT NULL DEFAULT nextval('odeon_feed_seq'),
  xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  slug jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(slug) = 'object'),
  capacity integer CHECK (capacity BETWEEN 0 AND 10000000),
  CHECK ((latitude IS NULL) = (longitude IS NULL)),
  UNIQUE (org_id, id),
  UNIQUE (org_id, event_id, id),
  FOREIGN KEY (org_id, event_id) REFERENCES events (org_id, id),
  FOREIGN KEY (org_id, event_id, parent_id) REFERENCES places (org_id, event_id, id),
  FOREIGN KEY (org_id, image_id) REFERENCES media (org_id, id),
  FOREIGN KEY (org_id, floor_plan_id) REFERENCES media (org_id, id)
);
CREATE INDEX places_event_xid_idx ON places (event_id, xid, seq);
CREATE INDEX places_parent_id_idx ON places (parent_id) WHERE parent_id IS NOT NULL;
CREATE INDEX places_image_id_idx ON places (image_id) WHERE image_id IS NOT NULL;
CREATE INDEX places_floor_plan_id_idx ON places (floor_plan_id) WHERE floor_plan_id IS NOT NULL;
CREATE INDEX places_tag_ids_idx ON places USING gin (tag_ids);

ALTER TABLE places ENABLE ROW LEVEL SECURITY;
ALTER TABLE places FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON places
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- A place in an edition. event_id is the edition's event, stored so the foreign keys can check
-- that the edition and the place belong to the same event.
--
-- The places feed of an edition is served from these rows joined to places, at the entry's
-- position (xid, seq): odeon_place_changed touches the entries of a place on every write of it.
-- A feed item's id is the place's, so a place is in an edition at most once (among live entries).
CREATE TABLE place_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  edition_id uuid NOT NULL,
  place_id uuid NOT NULL,
  position integer NOT NULL,
  status text NOT NULL CHECK (status IN ('draft', 'published')),
  published_at timestamptz,
  schema_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  seq bigint NOT NULL DEFAULT nextval('odeon_feed_seq'),
  xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, event_id, edition_id) REFERENCES editions (org_id, event_id, id),
  FOREIGN KEY (org_id, event_id, place_id) REFERENCES places (org_id, event_id, id)
);
CREATE UNIQUE INDEX place_entries_edition_place_key ON place_entries (edition_id, place_id)
  WHERE deleted_at IS NULL;
CREATE INDEX place_entries_edition_xid_idx ON place_entries (edition_id, xid, seq);
CREATE INDEX place_entries_place_id_idx ON place_entries (place_id);
CREATE INDEX place_entries_scheduled_idx ON place_entries (published_at)
  WHERE status = 'published' AND published_at IS NOT NULL;

ALTER TABLE place_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE place_entries FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON place_entries
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- Categories of an event: the same threads, with the same colors, in every edition.
CREATE TABLE categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  name jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(name) = 'object'),
  color text CHECK (color ~ '^#[0-9a-fA-F]{6}$'),
  position integer NOT NULL,
  schema_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  seq bigint NOT NULL DEFAULT nextval('odeon_feed_seq'),
  xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  UNIQUE (org_id, id),
  UNIQUE (org_id, event_id, id),
  FOREIGN KEY (org_id, event_id) REFERENCES events (org_id, id)
);
CREATE INDEX categories_event_xid_idx ON categories (event_id, xid, seq);

ALTER TABLE categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE categories FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON categories
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- Seasons of an event (a venue): named runs of days. A session is in a season when its festival
-- day is from starts_on to ends_on; nothing is stored on the session. That only a venue has
-- seasons, and that two live seasons of an event never overlap, the service checks.
CREATE TABLE seasons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  name jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(name) = 'object'),
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  schema_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  seq bigint NOT NULL DEFAULT nextval('odeon_feed_seq'),
  xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  UNIQUE (org_id, id),
  UNIQUE (org_id, event_id, id),
  FOREIGN KEY (org_id, event_id) REFERENCES events (org_id, id),
  CHECK (ends_on >= starts_on)
);
CREATE INDEX seasons_event_xid_idx ON seasons (event_id, xid, seq);

ALTER TABLE seasons ENABLE ROW LEVEL SECURITY;
ALTER TABLE seasons FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON seasons
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- Sessions of an edition: occurrences. What is on is its activities (session_activities), its
-- participants (session_participants) and its label, at least one of the three (the API checks).
-- A session has no title, description, picture or page of its own: the feed derives its title and
-- picture from what it names. place_id and category_id name a place and a category of the
-- session's event; the API puts the place in the session's edition (a place entry) when it is not
-- there yet. cancelled_at is set on a cancelled session and postponed_at on a postponed one;
-- either stays public. short_id is the session's number, unique in its edition and never reused
-- there, set by odeon_assign_short_id.
CREATE TABLE sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  edition_id uuid NOT NULL,
  label jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(label) = 'object'),
  starts_at timestamptz,
  ends_at timestamptz,
  schema_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  seq bigint NOT NULL DEFAULT nextval('odeon_feed_seq'),
  xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  day date,
  place_id uuid,
  category_id uuid,
  links jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(links) = 'object'),
  tag_ids uuid[] NOT NULL DEFAULT '{}',
  position integer NOT NULL,
  status text NOT NULL CHECK (status IN ('draft', 'published')),
  published_at timestamptz,
  cancelled_at timestamptz,
  postponed_at timestamptz,
  doors_at timestamptz,
  price_min double precision CHECK (price_min >= 0),
  price_max double precision,
  currency text CHECK (currency ~ '^[A-Z]{3}$'),
  availability text CHECK (availability IN ('onSale', 'comingSoon', 'fewLeft', 'inCheckout',
    'soldOut', 'ended')),
  on_sale_at timestamptz,
  minimum_age integer CHECK (minimum_age BETWEEN 0 AND 21),
  short_id bigint NOT NULL CHECK (short_id BETWEEN 1 AND 4294967295),
  UNIQUE (org_id, id),
  UNIQUE (org_id, event_id, id),
  CHECK (ends_at >= starts_at),
  CHECK (doors_at IS NULL OR doors_at <= starts_at),
  CHECK (price_max IS NULL OR price_max >= price_min),
  CHECK (cancelled_at IS NULL OR postponed_at IS NULL),
  -- day is for a session whose day is known and time is not.
  CONSTRAINT sessions_day_check CHECK (day IS NULL OR starts_at IS NULL),
  FOREIGN KEY (org_id, event_id, edition_id) REFERENCES editions (org_id, event_id, id),
  CONSTRAINT sessions_place_id_fkey FOREIGN KEY (org_id, event_id, place_id)
    REFERENCES places (org_id, event_id, id),
  CONSTRAINT sessions_category_id_fkey FOREIGN KEY (org_id, event_id, category_id)
    REFERENCES categories (org_id, event_id, id)
);
CREATE INDEX sessions_edition_seq_idx ON sessions (edition_id, seq);
CREATE UNIQUE INDEX sessions_edition_short_id_key ON sessions (edition_id, short_id);
CREATE INDEX sessions_edition_xid_idx ON sessions (edition_id, xid, seq);
CREATE INDEX sessions_place_id_idx ON sessions (place_id) WHERE place_id IS NOT NULL;
CREATE INDEX sessions_category_id_idx ON sessions (category_id) WHERE category_id IS NOT NULL;
CREATE INDEX sessions_tag_ids_idx ON sessions USING gin (tag_ids);
CREATE INDEX sessions_scheduled_idx ON sessions (published_at)
  WHERE status = 'published' AND published_at IS NOT NULL;

ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE sessions FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON sessions
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- The ordered participants of a session, each with its billing (`headliner`, `support`), with
-- real foreign keys. Not a feed table: a change here advances the session's feed position
-- (odeon_session_participants_touch). Ordered by (position, participant_id); position is not
-- unique, so a reorder needs no deferred constraint. event_id is the session's event: both foreign
-- keys include it, so a session lists participants of its own event only.
CREATE TABLE session_participants (
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  session_id uuid NOT NULL,
  participant_id uuid NOT NULL,
  billing text NOT NULL CHECK (billing IN ('headliner', 'support')),
  position integer NOT NULL,
  PRIMARY KEY (session_id, participant_id),
  FOREIGN KEY (org_id, event_id, session_id) REFERENCES sessions (org_id, event_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (org_id, event_id, participant_id) REFERENCES participants (org_id, event_id, id)
);
CREATE INDEX session_participants_participant_id_idx ON session_participants (participant_id);

ALTER TABLE session_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE session_participants FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON session_participants
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- The ordered activities of a session (activityIds), as session_participants are its participants:
-- a change here advances the session's feed position (odeon_session_activities_touch).
CREATE TABLE session_activities (
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  session_id uuid NOT NULL,
  activity_id uuid NOT NULL,
  position integer NOT NULL,
  PRIMARY KEY (session_id, activity_id),
  FOREIGN KEY (org_id, event_id, session_id) REFERENCES sessions (org_id, event_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (org_id, event_id, activity_id) REFERENCES activities (org_id, event_id, id)
);
CREATE INDEX session_activities_activity_id_idx ON session_activities (activity_id);

ALTER TABLE session_activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE session_activities FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON session_activities
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- Partners belong to the event, so a sponsor that comes back is one row; a partner entry puts one
-- in an edition, with that year's order and tags (its tier).
CREATE TABLE partners (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  name jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(name) = 'object'),
  logo_id uuid,
  links jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(links) = 'object'),
  tag_ids uuid[] NOT NULL DEFAULT '{}',
  schema_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  seq bigint NOT NULL DEFAULT nextval('odeon_feed_seq'),
  xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  UNIQUE (org_id, id),
  UNIQUE (org_id, event_id, id),
  FOREIGN KEY (org_id, event_id) REFERENCES events (org_id, id),
  FOREIGN KEY (org_id, logo_id) REFERENCES media (org_id, id)
);
CREATE INDEX partners_event_xid_idx ON partners (event_id, xid, seq);
CREATE INDEX partners_logo_id_idx ON partners (logo_id) WHERE logo_id IS NOT NULL;
CREATE INDEX partners_tag_ids_idx ON partners USING gin (tag_ids);

ALTER TABLE partners ENABLE ROW LEVEL SECURITY;
ALTER TABLE partners FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON partners
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- A partner in an edition, as a lineup entry is a participant in one: the partners feed of an
-- edition is served from these rows joined to partners, at the entry's position (xid, seq), and
-- odeon_partner_changed touches the entries of a partner on every write of it.
CREATE TABLE partner_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  edition_id uuid NOT NULL,
  partner_id uuid NOT NULL,
  position integer NOT NULL,
  tag_ids uuid[] NOT NULL DEFAULT '{}',
  status text NOT NULL CHECK (status IN ('draft', 'published')),
  published_at timestamptz,
  schema_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  seq bigint NOT NULL DEFAULT nextval('odeon_feed_seq'),
  xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, event_id, edition_id) REFERENCES editions (org_id, event_id, id),
  FOREIGN KEY (org_id, event_id, partner_id) REFERENCES partners (org_id, event_id, id)
);
CREATE UNIQUE INDEX partner_entries_edition_partner_key ON partner_entries (edition_id, partner_id)
  WHERE deleted_at IS NULL;
CREATE INDEX partner_entries_edition_xid_idx ON partner_entries (edition_id, xid, seq);
CREATE INDEX partner_entries_partner_id_idx ON partner_entries (partner_id);
CREATE INDEX partner_entries_tag_ids_idx ON partner_entries USING gin (tag_ids);
CREATE INDEX partner_entries_scheduled_idx ON partner_entries (published_at)
  WHERE status = 'published' AND published_at IS NOT NULL;

ALTER TABLE partner_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_entries FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON partner_entries
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- Promos belong to the event, as partners do: a sponsor's image with a link, both per locale.
-- image_id is {locale: media id} and link {locale: LinkTarget}: media ids inside jsonb, which
-- no foreign key can check. The API checks them, the media reference index reads them
-- (packages/core/src/media/references.ts), and odeon_media_deleted removes a deleted item's
-- locales. name is the staff's label, a plain string.
CREATE TABLE promos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  name text NOT NULL,
  partner_id uuid,
  image_id jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(image_id) = 'object'),
  link jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(link) = 'object'),
  schema_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  seq bigint NOT NULL DEFAULT nextval('odeon_feed_seq'),
  xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  UNIQUE (org_id, id),
  UNIQUE (org_id, event_id, id),
  FOREIGN KEY (org_id, event_id) REFERENCES events (org_id, id),
  FOREIGN KEY (org_id, event_id, partner_id) REFERENCES partners (org_id, event_id, id)
);
CREATE INDEX promos_event_xid_idx ON promos (event_id, xid, seq);
CREATE INDEX promos_partner_id_idx ON promos (partner_id) WHERE partner_id IS NOT NULL;

ALTER TABLE promos ENABLE ROW LEVEL SECURITY;
ALTER TABLE promos FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON promos
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- A promo in an edition: the promos feed of an edition is served from these rows joined to
-- promos, at the entry's position (xid, seq), and odeon_promo_changed touches the entries of a
-- promo on every write of it. placements is a list of { slot, weight, targetIds }, one per slot.
-- starts_at and ends_at are applied by the clients when they render; the feed serves an entry
-- outside them.
CREATE TABLE promo_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  edition_id uuid NOT NULL,
  promo_id uuid NOT NULL,
  placements jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(placements) = 'array'),
  starts_at timestamptz,
  ends_at timestamptz CHECK (ends_at > starts_at),
  status text NOT NULL CHECK (status IN ('draft', 'published')),
  published_at timestamptz,
  schema_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  seq bigint NOT NULL DEFAULT nextval('odeon_feed_seq'),
  xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, event_id, edition_id) REFERENCES editions (org_id, event_id, id),
  FOREIGN KEY (org_id, event_id, promo_id) REFERENCES promos (org_id, event_id, id)
);
CREATE UNIQUE INDEX promo_entries_edition_promo_key ON promo_entries (edition_id, promo_id)
  WHERE deleted_at IS NULL;
CREATE INDEX promo_entries_edition_xid_idx ON promo_entries (edition_id, xid, seq);
CREATE INDEX promo_entries_promo_id_idx ON promo_entries (promo_id);
CREATE INDEX promo_entries_scheduled_idx ON promo_entries (published_at)
  WHERE status = 'published' AND published_at IS NOT NULL;

ALTER TABLE promo_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE promo_entries FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON promo_entries
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- FAQs of an event. edition_id ties one to an edition; without it the question is every edition's.
CREATE TABLE faqs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  edition_id uuid,
  question jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(question) = 'object'),
  answer jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(answer) = 'object'),
  links jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(links) = 'object'),
  tag_ids uuid[] NOT NULL DEFAULT '{}',
  position integer NOT NULL,
  status text NOT NULL CHECK (status IN ('draft', 'published')),
  published_at timestamptz,
  schema_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  seq bigint NOT NULL DEFAULT nextval('odeon_feed_seq'),
  xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, event_id) REFERENCES events (org_id, id),
  FOREIGN KEY (org_id, event_id, edition_id) REFERENCES editions (org_id, event_id, id)
);
CREATE INDEX faqs_event_xid_idx ON faqs (event_id, xid, seq);
CREATE INDEX faqs_tag_ids_idx ON faqs USING gin (tag_ids);
CREATE INDEX faqs_scheduled_idx ON faqs (published_at)
  WHERE status = 'published' AND published_at IS NOT NULL;

ALTER TABLE faqs ENABLE ROW LEVEL SECURITY;
ALTER TABLE faqs FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON faqs
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- Articles and pages of an event. Their slugs are translatable (see Slugs below). pinned and
-- noindex are nullable: absent in the document is null here, so a document reads back exactly as
-- written.
CREATE TABLE articles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  edition_id uuid,
  slug jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(slug) = 'object'),
  title jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(title) = 'object'),
  body jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(body) = 'object'),
  cover_id uuid,
  pinned boolean,
  seo_title jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(seo_title) = 'object'),
  seo_description jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(seo_description) = 'object'),
  seo_image_id uuid,
  links jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(links) = 'object'),
  tag_ids uuid[] NOT NULL DEFAULT '{}',
  status text NOT NULL CHECK (status IN ('draft', 'published')),
  published_at timestamptz,
  schema_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  seq bigint NOT NULL DEFAULT nextval('odeon_feed_seq'),
  xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, event_id) REFERENCES events (org_id, id),
  FOREIGN KEY (org_id, event_id, edition_id) REFERENCES editions (org_id, event_id, id),
  FOREIGN KEY (org_id, cover_id) REFERENCES media (org_id, id),
  FOREIGN KEY (org_id, seo_image_id) REFERENCES media (org_id, id)
);
CREATE INDEX articles_event_xid_idx ON articles (event_id, xid, seq);
CREATE INDEX articles_cover_id_idx ON articles (cover_id) WHERE cover_id IS NOT NULL;
CREATE INDEX articles_seo_image_id_idx ON articles (seo_image_id) WHERE seo_image_id IS NOT NULL;
CREATE INDEX articles_tag_ids_idx ON articles USING gin (tag_ids);
CREATE INDEX articles_scheduled_idx ON articles (published_at)
  WHERE status = 'published' AND published_at IS NOT NULL;

ALTER TABLE articles ENABLE ROW LEVEL SECURITY;
ALTER TABLE articles FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON articles
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- A page is also part of the event's website. blocks is the draft: stored blocks,
-- translations inline. live_item is the page as the live version of the site holds it, without
-- blocks, or null when the page is not in it. The `pages` feed serves live_item: a row with one is
-- an upsert, any other row a tombstone.
CREATE TABLE pages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  slug jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(slug) = 'object'),
  title jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(title) = 'object'),
  seo_title jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(seo_title) = 'object'),
  seo_description jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(seo_description) = 'object'),
  seo_image_id uuid,
  noindex boolean,
  position integer NOT NULL,
  status text NOT NULL CHECK (status IN ('draft', 'published')),
  published_at timestamptz,
  schema_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  seq bigint NOT NULL DEFAULT nextval('odeon_feed_seq'),
  xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  blocks jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(blocks) = 'array'),
  live_item jsonb CHECK (jsonb_typeof(live_item) = 'object'),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, event_id) REFERENCES events (org_id, id),
  FOREIGN KEY (org_id, seo_image_id) REFERENCES media (org_id, id)
);
CREATE INDEX pages_event_xid_idx ON pages (event_id, xid, seq);
CREATE INDEX pages_seo_image_id_idx ON pages (seo_image_id) WHERE seo_image_id IS NOT NULL;
CREATE INDEX pages_scheduled_idx ON pages (published_at)
  WHERE status = 'published' AND published_at IS NOT NULL;

ALTER TABLE pages ENABLE ROW LEVEL SECURITY;
ALTER TABLE pages FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON pages
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- Custom collections of an event and their items.
--
-- A collection's key names its feed (collection:<key>). The key is unique per event among all
-- collections, deleted ones included: a new collection under a deleted one's key would take over
-- its feed, and clients holding that feed's cursor would keep the old items, whose tombstones it
-- no longer serves. Restoring the deleted collection is one way back to its key. Removing it for
-- good is the other: its items' tombstones then stay in feed_tombstones under the feed's name, so
-- a new collection with the key serves them with its own items. Collections are not served
-- as a feed of their own, so they have the feed columns but no (scope, xid, seq) index.
CREATE TABLE collections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  key text NOT NULL CHECK (key ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(name) = 'object'),
  json_schema jsonb NOT NULL CHECK (jsonb_typeof(json_schema) = 'object'),
  schema_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  seq bigint NOT NULL DEFAULT nextval('odeon_feed_seq'),
  xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  UNIQUE (org_id, id),
  UNIQUE (org_id, event_id, id),
  UNIQUE (org_id, event_id, key),
  FOREIGN KEY (org_id, event_id) REFERENCES events (org_id, id)
);

ALTER TABLE collections ENABLE ROW LEVEL SECURITY;
ALTER TABLE collections FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON collections
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- event_id is the collection's event, stored for the foreign keys. x-odeon-ref targets inside data
-- are not foreign keys: the API checks them.
CREATE TABLE collection_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  collection_id uuid NOT NULL,
  edition_id uuid,
  data jsonb NOT NULL CHECK (jsonb_typeof(data) = 'object'),
  position integer NOT NULL,
  status text NOT NULL CHECK (status IN ('draft', 'published')),
  published_at timestamptz,
  schema_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  seq bigint NOT NULL DEFAULT nextval('odeon_feed_seq'),
  xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, event_id, collection_id) REFERENCES collections (org_id, event_id, id),
  FOREIGN KEY (org_id, event_id, edition_id) REFERENCES editions (org_id, event_id, id)
);
CREATE INDEX collection_items_collection_xid_idx ON collection_items (collection_id, xid, seq);
CREATE INDEX collection_items_scheduled_idx ON collection_items (published_at)
  WHERE status = 'published' AND published_at IS NOT NULL;

ALTER TABLE collection_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE collection_items FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON collection_items
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- ---------------------------------------------------------------------------
-- Tombstones of removed rows
-- ---------------------------------------------------------------------------

-- A deleted item can be removed for good (POST /v1/{resource}/{id}/purge): its row goes, and with
-- it everything it held. A client that synced the item only drops it when a feed serves its
-- tombstone, so what the row was serving stays here: the feed and scope it was served in, the id
-- the feed gave it, the tombstone's time, and the position (xid, seq) the row had. A feed reads its
-- rows and these together, in (xid, seq) order, so a cursor handed out before the removal means
-- the same after it: clients behind the position get the tombstone, clients past it already have
-- it.
--
-- feed is the feed's name (`sessions`, `participants`, `collection:<key>`). scope is the id the
-- feed is read for, as text: the edition for an edition's feeds, the event for an event's and for
-- custom collections, the organization for media. id is the item's id as the feed served it: the
-- participant's for a lineup entry, the place's, partner's or promo's for their entries.
-- An id removed twice from a feed (an entry removed, added again, removed again) keeps its later
-- position. xid and seq have the defaults of a feed table for rows that arrive without them (an
-- organization import); a removal always writes the row's own.
CREATE TABLE feed_tombstones (
  org_id text NOT NULL,
  feed text NOT NULL,
  scope text NOT NULL,
  id uuid NOT NULL,
  deleted_at timestamptz NOT NULL,
  seq bigint NOT NULL DEFAULT nextval('odeon_feed_seq'),
  xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  PRIMARY KEY (org_id, feed, scope, id)
);
CREATE INDEX feed_tombstones_feed_xid_idx ON feed_tombstones (org_id, feed, scope, xid, seq);
-- The custom collections a scope holds tombstones of (`feed LIKE 'collection:%'`, feed heads).
CREATE INDEX feed_tombstones_scope_feed_idx ON feed_tombstones (org_id, scope, feed text_pattern_ops);

ALTER TABLE feed_tombstones ENABLE ROW LEVEL SECURITY;
ALTER TABLE feed_tombstones FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON feed_tombstones
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- ---------------------------------------------------------------------------
-- Slugs
-- ---------------------------------------------------------------------------

-- Slugs of articles, pages, participants, places and activities.
--
-- A slug is translatable ({locale: slug}), and the website looks an item up by event, locale and
-- slug. Uniqueness is enforced here, not in the service: a slug names at most one live item of its
-- type per locale, and two concurrent writes cannot both take it, which a service-level check
-- could only promise with a lock. A jsonb column cannot carry that constraint (the locale is a
-- key, not a column), so the slugs are copied into this table by a trigger, which also gives the
-- lookup a plain btree index. Draft and scheduled items hold their slugs; deleted ones release
-- them. Each entity type is its own namespace.
--
-- Every one of them belongs to the event, and its slug is unique there: a place keeps its slug
-- from one edition to the next, as a participant and an activity do. A write that takes a slug
-- already in use
-- fails with unique_violation (23505) on the `slugs_` index.
CREATE TABLE slugs (
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  entity_type text NOT NULL
    CHECK (entity_type IN ('activity', 'article', 'page', 'participant', 'place')),
  entity_id uuid NOT NULL,
  locale text NOT NULL,
  slug text NOT NULL,
  PRIMARY KEY (org_id, entity_id, locale),
  FOREIGN KEY (org_id, event_id) REFERENCES events (org_id, id)
);
CREATE UNIQUE INDEX slugs_org_id_event_id_entity_type_locale_slug_key
  ON slugs (org_id, event_id, entity_type, locale, slug);

ALTER TABLE slugs ENABLE ROW LEVEL SECURITY;
ALTER TABLE slugs FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON slugs
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

CREATE FUNCTION odeon_sync_slugs() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    DELETE FROM public.slugs WHERE org_id = OLD.org_id AND entity_id = OLD.id;
  END IF;
  IF TG_OP <> 'DELETE' AND NEW.deleted_at IS NULL THEN
    INSERT INTO public.slugs (org_id, event_id, entity_type, entity_id, locale, slug)
      SELECT NEW.org_id, NEW.event_id, TG_ARGV[0], NEW.id, s.key, s.value
      FROM jsonb_each_text(NEW.slug) s;
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER articles_slugs AFTER INSERT OR UPDATE OF slug, deleted_at OR DELETE ON articles
FOR EACH ROW EXECUTE FUNCTION odeon_sync_slugs('article');
CREATE TRIGGER pages_slugs AFTER INSERT OR UPDATE OF slug, deleted_at OR DELETE ON pages
FOR EACH ROW EXECUTE FUNCTION odeon_sync_slugs('page');
CREATE TRIGGER participants_slugs AFTER INSERT OR UPDATE OF slug, deleted_at OR DELETE
ON participants FOR EACH ROW EXECUTE FUNCTION odeon_sync_slugs('participant');
CREATE TRIGGER places_slugs AFTER INSERT OR UPDATE OF slug, deleted_at OR DELETE ON places
FOR EACH ROW EXECUTE FUNCTION odeon_sync_slugs('place');
CREATE TRIGGER activities_slugs AFTER INSERT OR UPDATE OF slug, deleted_at OR DELETE
ON activities FOR EACH ROW EXECUTE FUNCTION odeon_sync_slugs('activity');

-- ---------------------------------------------------------------------------
-- Feed triggers
-- ---------------------------------------------------------------------------

-- The touch trigger on every feed table.
CREATE TRIGGER sessions_touch BEFORE INSERT OR UPDATE ON sessions
FOR EACH ROW EXECUTE FUNCTION odeon_touch_feed_row();
CREATE TRIGGER media_touch BEFORE INSERT OR UPDATE ON media
FOR EACH ROW EXECUTE FUNCTION odeon_touch_feed_row();
CREATE TRIGGER tags_touch BEFORE INSERT OR UPDATE ON tags
FOR EACH ROW EXECUTE FUNCTION odeon_touch_feed_row();
CREATE TRIGGER participants_touch BEFORE INSERT OR UPDATE ON participants
FOR EACH ROW EXECUTE FUNCTION odeon_touch_feed_row();
CREATE TRIGGER lineup_entries_touch BEFORE INSERT OR UPDATE ON lineup_entries
FOR EACH ROW EXECUTE FUNCTION odeon_touch_feed_row();
CREATE TRIGGER activity_types_touch BEFORE INSERT OR UPDATE ON activity_types
FOR EACH ROW EXECUTE FUNCTION odeon_touch_feed_row();
CREATE TRIGGER activities_touch BEFORE INSERT OR UPDATE ON activities
FOR EACH ROW EXECUTE FUNCTION odeon_touch_feed_row();
CREATE TRIGGER activity_entries_touch BEFORE INSERT OR UPDATE ON activity_entries
FOR EACH ROW EXECUTE FUNCTION odeon_touch_feed_row();
CREATE TRIGGER places_touch BEFORE INSERT OR UPDATE ON places
FOR EACH ROW EXECUTE FUNCTION odeon_touch_feed_row();
CREATE TRIGGER place_entries_touch BEFORE INSERT OR UPDATE ON place_entries
FOR EACH ROW EXECUTE FUNCTION odeon_touch_feed_row();
CREATE TRIGGER categories_touch BEFORE INSERT OR UPDATE ON categories
FOR EACH ROW EXECUTE FUNCTION odeon_touch_feed_row();
CREATE TRIGGER seasons_touch BEFORE INSERT OR UPDATE ON seasons
FOR EACH ROW EXECUTE FUNCTION odeon_touch_feed_row();
CREATE TRIGGER partners_touch BEFORE INSERT OR UPDATE ON partners
FOR EACH ROW EXECUTE FUNCTION odeon_touch_feed_row();
CREATE TRIGGER partner_entries_touch BEFORE INSERT OR UPDATE ON partner_entries
FOR EACH ROW EXECUTE FUNCTION odeon_touch_feed_row();
CREATE TRIGGER promos_touch BEFORE INSERT OR UPDATE ON promos
FOR EACH ROW EXECUTE FUNCTION odeon_touch_feed_row();
CREATE TRIGGER promo_entries_touch BEFORE INSERT OR UPDATE ON promo_entries
FOR EACH ROW EXECUTE FUNCTION odeon_touch_feed_row();
CREATE TRIGGER faqs_touch BEFORE INSERT OR UPDATE ON faqs
FOR EACH ROW EXECUTE FUNCTION odeon_touch_feed_row();
CREATE TRIGGER articles_touch BEFORE INSERT OR UPDATE ON articles
FOR EACH ROW EXECUTE FUNCTION odeon_touch_feed_row();
CREATE TRIGGER pages_touch BEFORE INSERT OR UPDATE ON pages
FOR EACH ROW EXECUTE FUNCTION odeon_touch_feed_row();
CREATE TRIGGER collections_touch BEFORE INSERT OR UPDATE ON collections
FOR EACH ROW EXECUTE FUNCTION odeon_touch_feed_row();
CREATE TRIGGER collection_items_touch BEFORE INSERT OR UPDATE ON collection_items
FOR EACH ROW EXECUTE FUNCTION odeon_touch_feed_row();

-- Derived feed positions and references to deleted rows.
--
-- "Touching" a row is an UPDATE that changes nothing: the touch trigger gives it a new (xid, seq)
-- and updated_at, so the feed serves it again. These triggers run as the writing role, under its
-- RLS, and only ever reach rows of the same organization (the foreign keys guarantee it).
--
-- Deleting (setting deleted_at on) a participant, place, partner, category, tag or media item
-- clears every reference to it, its entries in editions included, and each referencing row is
-- touched by that write, so clients get the tombstone of the deleted item and the referencing
-- items without the reference. Restoring the item does not restore the references.

-- A session's activity and participant lists are part of the session item.
CREATE FUNCTION odeon_session_list_touch() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    UPDATE public.sessions SET seq = seq WHERE id = OLD.session_id AND deleted_at IS NULL;
  END IF;
  IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND NEW.session_id <> OLD.session_id) THEN
    UPDATE public.sessions SET seq = seq WHERE id = NEW.session_id AND deleted_at IS NULL;
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER session_participants_touch AFTER INSERT OR UPDATE OR DELETE ON session_participants
FOR EACH ROW EXECUTE FUNCTION odeon_session_list_touch();
CREATE TRIGGER session_activities_touch AFTER INSERT OR UPDATE OR DELETE ON session_activities
FOR EACH ROW EXECUTE FUNCTION odeon_session_list_touch();

-- An activity's participant list is part of the activity item: a change touches the activity, and
-- so its entries (odeon_activity_changed).
CREATE FUNCTION odeon_activity_participants_touch() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    UPDATE public.activities SET seq = seq WHERE id = OLD.activity_id AND deleted_at IS NULL;
  END IF;
  IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND NEW.activity_id <> OLD.activity_id) THEN
    UPDATE public.activities SET seq = seq WHERE id = NEW.activity_id AND deleted_at IS NULL;
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER activity_participants_touch AFTER INSERT OR UPDATE OR DELETE
ON activity_participants FOR EACH ROW EXECUTE FUNCTION odeon_activity_participants_touch();

-- The participants feed of an edition serves lineup entries joined to participants, at the
-- entry's position: every write of a participant touches its live lineup entries, and its
-- deletion turns them into tombstones. A session item takes its title, picture and tags from the
-- participants it names, so a change of any of them touches those sessions.
CREATE FUNCTION odeon_participant_changed() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.lineup_entries SET deleted_at = NEW.deleted_at
    WHERE participant_id = NEW.id AND deleted_at IS NULL;
  IF NEW.name IS DISTINCT FROM OLD.name OR NEW.image_id IS DISTINCT FROM OLD.image_id
      OR NEW.tag_ids IS DISTINCT FROM OLD.tag_ids THEN
    UPDATE public.sessions s SET seq = s.seq
      FROM public.session_participants sp
      WHERE sp.participant_id = NEW.id AND s.id = sp.session_id AND s.deleted_at IS NULL;
  END IF;
  IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN
    -- Each removed row touches its session or activity (odeon_session_list_touch,
    -- odeon_activity_participants_touch).
    DELETE FROM public.session_participants WHERE participant_id = NEW.id;
    DELETE FROM public.activity_participants WHERE participant_id = NEW.id;
    UPDATE public.participants SET member_of_id = NULL WHERE member_of_id = NEW.id;
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER participants_changed AFTER UPDATE ON participants
FOR EACH ROW EXECUTE FUNCTION odeon_participant_changed();

-- Whether a write of an entry changes what it makes public, or the tags its item carries: a new
-- entry, a change of status, published_at, deleted_at or tag_ids, or the first write after a
-- scheduled published_at (the scheduled-publication job's touch, which makes the item public).
CREATE FUNCTION odeon_entry_public_changed(o record, n record, op text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  RETURN op = 'INSERT'
    OR n.status IS DISTINCT FROM o.status OR n.published_at IS DISTINCT FROM o.published_at
    OR n.deleted_at IS DISTINCT FROM o.deleted_at OR n.tag_ids IS DISTINCT FROM o.tag_ids
    OR (n.published_at IS NOT NULL AND o.updated_at < n.published_at
        AND n.updated_at >= n.published_at);
END
$$;

-- A session item lists only the participants public in its edition (their lineup entry is), with
-- their tags, and so does an activity item its participants: a lineup entry whose public state or
-- tags change touches the sessions of its edition naming the participant, and the activity entries
-- of its edition whose activity lists it.
CREATE FUNCTION odeon_lineup_entry_changed() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NOT public.odeon_entry_public_changed(OLD, NEW, TG_OP) THEN
    RETURN NULL;
  END IF;
  UPDATE public.sessions s SET seq = s.seq
    FROM public.session_participants sp
    WHERE sp.participant_id = NEW.participant_id AND s.id = sp.session_id
      AND s.edition_id = NEW.edition_id AND s.deleted_at IS NULL;
  UPDATE public.activity_entries ae SET seq = ae.seq
    WHERE ae.edition_id = NEW.edition_id AND ae.deleted_at IS NULL AND EXISTS (
      SELECT 1 FROM public.activity_participants ap
      WHERE ap.activity_id = ae.activity_id AND ap.participant_id = NEW.participant_id);
  RETURN NULL;
END
$$;

CREATE TRIGGER lineup_entries_changed AFTER INSERT OR UPDATE ON lineup_entries
FOR EACH ROW EXECUTE FUNCTION odeon_lineup_entry_changed();

-- The activities feed of an edition serves activity entries joined to activities, as the
-- participants feed does: every write of an activity touches its live entries, and its deletion
-- turns them into tombstones and takes it out of every session. A session item takes its title,
-- picture and tags from its activities, so a change of any of them touches those sessions.
CREATE FUNCTION odeon_activity_changed() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.activity_entries SET deleted_at = NEW.deleted_at
    WHERE activity_id = NEW.id AND deleted_at IS NULL;
  IF NEW.title IS DISTINCT FROM OLD.title OR NEW.image_id IS DISTINCT FROM OLD.image_id
      OR NEW.tag_ids IS DISTINCT FROM OLD.tag_ids THEN
    UPDATE public.sessions s SET seq = s.seq
      FROM public.session_activities sa
      WHERE sa.activity_id = NEW.id AND s.id = sa.session_id AND s.deleted_at IS NULL;
  END IF;
  IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN
    -- Each removed row touches its session (odeon_session_list_touch).
    DELETE FROM public.session_activities WHERE activity_id = NEW.id;
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER activities_changed AFTER UPDATE ON activities
FOR EACH ROW EXECUTE FUNCTION odeon_activity_changed();

-- A session item lists only the activities public in its edition (their entry is), with their
-- tags: an activity entry whose public state or tags change touches the sessions of its edition
-- naming the activity.
CREATE FUNCTION odeon_activity_entry_changed() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NOT public.odeon_entry_public_changed(OLD, NEW, TG_OP) THEN
    RETURN NULL;
  END IF;
  UPDATE public.sessions s SET seq = s.seq
    FROM public.session_activities sa
    WHERE sa.activity_id = NEW.activity_id AND s.id = sa.session_id
      AND s.edition_id = NEW.edition_id AND s.deleted_at IS NULL;
  RETURN NULL;
END
$$;

CREATE TRIGGER activity_entries_changed AFTER INSERT OR UPDATE ON activity_entries
FOR EACH ROW EXECUTE FUNCTION odeon_activity_entry_changed();

-- An activity item's fields are flattened against its type's schema: a write of a type touches
-- its activities, and so their entries (odeon_activity_changed).
CREATE FUNCTION odeon_activity_type_changed() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.activities SET seq = seq WHERE activity_type_id = NEW.id AND deleted_at IS NULL;
  RETURN NULL;
END
$$;

CREATE TRIGGER activity_types_changed AFTER UPDATE ON activity_types
FOR EACH ROW EXECUTE FUNCTION odeon_activity_type_changed();

-- The places and partners feeds of an edition serve entries joined to their place or partner, at
-- the entry's position, as the participants feed does: every write of a place or partner touches
-- its live entries, and its deletion turns them into tombstones.
CREATE FUNCTION odeon_place_changed() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.place_entries SET deleted_at = NEW.deleted_at
    WHERE place_id = NEW.id AND deleted_at IS NULL;
  IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN
    UPDATE public.sessions SET place_id = NULL WHERE place_id = NEW.id;
    UPDATE public.places SET parent_id = NULL WHERE parent_id = NEW.id;
    -- A map of a deleted venue becomes a map of the whole event.
    UPDATE public.maps SET place_id = NULL WHERE place_id = NEW.id;
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER places_changed AFTER UPDATE ON places
FOR EACH ROW EXECUTE FUNCTION odeon_place_changed();

CREATE FUNCTION odeon_partner_changed() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.partner_entries SET deleted_at = NEW.deleted_at
    WHERE partner_id = NEW.id AND deleted_at IS NULL;
  RETURN NULL;
END
$$;

CREATE TRIGGER partners_changed AFTER UPDATE ON partners
FOR EACH ROW EXECUTE FUNCTION odeon_partner_changed();

-- The promos feed of an edition serves entries joined to their promo, as the partners feed does:
-- every write of a promo touches its live entries, and its deletion turns them into tombstones.
-- Deleting a partner leaves its promos without one.
CREATE FUNCTION odeon_promo_changed() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.promo_entries SET deleted_at = NEW.deleted_at
    WHERE promo_id = NEW.id AND deleted_at IS NULL;
  RETURN NULL;
END
$$;

CREATE TRIGGER promos_changed AFTER UPDATE ON promos
FOR EACH ROW EXECUTE FUNCTION odeon_promo_changed();

CREATE FUNCTION odeon_partner_deleted() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.promos SET partner_id = NULL WHERE partner_id = OLD.id;
  RETURN NULL;
END
$$;

CREATE TRIGGER partners_deleted AFTER UPDATE ON partners
FOR EACH ROW WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
EXECUTE FUNCTION odeon_partner_deleted();

-- A promo item carries its image's size and alt text: a change of a media item's alt text touches
-- the promos that show it, and so their entries (odeon_promo_changed).
CREATE FUNCTION odeon_media_changed() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.promos SET seq = seq
    WHERE deleted_at IS NULL AND EXISTS (
      SELECT 1 FROM jsonb_each_text(image_id) e WHERE lower(e.value) = OLD.id::text);
  RETURN NULL;
END
$$;

CREATE TRIGGER media_changed AFTER UPDATE OF alt ON media
FOR EACH ROW WHEN (OLD.alt IS DISTINCT FROM NEW.alt AND NEW.deleted_at IS NULL)
EXECUTE FUNCTION odeon_media_changed();

CREATE FUNCTION odeon_category_deleted() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.sessions SET category_id = NULL WHERE category_id = OLD.id;
  RETURN NULL;
END
$$;

CREATE TRIGGER categories_deleted AFTER UPDATE ON categories
FOR EACH ROW WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
EXECUTE FUNCTION odeon_category_deleted();

-- Tag ids are array elements, not foreign keys, so this also runs when a tag row is removed.
CREATE FUNCTION odeon_tag_deleted() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  tag uuid[] := ARRAY[OLD.id];
BEGIN
  UPDATE public.participants SET tag_ids = array_remove(tag_ids, OLD.id) WHERE tag_ids @> tag;
  UPDATE public.lineup_entries SET tag_ids = array_remove(tag_ids, OLD.id) WHERE tag_ids @> tag;
  UPDATE public.activities SET tag_ids = array_remove(tag_ids, OLD.id) WHERE tag_ids @> tag;
  UPDATE public.activity_entries SET tag_ids = array_remove(tag_ids, OLD.id) WHERE tag_ids @> tag;
  UPDATE public.sessions SET tag_ids = array_remove(tag_ids, OLD.id) WHERE tag_ids @> tag;
  UPDATE public.places SET tag_ids = array_remove(tag_ids, OLD.id) WHERE tag_ids @> tag;
  UPDATE public.partners SET tag_ids = array_remove(tag_ids, OLD.id) WHERE tag_ids @> tag;
  UPDATE public.partner_entries SET tag_ids = array_remove(tag_ids, OLD.id) WHERE tag_ids @> tag;
  UPDATE public.articles SET tag_ids = array_remove(tag_ids, OLD.id) WHERE tag_ids @> tag;
  UPDATE public.faqs SET tag_ids = array_remove(tag_ids, OLD.id) WHERE tag_ids @> tag;
  RETURN NULL;
END
$$;

CREATE TRIGGER tags_deleted AFTER UPDATE ON tags
FOR EACH ROW WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
EXECUTE FUNCTION odeon_tag_deleted();
CREATE TRIGGER tags_removed AFTER DELETE ON tags
FOR EACH ROW EXECUTE FUNCTION odeon_tag_deleted();

CREATE FUNCTION odeon_media_deleted() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.participants SET image_id = NULL WHERE image_id = OLD.id;
  UPDATE public.activities SET image_id = NULL WHERE image_id = OLD.id;
  UPDATE public.tags SET icon_id = NULL WHERE icon_id = OLD.id;
  UPDATE public.places SET image_id = nullif(image_id, OLD.id),
      floor_plan_id = nullif(floor_plan_id, OLD.id)
    WHERE image_id = OLD.id OR floor_plan_id = OLD.id;
  UPDATE public.partners SET logo_id = NULL WHERE logo_id = OLD.id;
  UPDATE public.articles SET cover_id = nullif(cover_id, OLD.id),
      seo_image_id = nullif(seo_image_id, OLD.id)
    WHERE cover_id = OLD.id OR seo_image_id = OLD.id;
  UPDATE public.pages SET seo_image_id = NULL WHERE seo_image_id = OLD.id;
  -- A promo's image is per locale: the locales of a live promo showing the item lose it. The API
  -- refuses to delete the item where that would leave a promo without its default locale's image
  -- or without any (packages/core/src/resources/promos.ts). A deleted promo keeps its images, and
  -- restoring it needs them live.
  UPDATE public.promos SET image_id = (
      SELECT coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
      FROM jsonb_each(image_id) e
      WHERE lower(e.value #>> '{}') IS DISTINCT FROM OLD.id::text)
    WHERE deleted_at IS NULL
      AND EXISTS (SELECT 1 FROM jsonb_each_text(image_id) e WHERE lower(e.value) = OLD.id::text);
  -- The map: a feature's own icon, and an overlay drawn from the image, which goes.
  UPDATE public.map_features SET icon_id = NULL WHERE icon_id = OLD.id;
  UPDATE public.maps SET overlays = (
      SELECT coalesce(jsonb_agg(o.v ORDER BY o.n), '[]'::jsonb)
      FROM jsonb_array_elements(overlays) WITH ORDINALITY o(v, n)
      WHERE lower(o.v ->> 'imageId') IS DISTINCT FROM OLD.id::text)
    WHERE overlays IS NOT NULL AND EXISTS (
      SELECT 1 FROM jsonb_array_elements(overlays) o(v)
      WHERE lower(o.v ->> 'imageId') = OLD.id::text);
  RETURN NULL;
END
$$;

CREATE TRIGGER media_deleted AFTER UPDATE ON media
FOR EACH ROW WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
EXECUTE FUNCTION odeon_media_deleted();

-- ---------------------------------------------------------------------------
-- Feed positions after a restore
-- ---------------------------------------------------------------------------

-- Feed rows store the id of the transaction that last wrote them, and a feed only serves rows
-- older than the oldest running transaction. Transaction ids belong to the Postgres cluster: a dump
-- restored into another cluster brings ids that may be far ahead of its counter, so the feed would
-- serve none of those rows until the counter caught up. Cursors that clients hold carry the old
-- cluster's ids too.
--
-- A feed's epoch is the greater of the install's (`feed.epoch`) and its organization's own floor
-- (organizations.feed_epoch), which `odeon org import` sets for an organization it brings from
-- another install.
--
-- odeon_feed_rebase(), run by `odeon restore` after the dump is loaded and migrated, fixes both. It
-- moves every feed row to transaction id 1, which is below any snapshot's xmin in every cluster,
-- and starts a new feed epoch. The epoch is the leading part of every cursor (packages/core/src/
-- feed.ts), so a cursor from the new epoch sorts after every cursor issued before it, and the
-- server answers a cursor from another epoch with a full sync. Clients merge that by updatedAt
-- and keep their tombstones, so nothing goes backwards.
--
-- The epoch lives in the database and so comes back with every dump: restoring the same backup
-- twice would bump it to the same value. It is therefore at least the current Unix time in seconds,
-- which keeps it above every epoch issued earlier, on any install restored from that backup.

INSERT INTO instance_settings (key, value) VALUES ('feed.epoch', '0');

-- The owner rewrites rows of every organization. Each table with an xid column gets policies for
-- the owner only, and only while odeon.feed_rebase is on, which odeon_feed_rebase() does around
-- its updates.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['sessions', 'media', 'tags', 'participants', 'lineup_entries',
      'activity_types', 'activities', 'activity_entries', 'places',
      'place_entries', 'categories', 'seasons', 'partners', 'partner_entries', 'promos',
      'promo_entries', 'faqs', 'articles', 'pages', 'collections', 'collection_items', 'feed_tombstones'] LOOP
    EXECUTE format('CREATE POLICY feed_rebase_read ON %I FOR SELECT TO CURRENT_USER
      USING (current_setting(''odeon.feed_rebase'', true) = ''on'')', t);
    EXECUTE format('CREATE POLICY feed_rebase_write ON %I FOR UPDATE TO CURRENT_USER
      USING (current_setting(''odeon.feed_rebase'', true) = ''on'')
      WITH CHECK (current_setting(''odeon.feed_rebase'', true) = ''on'')', t);
  END LOOP;
END
$$;

-- Runs as its caller, which must own the feed tables (ALTER TABLE). It rebases every table with an
-- xid column, so a feed table only needs its policies. updated_at, seq and the content are left as
-- they are: user triggers (touch and the derived ones) are off during the update, inside this
-- transaction only, and it changes xid and nothing else.
CREATE FUNCTION odeon_feed_rebase() RETURNS bigint
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  next_epoch bigint;
  t text;
BEGIN
  -- Above every organization's own floor too (organizations.feed_epoch), so the new
  -- epoch differs from every cursor issued before, whichever of the two it carried.
  SELECT greatest(
      coalesce((SELECT (value #>> '{}')::bigint FROM public.instance_settings
                WHERE key = 'feed.epoch'), 0) + 1,
      coalesce((SELECT max(feed_epoch) FROM public.organizations), 0) + 1,
      floor(extract(epoch FROM clock_timestamp()))::bigint)
    INTO next_epoch;
  INSERT INTO public.instance_settings (key, value, updated_at)
    VALUES ('feed.epoch', to_jsonb(next_epoch), now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at;

  PERFORM set_config('odeon.feed_rebase', 'on', true);
  FOR t IN
    SELECT c.relname FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
      AND a.attname = 'xid' AND a.atttypid = 'xid8'::regtype AND NOT a.attisdropped
    ORDER BY c.relname
  LOOP
    EXECUTE format('ALTER TABLE public.%I DISABLE TRIGGER USER', t);
    EXECUTE format('UPDATE public.%I SET xid = ''1''::xid8 WHERE xid <> ''1''::xid8', t);
    EXECUTE format('ALTER TABLE public.%I ENABLE TRIGGER USER', t);
  END LOOP;
  PERFORM set_config('odeon.feed_rebase', '', true);
  RETURN next_epoch;
END
$$;

REVOKE EXECUTE ON FUNCTION odeon_feed_rebase() FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- Layout snapshots
-- ---------------------------------------------------------------------------

-- Layout snapshots, stored by name (the sha256 of their canonical JSON) so a snapshot an app has
-- bundled or cached stays fetchable after upgrades. body carries its own proto and schemaVersion;
-- the columns repeat them for queries.
CREATE TABLE layout_snapshots (
  org_id text NOT NULL,
  name text NOT NULL CHECK (name ~ '^[0-9a-f]{64}$'),
  event_id uuid NOT NULL,
  proto integer NOT NULL,
  schema_version integer NOT NULL,
  locale text NOT NULL,
  caps_hash text NOT NULL,
  body jsonb NOT NULL CHECK (jsonb_typeof(body) = 'object'),
  -- A suspended organization's app snapshot: maintenance mode and no content of its
  -- own. The only kind served by name while the organization is suspended.
  dark boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, name),
  FOREIGN KEY (org_id, event_id) REFERENCES events (org_id, id)
);
CREATE INDEX layout_snapshots_name_idx ON layout_snapshots (name);

ALTER TABLE layout_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE layout_snapshots FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON layout_snapshots
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- Which stored layout snapshot answers a pointer request. key is the sha256 of the build
-- inputs (surface, locale, capability hash, protocol, the live version's hash, the snapshot's
-- event, the build numbers, the server release); name is the snapshot in layout_snapshots. The
-- pointer looks the key up and builds only on a miss. Two first callers may both insert the same
-- row; the conflict clause keeps one.
CREATE TABLE layout_snapshot_index (
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  key text NOT NULL CHECK (key ~ '^[0-9a-f]{64}$'),
  name text NOT NULL CHECK (name ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, event_id, key),
  FOREIGN KEY (org_id, event_id) REFERENCES events (org_id, id),
  FOREIGN KEY (org_id, name) REFERENCES layout_snapshots (org_id, name)
);

ALTER TABLE layout_snapshot_index ENABLE ROW LEVEL SECURITY;
ALTER TABLE layout_snapshot_index FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON layout_snapshot_index
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- ---------------------------------------------------------------------------
-- Public lookups
-- ---------------------------------------------------------------------------

-- Feeds and snapshots are public reads addressed by an event slug, an edition id or a snapshot
-- name, so the server must find the organization before it can open withOrg. These functions
-- return organization ids and nothing else; every read of content still goes through withOrg and
-- org_isolation.
--
-- They run as the owner role (SECURITY DEFINER). The owner is subject to RLS (FORCE), so each
-- table gets a read policy for the owner only, and only while odeon.public_lookup is on. These
-- functions turn it on around their one query. The app role can set the variable too, but the
-- policy does not apply to it.
CREATE POLICY public_lookup ON events FOR SELECT TO CURRENT_USER
  USING (current_setting('odeon.public_lookup', true) = 'on');
CREATE POLICY public_lookup ON editions FOR SELECT TO CURRENT_USER
  USING (current_setting('odeon.public_lookup', true) = 'on');
CREATE POLICY public_lookup ON layout_snapshots FOR SELECT TO CURRENT_USER
  USING (current_setting('odeon.public_lookup', true) = 'on');

-- Event slugs are unique per organization, not per install, so a slug can name several events.
CREATE FUNCTION odeon_public_event(p_slug text) RETURNS TABLE (org_id text, event_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM set_config('odeon.public_lookup', 'on', true);
  RETURN QUERY SELECT e.org_id, e.id FROM public.events e
    WHERE e.slug = p_slug AND e.deleted_at IS NULL;
  PERFORM set_config('odeon.public_lookup', '', true);
END
$$;

CREATE FUNCTION odeon_public_edition(p_id uuid) RETURNS TABLE (org_id text, event_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM set_config('odeon.public_lookup', 'on', true);
  RETURN QUERY SELECT ed.org_id, ed.event_id FROM public.editions ed
    WHERE ed.id = p_id AND ed.deleted_at IS NULL;
  PERFORM set_config('odeon.public_lookup', '', true);
END
$$;

-- Snapshot names are content hashes: two organizations holding the same name hold the same bytes.
CREATE FUNCTION odeon_public_snapshot(p_name text) RETURNS TABLE (org_id text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM set_config('odeon.public_lookup', 'on', true);
  RETURN QUERY SELECT s.org_id FROM public.layout_snapshots s WHERE s.name = p_name LIMIT 1;
  PERFORM set_config('odeon.public_lookup', '', true);
END
$$;

REVOKE EXECUTE ON FUNCTION odeon_public_event(text), odeon_public_edition(uuid), odeon_public_snapshot(text)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION odeon_public_event(text), odeon_public_edition(uuid), odeon_public_snapshot(text)
  TO odeon_app;

-- ---------------------------------------------------------------------------
-- Jobs
-- ---------------------------------------------------------------------------

-- Background jobs. graphile-worker's own tables live in the graphile_worker schema, which
-- the migrate step installs as the owner (src/worker-schema.ts). job_runs is the record of
-- resumable batch jobs ("runs"): their progress and the cursor to resume from.
--
-- A run belongs to one organization, or to the whole install when org_id is null (for example a
-- content upgrade that walks every organization). key makes starting a run idempotent: starting
-- the same (org_id, kind, key) twice returns the first run.
--
-- error holds a machine code, never a sentence: it is shown to users through the API.

CREATE TABLE job_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text REFERENCES organizations (id),
  kind text NOT NULL CHECK (kind ~ '^[a-z][a-z0-9_.]*$'),
  key text NOT NULL,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'succeeded', 'failed')),
  done bigint NOT NULL DEFAULT 0 CHECK (done >= 0),
  total bigint CHECK (total >= 0),
  cursor jsonb,
  error text CHECK (error ~ '^[a-z][a-z0-9_.]*$'),
  attempts integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz,
  UNIQUE (org_id, id),
  UNIQUE NULLS NOT DISTINCT (org_id, kind, key)
);
CREATE INDEX job_runs_org_created_idx ON job_runs (org_id, created_at DESC);

-- Tenant rows are visible and writable only inside withOrg for their organization.
ALTER TABLE job_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE job_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON job_runs
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- Instance rows (org_id null) hold no organization's data. They are visible only when no
-- organization is set, so withOrg never sees them and a listing for one organization never
-- includes them. The setting is null when never set and '' after a transaction-local set ended.
CREATE POLICY instance_runs ON job_runs
  USING (org_id IS NULL AND coalesce(current_setting('odeon.org_id', true), '') = '')
  WITH CHECK (org_id IS NULL AND coalesce(current_setting('odeon.org_id', true), '') = '');

-- ---------------------------------------------------------------------------
-- Translation
-- ---------------------------------------------------------------------------

-- Translation tracking, the glossary and interface string overrides.

-- 1. translation_state: metadata about each translatable value, never the value itself.
--
-- One row per (entity, field, locale) that holds a value written through a tracked path. entity_type
-- is the entity's snake_case name ('session', 'participant', 'collection_item', ...), and field the
-- document's top-level field (for a custom item, the x-odeon-translatable property of data).
--
-- value_hash is the hash of the value this locale holds. A translation also records the locale it
-- was translated from and the hash of that locale's value at the time (source_locale, source_hash);
-- a value written as an original has neither. So, for locale L of an event, with S the default
-- locale (or a translation's own source_locale):
--   missing:  a row for S and no row for L;
--   outdated: L's source_hash differs from the value_hash of L's source_locale row.
-- Both are answered from this table alone, in batches ordered by (entity_type, entity_id, field),
-- through translation_state_event_locale_idx and the primary key. The core computes hashes the same
-- way for every write (the canonical JSON of the value), so the hash covers links and details lists
-- too.
--
-- event_id is the owning event (an edition's for edition-owned entities), and null for media,
-- which belongs to the organization. Rows go away when their entity is deleted (trigger below).
CREATE TABLE translation_state (
  org_id text NOT NULL,
  event_id uuid,
  entity_type text NOT NULL CHECK (entity_type ~ '^[a-z][a-z_]*$'),
  entity_id uuid NOT NULL,
  field text NOT NULL,
  locale text NOT NULL,
  value_hash text NOT NULL,
  source_locale text,
  source_hash text,
  origin text NOT NULL CHECK (origin IN ('admin', 'api', 'mcp', 'import')),
  updated_by text REFERENCES users (id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, entity_type, entity_id, field, locale),
  CHECK ((source_locale IS NULL) = (source_hash IS NULL)),
  CHECK (source_locale <> locale),
  FOREIGN KEY (org_id, event_id) REFERENCES events (org_id, id)
);
CREATE INDEX translation_state_event_locale_idx
  ON translation_state (event_id, locale, entity_type, entity_id, field);
CREATE INDEX translation_state_org_locale_idx
  ON translation_state (org_id, locale, entity_type, entity_id, field) WHERE event_id IS NULL;

ALTER TABLE translation_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE translation_state FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON translation_state
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- A deleted entity has nothing left to translate. Restoring it leaves its values without state
-- rows until they are written again.
CREATE FUNCTION odeon_forget_translation_state() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM public.translation_state
    WHERE org_id = OLD.org_id AND entity_type = TG_ARGV[0] AND entity_id = OLD.id;
  RETURN NULL;
END
$$;

DO $$
DECLARE
  t text[];
BEGIN
  FOREACH t SLICE 1 IN ARRAY ARRAY[
      ['editions', 'edition'], ['sessions', 'session'], ['participants', 'participant'],
      ['activity_types', 'activity_type'], ['activities', 'activity'],
      ['places', 'place'], ['categories', 'category'], ['seasons', 'season'], ['tags', 'tag'],
      ['partners', 'partner'],
      ['promos', 'promo'], ['articles', 'article'], ['faqs', 'faq'], ['pages', 'page'], ['media', 'media'],
      ['collections', 'collection'], ['collection_items', 'collection_item']] LOOP
    EXECUTE format('CREATE TRIGGER %I AFTER UPDATE ON %I FOR EACH ROW
      WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
      EXECUTE FUNCTION odeon_forget_translation_state(%L)', t[1] || '_translations_deleted', t[1], t[2]);
    EXECUTE format('CREATE TRIGGER %I AFTER DELETE ON %I FOR EACH ROW
      EXECUTE FUNCTION odeon_forget_translation_state(%L)', t[1] || '_translations_removed', t[1], t[2]);
  END LOOP;
END
$$;

-- 2. Glossary: terms an organization keeps as they are, or translates a fixed way, per locale.
-- keep_locales lists the locales that keep the term unchanged; translations maps a locale to its
-- fixed translation. A locale is in one or the other, or neither (no rule).
CREATE TABLE glossary_terms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL REFERENCES organizations (id),
  term text NOT NULL CHECK (term <> ''),
  keep_locales text[] NOT NULL DEFAULT '{}',
  translations jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(translations) = 'object'),
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, term),
  CHECK (NOT (translations ?| keep_locales))
);

ALTER TABLE glossary_terms ENABLE ROW LEVEL SECURITY;
ALTER TABLE glossary_terms FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON glossary_terms
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- 3. Organizer overrides of interface strings, per event, catalog ('site' or 'app', the catalogs of
-- packages/i18n), locale and message id. They travel in the layout snapshot. value is an ICU
-- message, checked by the API against the message's variables.
CREATE TABLE string_overrides (
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  catalog text NOT NULL CHECK (catalog IN ('site', 'app')),
  locale text NOT NULL,
  message_id text NOT NULL,
  value text NOT NULL,
  updated_by text REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, event_id, catalog, locale, message_id),
  FOREIGN KEY (org_id, event_id) REFERENCES events (org_id, id)
);

ALTER TABLE string_overrides ENABLE ROW LEVEL SECURITY;
ALTER TABLE string_overrides FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON string_overrides
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- ---------------------------------------------------------------------------
-- Audit log
-- ---------------------------------------------------------------------------

-- Audit log: an append-only record of writes through the admin, the API, MCP, jobs and operator
-- tools. The admin's audit log screen reads it newest first, filtered by entity or actor.
--
-- actor_user_id is the user who acted, null for the system (a job without a user). It has no
-- foreign key on purpose: the record keeps the id after the user is deleted, and the database never
-- rewrites a row. client_name is the OAuth client of an MCP or API call. summary holds the
-- arguments or the diff, as the service layer chooses; it must not hold secrets. entity_id is text
-- so it can name rows whose ids are not uuids (members, invitations).
CREATE TABLE audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL REFERENCES organizations (id),
  actor_user_id text,
  source text NOT NULL CHECK (source IN ('admin', 'api', 'mcp', 'job', 'operator')),
  client_name text,
  action text NOT NULL CHECK (action ~ '^[a-z][a-z0-9_.]*$'),
  entity_type text CHECK (entity_type ~ '^[a-z][a-z_]*$'),
  entity_id text,
  summary jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(summary) = 'object'),
  request_id text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX audit_log_org_created_idx ON audit_log (org_id, created_at DESC, id DESC);
CREATE INDEX audit_log_entity_idx ON audit_log (org_id, entity_type, entity_id, created_at DESC)
  WHERE entity_id IS NOT NULL;
CREATE INDEX audit_log_actor_idx ON audit_log (org_id, actor_user_id, created_at DESC)
  WHERE actor_user_id IS NOT NULL;

ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON audit_log
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- The server may add and read entries, never change or remove them. Pruning old entries, when it
-- comes, runs as the owner.
REVOKE UPDATE, DELETE, TRUNCATE ON audit_log FROM odeon_app;

-- ---------------------------------------------------------------------------
-- Imports
-- ---------------------------------------------------------------------------

-- CSV and ICS imports, applied by a background job.

-- 1. import_refs: which row an external record became, so importing the same source again updates
-- that row instead of creating another. source names the origin as the importer chooses (a file
-- name the organizer confirms, "pretalx:<conference>"), external_id is the record's id there (an
-- ICS UID, a CSV id column). entity_id is not a foreign key: it names a row of the table entity_type
-- stands for, and the importer checks that the row is still there (it may have been deleted).
CREATE TABLE import_refs (
  org_id text NOT NULL REFERENCES organizations (id),
  source text NOT NULL CHECK (source <> ''),
  entity_type text NOT NULL CHECK (entity_type ~ '^[a-z][a-z_]*$'),
  external_id text NOT NULL,
  entity_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, source, entity_type, external_id)
);
CREATE INDEX import_refs_entity_idx ON import_refs (org_id, entity_type, entity_id);

ALTER TABLE import_refs ENABLE ROW LEVEL SECURITY;
ALTER TABLE import_refs FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON import_refs
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- 2. imports: one run of a CSV or ICS file into an event (and optionally one of its editions).
-- The uploaded file is a files row. mapping is how source columns map to fields, preview the
-- summary the preview step produced (null before it), counts what applying did (created, updated,
-- skipped, failed: the service names the keys). job_run_id is the job_runs row that applies it,
-- which holds progress and the error code.
--   uploaded -> previewed -> applying -> applied | failed
CREATE TABLE imports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  edition_id uuid,
  kind text NOT NULL CHECK (kind IN ('csv', 'ics')),
  file_id uuid NOT NULL,
  mapping jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(mapping) = 'object'),
  status text NOT NULL DEFAULT 'uploaded'
    CHECK (status IN ('uploaded', 'previewed', 'applying', 'applied', 'failed')),
  preview jsonb CHECK (jsonb_typeof(preview) = 'object'),
  counts jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(counts) = 'object'),
  job_run_id uuid,
  created_by text REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, event_id) REFERENCES events (org_id, id),
  FOREIGN KEY (org_id, event_id, edition_id) REFERENCES editions (org_id, event_id, id),
  FOREIGN KEY (org_id, file_id) REFERENCES files (org_id, id),
  FOREIGN KEY (org_id, job_run_id) REFERENCES job_runs (org_id, id)
);
CREATE INDEX imports_org_created_idx ON imports (org_id, created_at DESC);
CREATE INDEX imports_event_id_idx ON imports (event_id);

ALTER TABLE imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE imports FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON imports
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- 3. import_items: what each row of an applied import did.
--
-- import_refs maps (source, external id) to an item, but a source is shared by every import of the
-- same file, so it cannot say what one import did. import_items records it: per row of the file
-- the outcome and the item it created, updated or left unchanged (failed rows name no item), and
-- the related items the row created (places, tags, participants found by name with
-- `create: true`). The apply job writes a batch's rows in the batch's transaction, with its writes
-- and its cursor, so a batch that is redone records nothing twice. The preview, which
-- rolls back, records nothing.
--
-- Rows live as long as their import. entity_id is not a foreign key: like import_refs, it names a
-- row of the table entity_type stands for, which may since have been deleted.
--
-- seq is 0 for the row's own item (kind 'row') and 1, 2, ... for the related items it created, in
-- the order the row created them (kind 'related', outcome 'created'). errors is set for failed rows
-- only: a versioned document `{ "version": 1, "items": [{ "code", "field"?, "column"? }] }`, the
-- codes as the preview reports them. ref is the row's key in the file, when the mapping has one.
CREATE TABLE import_items (
  org_id text NOT NULL REFERENCES organizations (id),
  import_id uuid NOT NULL,
  row_number integer NOT NULL CHECK (row_number > 0),
  seq integer NOT NULL CHECK (seq >= 0),
  kind text NOT NULL CHECK (kind IN ('row', 'related')),
  outcome text NOT NULL CHECK (outcome IN ('created', 'updated', 'unchanged', 'failed')),
  entity_type text NOT NULL CHECK (entity_type ~ '^[a-z][a-z_]*$'),
  entity_id uuid,
  ref text,
  errors jsonb CHECK (errors IS NULL OR jsonb_typeof(errors) = 'object'),
  PRIMARY KEY (import_id, row_number, seq),
  FOREIGN KEY (org_id, import_id) REFERENCES imports (org_id, id) ON DELETE CASCADE,
  CHECK ((kind = 'row') = (seq = 0)),
  CHECK (kind = 'row' OR outcome = 'created'),
  CHECK ((outcome = 'failed') = (entity_id IS NULL)),
  CHECK ((outcome = 'failed') = (errors IS NOT NULL))
);
-- Listing one outcome of an import in row order; the primary key serves the unfiltered listing.
CREATE INDEX import_items_outcome_idx ON import_items (import_id, outcome, row_number, seq);

ALTER TABLE import_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE import_items FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON import_items
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- ---------------------------------------------------------------------------
-- OAuth provider
-- ---------------------------------------------------------------------------

-- OAuth 2.1 provider for MCP and API clients, and MCP confirmation tokens.
--
-- 1. Better Auth's @better-auth/oauth-provider tables. Generated once with Better Auth's
-- getMigrations for the options in apps/server/src/mcp/oauth.ts, then reformatted: plural
-- snake_case tables and snake_case columns through the plugin's field mapping.
-- apps/server/test/auth-schema.test.ts fails when Better Auth expects anything these lack.
--
-- These are instance-level identity tables like users and auth_sessions: Better Auth reads
-- them across organizations (a client registered by an MCP client belongs to no organization, and
-- a token is looked up before its organization is known), so they have no org_id and no RLS. The
-- organization a token or consent acts in is reference_id; the server checks the user's membership
-- in it on every request. Access and refresh tokens are stored as sha256 hashes, never in clear.
-- Array-valued fields are jsonb, as Better Auth generates them for Postgres.

CREATE TABLE oauth_clients (
  id text PRIMARY KEY,
  client_id text NOT NULL UNIQUE,
  client_secret text,
  client_discovery_id text,
  disabled boolean,
  skip_consent boolean,
  enable_end_session boolean,
  subject_type text,
  scopes jsonb,
  client_credentials_scopes jsonb,
  user_id text REFERENCES users (id) ON DELETE CASCADE,
  created_at timestamptz,
  updated_at timestamptz,
  name text,
  uri text,
  icon text,
  contacts jsonb,
  tos text,
  policy text,
  software_id text,
  software_version text,
  software_statement text,
  redirect_uris jsonb NOT NULL,
  post_logout_redirect_uris jsonb,
  backchannel_logout_uri text,
  backchannel_logout_session_required boolean,
  token_endpoint_auth_method text,
  application_type text,
  jwks text,
  jwks_uri text,
  grant_types jsonb,
  response_types jsonb,
  require_pkce boolean,
  dpop_bound_access_tokens boolean,
  reference_id text,
  metadata jsonb
);
CREATE INDEX oauth_clients_user_id_idx ON oauth_clients (user_id);

-- The protected resources tokens are issued for (RFC 8707): the server seeds <base>/mcp and
-- <base>/v1 on first use, inserting only rows that are missing.
CREATE TABLE oauth_resources (
  id text PRIMARY KEY,
  identifier text NOT NULL UNIQUE,
  name text NOT NULL,
  access_token_ttl integer,
  refresh_token_ttl integer,
  signing_algorithm text,
  signing_key_id text,
  allowed_scopes jsonb,
  custom_claims jsonb,
  dpop_bound_access_tokens_required boolean,
  disabled boolean,
  created_at timestamptz,
  updated_at timestamptz,
  policy_version integer,
  metadata jsonb
);

CREATE TABLE oauth_client_resources (
  id text PRIMARY KEY,
  client_id text NOT NULL REFERENCES oauth_clients (client_id) ON DELETE CASCADE,
  resource_id text NOT NULL REFERENCES oauth_resources (identifier) ON DELETE CASCADE,
  metadata jsonb,
  created_at timestamptz
);
CREATE INDEX oauth_client_resources_client_id_idx ON oauth_client_resources (client_id);
CREATE INDEX oauth_client_resources_resource_id_idx ON oauth_client_resources (resource_id);
CREATE UNIQUE INDEX oauth_client_resources_client_id_resource_id_uidx
  ON oauth_client_resources (client_id, resource_id);

CREATE TABLE oauth_refresh_tokens (
  id text PRIMARY KEY,
  token text NOT NULL UNIQUE,
  client_id text NOT NULL REFERENCES oauth_clients (client_id) ON DELETE CASCADE,
  session_id text REFERENCES auth_sessions (id) ON DELETE SET NULL,
  user_id text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  reference_id text,
  authorization_code_id text,
  resources jsonb,
  requested_user_info_claims jsonb,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL,
  revoked timestamptz,
  rotated_at timestamptz,
  rotation_replay_response text,
  rotation_replay_expires_at timestamptz,
  auth_time timestamptz,
  confirmation jsonb,
  scopes jsonb NOT NULL
);
CREATE INDEX oauth_refresh_tokens_client_id_idx ON oauth_refresh_tokens (client_id);
CREATE INDEX oauth_refresh_tokens_session_id_idx ON oauth_refresh_tokens (session_id);
CREATE INDEX oauth_refresh_tokens_user_id_idx ON oauth_refresh_tokens (user_id);
CREATE INDEX oauth_refresh_tokens_authorization_code_id_idx
  ON oauth_refresh_tokens (authorization_code_id);

CREATE TABLE oauth_access_tokens (
  id text PRIMARY KEY,
  token text NOT NULL UNIQUE,
  client_id text NOT NULL REFERENCES oauth_clients (client_id) ON DELETE CASCADE,
  session_id text REFERENCES auth_sessions (id) ON DELETE SET NULL,
  user_id text REFERENCES users (id) ON DELETE CASCADE,
  reference_id text,
  authorization_code_id text,
  resources jsonb,
  requested_user_info_claims jsonb,
  refresh_id text REFERENCES oauth_refresh_tokens (id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL,
  revoked timestamptz,
  confirmation jsonb,
  scopes jsonb NOT NULL
);
CREATE INDEX oauth_access_tokens_client_id_idx ON oauth_access_tokens (client_id);
CREATE INDEX oauth_access_tokens_session_id_idx ON oauth_access_tokens (session_id);
CREATE INDEX oauth_access_tokens_user_id_idx ON oauth_access_tokens (user_id);
CREATE INDEX oauth_access_tokens_authorization_code_id_idx
  ON oauth_access_tokens (authorization_code_id);
CREATE INDEX oauth_access_tokens_refresh_id_idx ON oauth_access_tokens (refresh_id);

CREATE TABLE oauth_consents (
  id text PRIMARY KEY,
  client_id text NOT NULL REFERENCES oauth_clients (client_id) ON DELETE CASCADE,
  user_id text REFERENCES users (id) ON DELETE CASCADE,
  reference_id text,
  resources jsonb,
  requested_user_info_claims jsonb,
  scopes jsonb NOT NULL,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);
CREATE INDEX oauth_consents_client_id_idx ON oauth_consents (client_id);
CREATE INDEX oauth_consents_user_id_idx ON oauth_consents (user_id);

-- Single-use client assertions (private_key_jwt key rotation, turned off here; Better Auth's schema
-- has the table either way).
CREATE TABLE oauth_client_assertions (
  id text PRIMARY KEY,
  expires_at timestamptz NOT NULL
);

-- 2. MCP confirmation tokens. A tool that publishes, unpublishes, schedules or deletes first returns
-- a preview and a token; calling it again with the token applies it. A row is one token, bound to
-- the user, the OAuth client, the organization, the tool and the exact arguments (args_hash, the
-- sha256 of their canonical JSON), and to the state the preview showed (state_hash). It is used
-- once (used_at) and expires after minutes. token_hash is the sha256 of the token; the token itself
-- is never stored. Expired rows are removed when the organization's next token is created.
CREATE TABLE mcp_confirmations (
  org_id text NOT NULL REFERENCES organizations (id),
  token_hash text NOT NULL,
  user_id text NOT NULL,
  client_id text NOT NULL,
  tool text NOT NULL CHECK (tool ~ '^[a-z][a-z0-9_]*$'),
  args_hash text NOT NULL,
  state_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, token_hash)
);
CREATE INDEX mcp_confirmations_expires_idx ON mcp_confirmations (org_id, expires_at);

ALTER TABLE mcp_confirmations ENABLE ROW LEVEL SECURITY;
ALTER TABLE mcp_confirmations FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON mcp_confirmations
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- ---------------------------------------------------------------------------
-- Translation imports
-- ---------------------------------------------------------------------------

-- XLIFF and CSV translation imports that run as a job.
--
-- A large import is applied by the `translations.import` batch job, whose payload holds ids only
-- (a payload never carries an organization's content). The parsed units wait here until
-- the job has applied them, and the job writes its result report here as it goes.
--
-- units is the list of parsed units, `[{ "id", "source", "target" }]`, in file order; the job
-- empties it once the import has finished, so the texts are not kept. report is what applying
-- did: counts per result and the units that were not written, with their codes. created_by,
-- source and scopes are the caller who started the import: the job checks that user's role in the
-- organization again before each batch, so a member removed meanwhile writes nothing more.
CREATE TABLE translation_imports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL REFERENCES organizations (id),
  event_id uuid NOT NULL,
  locale text NOT NULL,
  format text NOT NULL CHECK (format IN ('xliff', 'csv')),
  units jsonb NOT NULL CHECK (jsonb_typeof(units) = 'array'),
  unit_count integer NOT NULL CHECK (unit_count >= 0),
  report jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(report) = 'object'),
  job_run_id uuid,
  created_by text REFERENCES users (id) ON DELETE SET NULL,
  source text NOT NULL CHECK (source IN ('admin', 'api', 'mcp')),
  scopes text[],
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  FOREIGN KEY (org_id, event_id) REFERENCES events (org_id, id),
  FOREIGN KEY (org_id, job_run_id) REFERENCES job_runs (org_id, id)
);
CREATE INDEX translation_imports_org_created_idx ON translation_imports (org_id, created_at DESC);
CREATE INDEX translation_imports_event_id_idx ON translation_imports (event_id);

ALTER TABLE translation_imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE translation_imports FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON translation_imports
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- ---------------------------------------------------------------------------
-- Live feed notifications
-- ---------------------------------------------------------------------------

-- Live channel foundation: a notification on channel `odeon_feed` whenever a statement
-- writes rows of a served feed, so the server can tell SSE subscribers that a feed of their edition
-- changed (`GET /v1/live`).
--
-- The payload names the feed's scope and the collection, never content, and the writing
-- transaction's full id:
--   {"scope": "edition" | "event" | "org", "id": "<edition, event or organization id>",
--    "collection": "sessions" | ... | "collection:<key>", "xid": "<xid8, as text>"}
-- A feed serves a row only once every transaction older than the row's has ended (its cursor
-- stays under the snapshot's xmin), so the server holds the live event until
-- pg_snapshot_xmin(pg_current_snapshot()) has passed `xid`. It stays far below Postgres'
-- 8000-byte limit: ids, a feed name, a 64-bit number, and a collection key of at most 1000 bytes
-- (a longer key gets no notification).
--
-- Statement-level triggers with transition tables: one notification per scope and collection a
-- statement touched, however many rows it wrote. Postgres drops a notification whose channel and
-- payload equal one already sent in the same transaction, so a transaction notifies each
-- (scope, collection) once, and nothing at all if it rolls back. Notifications are delivered at
-- commit. Postgres does not allow transition tables on a trigger with more than one event, so
-- each table gets three triggers, and the function reads the rows as `changed` in each.
--
-- Feeds served from another row follow from the touch triggers: a participant's write touches its
-- lineup entries (`participants` feed) and the sessions naming it, an activity's its entries
-- (`activities`) and sessions, a place's, a partner's or a promo's its entries (`places`,
-- `partners`, `promos`), and session_participants and session_activities touch their session. odeon_feed_rebase() turns user triggers off, so a restore sends nothing.

CREATE FUNCTION odeon_notify_feed() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  r record;
  x text := pg_current_xact_id()::text;
BEGIN
  IF TG_ARGV[0] = 'collection_items' THEN
    -- Custom items are served as `collection:<key>` of their event. The collection is in the
    -- same organization, so the writer's withOrg sees it.
    FOR r IN
      SELECT DISTINCT c.event_id::text AS id, 'collection:' || c.key AS collection
      FROM changed ch JOIN public.collections c ON c.id = ch.collection_id
      WHERE octet_length(c.key) <= 1000
    LOOP
      PERFORM pg_notify('odeon_feed', json_build_object(
        'scope', 'event', 'id', r.id, 'collection', r.collection, 'xid', x)::text);
    END LOOP;
  ELSE
    FOR r IN EXECUTE format('SELECT DISTINCT %I::text AS id FROM changed', TG_ARGV[2]) LOOP
      PERFORM pg_notify('odeon_feed', json_build_object(
        'scope', TG_ARGV[1], 'id', r.id, 'collection', TG_ARGV[0], 'xid', x)::text);
    END LOOP;
  END IF;
  RETURN NULL;
END
$$;

-- Arguments: the feed (or `collection_items`), the scope kind, the scope column.
DO $$
DECLARE
  f record;
BEGIN
  FOR f IN SELECT * FROM (VALUES
    ('sessions', 'sessions', 'edition', 'edition_id'),
    ('lineup_entries', 'participants', 'edition', 'edition_id'),
    ('activity_entries', 'activities', 'edition', 'edition_id'),
    ('activity_types', 'activity-types', 'event', 'event_id'),
    ('place_entries', 'places', 'edition', 'edition_id'),
    ('partner_entries', 'partners', 'edition', 'edition_id'),
    ('promo_entries', 'promos', 'edition', 'edition_id'),
    ('categories', 'categories', 'event', 'event_id'),
    ('seasons', 'seasons', 'event', 'event_id'),
    ('faqs', 'faqs', 'event', 'event_id'),
    ('tags', 'tags', 'event', 'event_id'),
    ('articles', 'articles', 'event', 'event_id'),
    ('media', 'media', 'org', 'org_id'),
    ('collections', 'collections', 'event', 'event_id'),
    ('collection_items', 'collection_items', 'event', 'event_id')
  ) AS v (tbl, feed, scope, col)
  LOOP
    EXECUTE format(
      'CREATE TRIGGER %I AFTER INSERT ON public.%I REFERENCING NEW TABLE AS changed '
      'FOR EACH STATEMENT EXECUTE FUNCTION odeon_notify_feed(%L, %L, %L)',
      f.tbl || '_notify_insert', f.tbl, f.feed, f.scope, f.col);
    EXECUTE format(
      'CREATE TRIGGER %I AFTER UPDATE ON public.%I REFERENCING NEW TABLE AS changed '
      'FOR EACH STATEMENT EXECUTE FUNCTION odeon_notify_feed(%L, %L, %L)',
      f.tbl || '_notify_update', f.tbl, f.feed, f.scope, f.col);
    EXECUTE format(
      'CREATE TRIGGER %I AFTER DELETE ON public.%I REFERENCING OLD TABLE AS changed '
      'FOR EACH STATEMENT EXECUTE FUNCTION odeon_notify_feed(%L, %L, %L)',
      f.tbl || '_notify_delete', f.tbl, f.feed, f.scope, f.col);
  END LOOP;
END
$$;

-- The `pages` feed serves live_item, so the live channel hears a page only when that changes:
-- publish, rollback and unpublish write it on every page that enters or leaves the live version.
-- A draft save does not change what the feed serves, nor does creating a page (it has no
-- live_item) or removing one (deleted_at is set), so pages has none of the statement triggers
-- above. Postgres has no transition tables for a trigger with a column list, so this one is per
-- row; equal notifications of one transaction are sent once.
CREATE FUNCTION odeon_notify_pages_live() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('odeon_feed',
    json_build_object('scope', 'event', 'id', NEW.event_id::text, 'collection', 'pages',
      'xid', pg_current_xact_id()::text)::text);
  RETURN NULL;
END
$$;

CREATE TRIGGER pages_notify_live AFTER UPDATE OF live_item ON pages FOR EACH ROW
  WHEN (OLD.live_item IS DISTINCT FROM NEW.live_item)
  EXECUTE FUNCTION odeon_notify_pages_live();

-- ---------------------------------------------------------------------------
-- Search
-- ---------------------------------------------------------------------------

-- Text search on management lists: `GET /v1/{resource}?q=...`.
--
-- What is searched: the fields that name an item (field metadata `searchable` in
-- @openodeon/schema): names, titles, slugs, a session's label, a participant's sort name, an FAQ's
-- question, a media item's alt text and credit, the key of a custom collection and the strings of
-- a custom item's or an activity's `data`.
-- Long bodies (bios, descriptions, article bodies, answers) are not.
--
-- Text search configurations, one per locale plus unaccent:
-- - odeon_simple: no stemming and no stop words, accents removed, lowercased. Every value is
--   indexed with it, whatever its locale, so an exact name (often not a dictionary word) and every
--   prefix of its words match, in any locale, including the many Postgres has no configuration for.
-- - odeon_english, odeon_french, odeon_spanish, odeon_german, odeon_italian, odeon_dutch,
--   odeon_portuguese: the launch languages, Postgres' own with unaccent before the stemmer. A
--   translatable value is also indexed with its locale's language (odeon_search_config), so
--   "concerts" finds "concert".
--
-- Why a table of terms and not a GIN index on the content tables: the server reads as odeon_app,
-- under row-level security. Postgres then uses an index only for leakproof operators,
-- and neither `@@` nor any function of an index expression is leakproof (only a superuser can mark
-- one so). A GIN index would never be used. search_terms holds each row's lexemes as plain text,
-- one per line, and its btree serves `term = $1` and `term ^@ $1` (prefix), which are leakproof.
--
-- Nothing is written to content rows: no change of updated_at, no feed touch or notification.
-- search_terms is kept by AFTER triggers on each searched table (odeon_search_sync, from the write
-- itself, whatever the write path).
--
-- unaccent is a trusted extension (Postgres 13 and later): the database owner creates it without
-- being a superuser. Its dictionary is looked up in whichever schema holds the extension, in case
-- a managed Postgres installed it elsewhere already. Configurations keep the dictionary's oid, so
-- nothing depends on the search_path at run time; the functions pin theirs.

CREATE EXTENSION IF NOT EXISTS unaccent;

DO $$
DECLARE
  dict text;
  lang text;
BEGIN
  SELECT quote_ident(n.nspname) || '.unaccent' INTO STRICT dict
  FROM pg_catalog.pg_extension e JOIN pg_catalog.pg_namespace n ON n.oid = e.extnamespace
  WHERE e.extname = 'unaccent';

  CREATE TEXT SEARCH CONFIGURATION public.odeon_simple (COPY = pg_catalog.simple);
  EXECUTE format(
    'ALTER TEXT SEARCH CONFIGURATION public.odeon_simple ALTER MAPPING FOR '
    'word, hword, hword_part, numword, numhword, hword_numpart WITH %s, pg_catalog.simple', dict);

  FOREACH lang IN ARRAY ARRAY['english', 'french', 'spanish', 'german', 'italian', 'dutch',
                              'portuguese'] LOOP
    EXECUTE format('CREATE TEXT SEARCH CONFIGURATION public.%I (COPY = pg_catalog.%I)',
      'odeon_' || lang, lang);
    EXECUTE format(
      'ALTER TEXT SEARCH CONFIGURATION public.%I ALTER MAPPING FOR word, hword, hword_part '
      'WITH %s, pg_catalog.%I', 'odeon_' || lang, dict, lang || '_stem');
    EXECUTE format(
      'ALTER TEXT SEARCH CONFIGURATION public.%I ALTER MAPPING FOR '
      'numword, numhword, hword_numpart WITH %s, pg_catalog.simple', 'odeon_' || lang, dict);
  END LOOP;
END
$$;

-- The configuration of a BCP 47 locale: its language's, or odeon_simple.
CREATE FUNCTION odeon_search_config(locale text) RETURNS regconfig
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE lower(split_part(locale, '-', 1))
    WHEN 'en' THEN 'public.odeon_english'
    WHEN 'fr' THEN 'public.odeon_french'
    WHEN 'es' THEN 'public.odeon_spanish'
    WHEN 'de' THEN 'public.odeon_german'
    WHEN 'it' THEN 'public.odeon_italian'
    WHEN 'nl' THEN 'public.odeon_dutch'
    WHEN 'pt' THEN 'public.odeon_portuguese'
    ELSE 'public.odeon_simple'
  END::regconfig
$$;

-- Bounds: the first 1,000 characters of a value and 200 values per field are indexed, so a row
-- cannot produce an unbounded number of terms. Names are far shorter.

-- A plain text value (a slug, a sort name, a collection key): its odeon_simple lexemes.
CREATE FUNCTION odeon_search_text(v text) RETURNS text[]
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN v IS NULL THEN '{}'::text[]
    ELSE tsvector_to_array(to_tsvector('public.odeon_simple'::regconfig, left(v, 1000))) END
$$;

-- A translatable value, {locale: value}: every string with odeon_simple and with its locale's
-- configuration.
CREATE FUNCTION odeon_search_tr(v jsonb) RETURNS text[]
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(array_agg(DISTINCT l), '{}')
  FROM (
    SELECT e.key, left(e.value #>> '{}', 1000) AS s
    FROM jsonb_each(CASE WHEN jsonb_typeof(v) = 'object' THEN v ELSE '{}' END) e
    WHERE jsonb_typeof(e.value) = 'string'
    LIMIT 200
  ) x
  CROSS JOIN LATERAL unnest(
    tsvector_to_array(to_tsvector('public.odeon_simple'::regconfig, x.s))
    || tsvector_to_array(to_tsvector(public.odeon_search_config(x.key), x.s))) l
$$;

-- A custom collection item's or an activity's data: its top-level strings with odeon_simple, uuids (references)
-- left out, and its top-level objects as translatable values (x-odeon-translatable properties).
CREATE FUNCTION odeon_search_data(v jsonb) RETURNS text[]
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(array_agg(DISTINCT l), '{}')
  FROM (
    SELECT e.value
    FROM jsonb_each(CASE WHEN jsonb_typeof(v) = 'object' THEN v ELSE '{}' END) e
    WHERE jsonb_typeof(e.value) IN ('string', 'object')
      AND NOT (e.value #>> '{}') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    LIMIT 200
  ) x
  CROSS JOIN LATERAL unnest(
    CASE jsonb_typeof(x.value)
      WHEN 'string' THEN public.odeon_search_text(x.value #>> '{}')
      ELSE public.odeon_search_tr(x.value)
    END) l
$$;

-- The terms of a row (as to_jsonb gives it) from its searched columns, each `<kind>:<column>`
-- with kind `tr` (translatable), `data` (a collection item's data) or `text`.
CREATE FUNCTION odeon_search_terms(r jsonb, columns text[]) RETURNS text[]
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(array_agg(DISTINCT l), '{}')
  FROM unnest(columns) c
  CROSS JOIN LATERAL unnest(CASE split_part(c, ':', 1)
    WHEN 'tr' THEN public.odeon_search_tr(r -> split_part(c, ':', 2))
    WHEN 'data' THEN public.odeon_search_data(r -> split_part(c, ':', 2))
    ELSE public.odeon_search_text(r ->> split_part(c, ':', 2))
  END) l
$$;

-- One line per term of a searched row: `entity` is its table, `id` its id. Derived data: the
-- triggers below write it, nothing else does. Deleted (tombstoned) rows keep
-- their terms, so `deleted=true` lists can be searched; a row's hard delete removes them.
CREATE TABLE search_terms (
  org_id text NOT NULL,
  entity text NOT NULL,
  id uuid NOT NULL,
  -- Byte order, so a prefix is a btree range whatever the database's collation.
  term text COLLATE "C" NOT NULL,
  PRIMARY KEY (org_id, entity, term, id)
);
CREATE INDEX search_terms_id_idx ON search_terms (id);

ALTER TABLE search_terms ENABLE ROW LEVEL SECURITY;
ALTER TABLE search_terms FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON search_terms
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- Keeps a row's terms: its arguments are the row's searched columns (`<kind>:<column>`). An update
-- that leaves them as they were changes nothing; otherwise only the terms that changed are written.
CREATE FUNCTION odeon_search_sync() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  r jsonb;
  o jsonb;
  terms text[];
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM public.search_terms WHERE id = OLD.id AND entity = TG_TABLE_NAME;
    RETURN NULL;
  END IF;
  r := to_jsonb(NEW);
  IF TG_OP = 'UPDATE' THEN
    o := to_jsonb(OLD);
    IF NOT EXISTS (
      SELECT 1 FROM unnest(TG_ARGV) c
      WHERE (r -> split_part(c, ':', 2)) IS DISTINCT FROM (o -> split_part(c, ':', 2))
    ) THEN
      RETURN NULL;
    END IF;
  END IF;
  terms := public.odeon_search_terms(r, TG_ARGV);
  IF TG_OP = 'UPDATE' THEN
    DELETE FROM public.search_terms
    WHERE id = NEW.id AND entity = TG_TABLE_NAME AND term <> ALL (terms);
  END IF;
  INSERT INTO public.search_terms (org_id, entity, id, term)
  SELECT NEW.org_id, TG_TABLE_NAME, NEW.id, t FROM unnest(terms) t
  ON CONFLICT DO NOTHING;
  RETURN NULL;
END
$$;

-- One trigger per searched table, its arguments from the resource definition
-- (searchTriggerSql in packages/core/src/resources/search.ts prints these statements; a test
-- checks that every searchable resource has its trigger with these arguments).
CREATE TRIGGER events_search AFTER INSERT OR DELETE OR UPDATE OF name, slug ON events
FOR EACH ROW EXECUTE FUNCTION odeon_search_sync('tr:name', 'text:slug');
CREATE TRIGGER editions_search AFTER INSERT OR DELETE OR UPDATE OF name ON editions
FOR EACH ROW EXECUTE FUNCTION odeon_search_sync('tr:name');
CREATE TRIGGER sessions_search AFTER INSERT OR DELETE OR UPDATE OF label ON sessions
FOR EACH ROW EXECUTE FUNCTION odeon_search_sync('tr:label');
CREATE TRIGGER activity_types_search AFTER INSERT OR DELETE OR UPDATE OF name ON activity_types
FOR EACH ROW EXECUTE FUNCTION odeon_search_sync('tr:name');
CREATE TRIGGER activities_search AFTER INSERT OR DELETE OR UPDATE OF title, slug, data
ON activities FOR EACH ROW EXECUTE FUNCTION odeon_search_sync('tr:title', 'tr:slug', 'data:data');
CREATE TRIGGER participants_search AFTER INSERT OR DELETE OR UPDATE OF name, slug, sort_name
ON participants
FOR EACH ROW EXECUTE FUNCTION odeon_search_sync('tr:name', 'tr:slug', 'text:sort_name');
CREATE TRIGGER places_search AFTER INSERT OR DELETE OR UPDATE OF name, slug ON places
FOR EACH ROW EXECUTE FUNCTION odeon_search_sync('tr:name', 'tr:slug');
CREATE TRIGGER categories_search AFTER INSERT OR DELETE OR UPDATE OF name ON categories
FOR EACH ROW EXECUTE FUNCTION odeon_search_sync('tr:name');
CREATE TRIGGER seasons_search AFTER INSERT OR DELETE OR UPDATE OF name ON seasons
FOR EACH ROW EXECUTE FUNCTION odeon_search_sync('tr:name');
CREATE TRIGGER tags_search AFTER INSERT OR DELETE OR UPDATE OF name ON tags
FOR EACH ROW EXECUTE FUNCTION odeon_search_sync('tr:name');
CREATE TRIGGER partners_search AFTER INSERT OR DELETE OR UPDATE OF name ON partners
FOR EACH ROW EXECUTE FUNCTION odeon_search_sync('tr:name');
CREATE TRIGGER promos_search AFTER INSERT OR DELETE OR UPDATE OF name ON promos
FOR EACH ROW EXECUTE FUNCTION odeon_search_sync('text:name');
CREATE TRIGGER articles_search AFTER INSERT OR DELETE OR UPDATE OF slug, title ON articles
FOR EACH ROW EXECUTE FUNCTION odeon_search_sync('tr:slug', 'tr:title');
CREATE TRIGGER faqs_search AFTER INSERT OR DELETE OR UPDATE OF question ON faqs
FOR EACH ROW EXECUTE FUNCTION odeon_search_sync('tr:question');
CREATE TRIGGER pages_search AFTER INSERT OR DELETE OR UPDATE OF slug, title ON pages
FOR EACH ROW EXECUTE FUNCTION odeon_search_sync('tr:slug', 'tr:title');
CREATE TRIGGER media_search AFTER INSERT OR DELETE OR UPDATE OF alt, credit ON media
FOR EACH ROW EXECUTE FUNCTION odeon_search_sync('tr:alt', 'tr:credit');
CREATE TRIGGER collections_search AFTER INSERT OR DELETE OR UPDATE OF key, name ON collections
FOR EACH ROW EXECUTE FUNCTION odeon_search_sync('text:key', 'tr:name');
CREATE TRIGGER collection_items_search AFTER INSERT OR DELETE OR UPDATE OF data
ON collection_items FOR EACH ROW EXECUTE FUNCTION odeon_search_sync('data:data');

-- ---------------------------------------------------------------------------
-- Sites
-- ---------------------------------------------------------------------------

-- The website of an event: its draft site document and its published versions. The
-- blocks of its pages are on the pages table.

-- 1. Published versions. Publishing freezes the site document, the pages of the version with
-- their blocks and the event's string overrides into one body, for every locale.
-- version counts from 1 per event. content_hash is the sha256 of the body's canonical JSON, as
-- stored: a publish whose body hashes like the live version writes nothing. diff_summary is the
-- diff against the version that was live. created_by has no foreign key, like audit_log: the row
-- keeps the id after the user is deleted.
CREATE TABLE site_versions (
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  version integer NOT NULL CHECK (version >= 1),
  body jsonb NOT NULL CHECK (jsonb_typeof(body) = 'object'),
  schema_version integer NOT NULL,
  content_hash text NOT NULL CHECK (content_hash ~ '^[0-9a-f]{64}$'),
  diff_summary jsonb NOT NULL CHECK (jsonb_typeof(diff_summary) = 'object'),
  note text,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, event_id, version),
  FOREIGN KEY (org_id, event_id) REFERENCES events (org_id, id)
);

ALTER TABLE site_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_versions FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON site_versions
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- A version is never rewritten or deleted: the server may add and read them. Pruning, when it
-- comes, runs as the owner.
REVOKE UPDATE, DELETE, TRUNCATE ON site_versions FROM odeon_app;

-- 2. The site document: one per event, created by the first write. doc is the `Site` entity with
-- its translations inline; schema_version repeats the document's own. live_version names the
-- published version, one of its event's versions; null means nothing is published. No feed
-- columns: a site document is never served as a feed, a snapshot carries its flattened parts.
CREATE TABLE sites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  doc jsonb NOT NULL CHECK (jsonb_typeof(doc) = 'object'),
  schema_version integer NOT NULL,
  live_version integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  UNIQUE (org_id, event_id),
  FOREIGN KEY (org_id, event_id) REFERENCES events (org_id, id),
  CONSTRAINT sites_live_version_fkey FOREIGN KEY (org_id, event_id, live_version)
    REFERENCES site_versions (org_id, event_id, version)
);

ALTER TABLE sites ENABLE ROW LEVEL SECURITY;
ALTER TABLE sites FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON sites
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- Translation state of a removed site document goes with it. A site row has no deleted_at.
CREATE TRIGGER sites_translations_removed AFTER DELETE ON sites FOR EACH ROW
  EXECUTE FUNCTION odeon_forget_translation_state('site');

-- ---------------------------------------------------------------------------
-- Apps
-- ---------------------------------------------------------------------------

-- The native app of an event: its draft app document, its published versions and its operational
-- controls, and the capability sets app binaries have announced. Published on its own, like the
-- site but independently of it.

-- 1. Published versions, as site_versions: the app document and the event's overrides of the app
-- catalog, frozen into one body for every locale.
CREATE TABLE app_versions (
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  version integer NOT NULL CHECK (version >= 1),
  body jsonb NOT NULL CHECK (jsonb_typeof(body) = 'object'),
  schema_version integer NOT NULL,
  content_hash text NOT NULL CHECK (content_hash ~ '^[0-9a-f]{64}$'),
  diff_summary jsonb NOT NULL CHECK (jsonb_typeof(diff_summary) = 'object'),
  note text,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, event_id, version),
  FOREIGN KEY (org_id, event_id) REFERENCES events (org_id, id)
);

ALTER TABLE app_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_versions FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON app_versions
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- A version is never rewritten or deleted, as site_versions.
REVOKE UPDATE, DELETE, TRUNCATE ON app_versions FROM odeon_app;

-- 2. The app document: one per event, created by the first write of the document or of the
-- controls. doc is the `App` entity with its translations inline (its screens and their blocks
-- included); live_version names the published version, null while the festival pack's default
-- app is served. controls are the `AppControls`: build numbers, maintenance mode and kill
-- switches, which are not versioned and apply when written. updated_at moves with doc,
-- controls_updated_at with controls: each is the If-Match of its own writes.
CREATE TABLE apps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  doc jsonb NOT NULL CHECK (jsonb_typeof(doc) = 'object'),
  schema_version integer NOT NULL,
  live_version integer,
  controls jsonb NOT NULL CHECK (jsonb_typeof(controls) = 'object'),
  controls_updated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, event_id),
  FOREIGN KEY (org_id, event_id) REFERENCES events (org_id, id),
  CONSTRAINT apps_live_version_fkey FOREIGN KEY (org_id, event_id, live_version)
    REFERENCES app_versions (org_id, event_id, version)
);

ALTER TABLE apps ENABLE ROW LEVEL SECURITY;
ALTER TABLE apps FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON apps
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- Translation state of a removed app goes with it: the document's leaves are tracked
-- under entity type 'app', the maintenance message's under 'app_controls', both with the row's id.
-- An app row has no deleted_at.
CREATE TRIGGER apps_translations_removed AFTER DELETE ON apps FOR EACH ROW
  EXECUTE FUNCTION odeon_forget_translation_state('app');
CREATE TRIGGER apps_controls_translations_removed AFTER DELETE ON apps FOR EACH ROW
  EXECUTE FUNCTION odeon_forget_translation_state('app_controls');

-- 3. Capability sets by hash, install-wide. A pointer request that lists its block types records
-- them under capsHash (the sha256 of the sorted types joined by a newline); a later request from
-- the same binary may send only the hash in X-Odeon-Client. No organization's data: a hash and the
-- block types it stands for.
CREATE TABLE client_capabilities (
  caps_hash text PRIMARY KEY CHECK (caps_hash ~ '^[0-9a-f]{64}$'),
  block_types text[] NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Site routing
-- ---------------------------------------------------------------------------

-- Website routing: the hostnames an event's site answers at, per-organization limits and the
-- products each event has.

-- 1. Hostnames.
--
-- kind 'platform': hostname is one DNS label; the event answers at {label}.{ODEON_SITE_BASE_DOMAIN}
-- when the operator set one. Every event has exactly one, always verified.
-- kind 'custom': hostname is the full name, lowercase, punycode.
--
-- A name routes, and is held, from the moment it is verified: verified_at stays when a verified
-- name later turns 'error' after failed checks, so it keeps routing. A name that was never
-- verified ('pending', or 'error' with 'taken' or 'dns_timeout') has no verified_at and holds
-- nothing. site_domains_hostname_key therefore gives a name to one event across the whole
-- install, while several organizations may ask for the same name: the first to verify gets it.
-- Rows are hard-deleted, which frees the name at once.
CREATE TABLE site_domains (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('platform', 'custom')),
  hostname text NOT NULL,
  is_primary boolean NOT NULL DEFAULT false,
  status text NOT NULL CHECK (status IN ('pending', 'verified', 'error')),
  status_detail text
    CHECK (status_detail IN ('dns_missing', 'dns_mismatch', 'txt_missing', 'taken', 'dns_timeout')),
  verified_at timestamptz,
  checked_at timestamptz,
  -- Failed daily checks in a row of a verified name.
  failures integer NOT NULL DEFAULT 0 CHECK (failures >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, event_id) REFERENCES events (org_id, id),
  CONSTRAINT site_domains_hostname_check CHECK (
    hostname = lower(hostname) AND length(hostname) <= 253 AND CASE kind
      WHEN 'platform' THEN hostname ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$'
      ELSE hostname ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'
    END),
  CONSTRAINT site_domains_platform_check
    CHECK (kind = 'custom' OR (status = 'verified' AND NOT is_primary)),
  CONSTRAINT site_domains_verified_check CHECK (
    (status <> 'verified' OR verified_at IS NOT NULL)
    AND (status <> 'pending' OR verified_at IS NULL)),
  CONSTRAINT site_domains_primary_check CHECK (NOT is_primary OR verified_at IS NOT NULL)
);
CREATE UNIQUE INDEX site_domains_hostname_key ON site_domains (hostname)
  WHERE verified_at IS NOT NULL;
CREATE UNIQUE INDEX site_domains_event_hostname_key ON site_domains (event_id, hostname);
CREATE UNIQUE INDEX site_domains_platform_key ON site_domains (event_id) WHERE kind = 'platform';
CREATE UNIQUE INDEX site_domains_primary_key ON site_domains (event_id) WHERE is_primary;

ALTER TABLE site_domains ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_domains FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON site_domains
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- 2. Public lookups: security-definer functions that read across organizations for the owner
-- role only, and only while odeon.public_lookup is on. They return ids and a status, never
-- content.
CREATE POLICY public_lookup ON site_domains FOR SELECT TO CURRENT_USER
  USING (current_setting('odeon.public_lookup', true) = 'on');

-- The live event a routed name belongs to. p_hostname is a platform label or a full custom name.
CREATE FUNCTION odeon_public_site_host(p_kind text, p_hostname text)
  RETURNS TABLE (org_id text, event_id uuid, status text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM set_config('odeon.public_lookup', 'on', true);
  RETURN QUERY SELECT d.org_id, d.event_id, d.status
    FROM public.site_domains d JOIN public.events e ON e.id = d.event_id
    WHERE d.kind = p_kind AND d.hostname = p_hostname AND d.verified_at IS NOT NULL
      AND e.deleted_at IS NULL;
  PERFORM set_config('odeon.public_lookup', '', true);
END
$$;

-- An event id is unique across the install, unlike a slug (odeon_public_event).
CREATE FUNCTION odeon_public_event_by_id(p_id uuid) RETURNS TABLE (org_id text, event_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM set_config('odeon.public_lookup', 'on', true);
  RETURN QUERY SELECT e.org_id, e.id FROM public.events e
    WHERE e.id = p_id AND e.deleted_at IS NULL;
  PERFORM set_config('odeon.public_lookup', '', true);
END
$$;

-- 3. A platform label an event gave up, by a rename or with its row. A customer's name may still
-- follow it (a CNAME to the platform hostname proves a custom domain), so no event of another
-- organization ever gets it: whoever took it could claim that customer's name. The organization
-- that held it may use it again. organization_id has no foreign key: the label stays reserved
-- after its organization is deleted, and an organization imported again, with its id, finds its
-- labels.
CREATE TABLE site_retired_labels (
  label text PRIMARY KEY,
  organization_id text NOT NULL,
  retired_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON site_retired_labels FROM odeon_app;

-- The platform hostname of an event: its slug, with -2, -3 and so on when another event of the
-- install has the label or gave it up. Labels are unique across organizations, so the free one is
-- found with owner rights; one writer at a time, so two events created together do not pick the
-- same.
CREATE FUNCTION odeon_site_platform_label(p_base text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  base text := rtrim(left(p_base, 55), '-');
  candidate text := base;
  n integer := 1;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('odeon_site_platform_label'));
  PERFORM set_config('odeon.public_lookup', 'on', true);
  WHILE EXISTS (SELECT 1 FROM public.site_domains d WHERE d.kind = 'platform' AND d.hostname = candidate)
    OR EXISTS (SELECT 1 FROM public.site_retired_labels r WHERE r.label = candidate)
  LOOP
    n := n + 1;
    candidate := base || '-' || n;
  END LOOP;
  PERFORM set_config('odeon.public_lookup', '', true);
  RETURN candidate;
END
$$;

REVOKE EXECUTE ON FUNCTION odeon_public_site_host(text, text), odeon_public_event_by_id(uuid),
  odeon_site_platform_label(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION odeon_public_site_host(text, text), odeon_public_event_by_id(uuid),
  odeon_site_platform_label(text) TO odeon_app;

-- The platform row is created with the event, by a trigger, so every write path gets one.
CREATE FUNCTION odeon_event_site_domain() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.site_domains (org_id, event_id, kind, hostname, status, verified_at)
  VALUES (NEW.org_id, NEW.id, 'platform', public.odeon_site_platform_label(NEW.slug), 'verified',
    now());
  RETURN NULL;
END
$$;

CREATE TRIGGER events_site_domain AFTER INSERT ON events
FOR EACH ROW EXECUTE FUNCTION odeon_event_site_domain();

-- Keeps site_retired_labels: a platform label that another organization gave up is refused like
-- a name that is taken, one the organization itself gave up is free for its events again, and the
-- label a row leaves is retired. With owner rights, since the server's role has none on the table.
CREATE FUNCTION odeon_site_label_claim() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.kind <> 'platform' THEN RETURN NEW; END IF;
  IF EXISTS (SELECT 1 FROM public.site_retired_labels r
      WHERE r.label = NEW.hostname AND r.organization_id <> NEW.org_id) THEN
    RAISE EXCEPTION 'platform label % was another organization''s', NEW.hostname
      USING ERRCODE = 'unique_violation', CONSTRAINT = 'site_domains_hostname_key';
  END IF;
  DELETE FROM public.site_retired_labels r WHERE r.label = NEW.hostname;
  RETURN NEW;
END
$$;

CREATE FUNCTION odeon_site_label_retire() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF OLD.kind = 'platform' AND (TG_OP = 'DELETE' OR NEW.hostname <> OLD.hostname) THEN
    INSERT INTO public.site_retired_labels (label, organization_id)
    VALUES (OLD.hostname, OLD.org_id)
    ON CONFLICT (label) DO UPDATE
      SET organization_id = EXCLUDED.organization_id, retired_at = now();
  END IF;
  RETURN NULL;
END
$$;

REVOKE EXECUTE ON FUNCTION odeon_site_label_claim(), odeon_site_label_retire() FROM PUBLIC;

CREATE TRIGGER site_domains_label_claim BEFORE INSERT OR UPDATE OF hostname ON site_domains
FOR EACH ROW EXECUTE FUNCTION odeon_site_label_claim();
CREATE TRIGGER site_domains_label_retire AFTER UPDATE OF hostname OR DELETE ON site_domains
FOR EACH ROW EXECUTE FUNCTION odeon_site_label_retire();

-- 4. Per-organization limits: overrides of the install's defaults, which
-- instance_settings holds as limits.<key> (absent: no limit). The operator writes them, with owner
-- rights (`odeon limits`) or through the operator API (`PUT /v1/instance/organizations/{id}/limits`,
-- which the server's role writes inside the organization's withOrg). No route of an organization
-- writes them. storage_bytes needs a bigint.
CREATE TABLE organization_limits (
  org_id text NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  key text NOT NULL
    CHECK (key IN ('custom_domains', 'storage_bytes', 'events', 'members', 'live_streams')),
  value bigint NOT NULL CHECK (value >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, key)
);

ALTER TABLE organization_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE organization_limits FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON organization_limits
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- 5. Products per event: whether the event has its website (`site`), its app (`app`) and native
-- ticket sales (`tickets`). A row is the operator's override for one event and product; without
-- one the install's default applies, `products.default` in instance_settings (the list of
-- products on, absent: all on, what a self-hoster gets). The operator writes them, with owner rights (`odeon products`) or through
-- the operator API (`PUT /v1/instance/organizations/{id}/events/{eventId}/products`, which the
-- server's role writes inside the organization's withOrg). No route of an organization writes
-- them. A product off keeps everything of it: the server refuses its writes and publishing, and
-- what is live stays live.
CREATE TABLE event_products (
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  product text NOT NULL CHECK (product IN ('site', 'app', 'tickets')),
  enabled boolean NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, event_id, product),
  FOREIGN KEY (org_id, event_id) REFERENCES events (org_id, id)
);

ALTER TABLE event_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE event_products FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON event_products
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- An event's products as they apply: `{ "site": bool, "app": bool, "tickets": bool }`, the
-- override else the install's default. With the caller's rights, so row-level security confines it to the
-- organization in `odeon.org_id`.
CREATE FUNCTION odeon_event_products(p_event uuid) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  SELECT jsonb_object_agg(p.product, coalesce(o.enabled, d.value ? p.product))
  FROM unnest(ARRAY['site', 'app', 'tickets']) AS p(product)
  CROSS JOIN (SELECT coalesce(
    (SELECT s.value FROM public.instance_settings s
      WHERE s.key = 'products.default' AND jsonb_typeof(s.value) = 'array'),
    '["site", "app", "tickets"]'::jsonb) AS value) d
  LEFT JOIN public.event_products o ON o.event_id = p_event AND o.product = p.product
$$;

-- 6. The organization's mail identity: the name its mail goes out under and the
-- address replies go to, for mail sent on its behalf (invitations, form notifications). The sender
-- address stays the install's ODEON_MAIL_FROM, which SPF and DKIM cover. The organization's owners
-- and admins write it; no control character may reach a mail header.
CREATE TABLE organization_mail (
  org_id text PRIMARY KEY REFERENCES organizations (id) ON DELETE CASCADE,
  from_name text CHECK (from_name IS NULL OR (length(from_name) BETWEEN 1 AND 100
    AND from_name !~ '[[:cntrl:]]')),
  reply_to text CHECK (reply_to IS NULL OR (length(reply_to) BETWEEN 3 AND 254
    AND reply_to ~ '^[^[:cntrl:][:space:]<>(),;:"@]+@[^[:cntrl:][:space:]<>(),;:"@]+$')),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE organization_mail ENABLE ROW LEVEL SECURITY;
ALTER TABLE organization_mail FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON organization_mail
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- ---------------------------------------------------------------------------
-- Forms
-- ---------------------------------------------------------------------------

-- Forms: a public half and a private half. A form shows on the website, in the apps and on its
-- own page, and belongs to neither product.
--
-- - forms: content of an event, served in the `forms` feed once published. A feed table like
--   pages: feed columns, the touch trigger, the live notification, the rebase policies, the
--   translation and search triggers.
-- - form_settings and form_submissions: private tables: no seq, no xid, no touch
--   trigger and no notify trigger, so no feed, snapshot or live stream can serve them, and no
--   translatable column. The sync code reads "rows of a scope after (xid, seq)", so it cannot
--   address these tables. A test fails when a private resource's table has either column. Rows
--   are soft-deleted (deleted_at); updated_at is set by the write path, as on events.
-- - form_challenges: the proof-of-work nonces already spent, so a solved challenge is accepted
--   once whichever server process receives it.
--
-- Every table has org_id and row-level security, enabled and forced, with org_isolation.

-- 1. Forms. `fields` is the list of field definitions with their translatable texts inline
-- ({locale: text} per label, help and placeholder). `key` goes in addresses and anchors and is
-- unique among the live forms of an event; a write that takes one in use fails with
-- unique_violation (23505) on forms_event_key_key. A form is closed from closes_at on, and once it
-- holds max_submissions live submissions; with one_per_email an address posts once.
CREATE TABLE forms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  key text NOT NULL CHECK (key <> ''),
  name text NOT NULL CHECK (name <> ''),
  title jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(title) = 'object'),
  intro jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(intro) = 'object'),
  fields jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(fields) = 'array'),
  submit_label jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(submit_label) = 'object'),
  success_message jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(success_message) = 'object'),
  success_button_label jsonb NOT NULL DEFAULT '{}'
    CHECK (jsonb_typeof(success_button_label) = 'object'),
  success_button_url text CHECK (success_button_url <> ''),
  redirect_url text CHECK (redirect_url <> ''),
  closes_at timestamptz,
  max_submissions integer CHECK (max_submissions >= 1),
  one_per_email boolean,
  closed_message jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(closed_message) = 'object'),
  consent_text jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(consent_text) = 'object'),
  status text NOT NULL CHECK (status IN ('draft', 'published')),
  published_at timestamptz,
  schema_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  seq bigint NOT NULL DEFAULT nextval('odeon_feed_seq'),
  xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  UNIQUE (org_id, id),
  UNIQUE (org_id, event_id, id),
  FOREIGN KEY (org_id, event_id) REFERENCES events (org_id, id)
);
CREATE UNIQUE INDEX forms_event_key_key ON forms (event_id, key) WHERE deleted_at IS NULL;
CREATE INDEX forms_event_xid_idx ON forms (event_id, xid, seq);
CREATE INDEX forms_scheduled_idx ON forms (published_at)
  WHERE status = 'published' AND published_at IS NOT NULL;

CREATE TRIGGER forms_touch BEFORE INSERT OR UPDATE ON forms
FOR EACH ROW EXECUTE FUNCTION odeon_touch_feed_row();

CREATE TRIGGER forms_notify_insert AFTER INSERT ON forms REFERENCING NEW TABLE AS changed
FOR EACH STATEMENT EXECUTE FUNCTION odeon_notify_feed('forms', 'event', 'event_id');
CREATE TRIGGER forms_notify_update AFTER UPDATE ON forms REFERENCING NEW TABLE AS changed
FOR EACH STATEMENT EXECUTE FUNCTION odeon_notify_feed('forms', 'event', 'event_id');
CREATE TRIGGER forms_notify_delete AFTER DELETE ON forms REFERENCING OLD TABLE AS changed
FOR EACH STATEMENT EXECUTE FUNCTION odeon_notify_feed('forms', 'event', 'event_id');

CREATE TRIGGER forms_translations_deleted AFTER UPDATE ON forms FOR EACH ROW
WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
EXECUTE FUNCTION odeon_forget_translation_state('form');
CREATE TRIGGER forms_translations_removed AFTER DELETE ON forms FOR EACH ROW
EXECUTE FUNCTION odeon_forget_translation_state('form');

CREATE TRIGGER forms_search AFTER INSERT OR DELETE OR UPDATE OF key, name ON forms
FOR EACH ROW EXECUTE FUNCTION odeon_search_sync('text:key', 'text:name');

-- 2. Settings of a form, one row per form, made with it and carrying its id. Notification
-- addresses are here and not on the form because a form is served whole in its feed. The
-- addresses are lowercased by the schema layer.
CREATE TABLE form_settings (
  id uuid PRIMARY KEY,
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  form_id uuid NOT NULL CHECK (form_id = id),
  notify_emails text[] NOT NULL DEFAULT '{}' CHECK (cardinality(notify_emails) <= 10),
  mail_locale text NOT NULL,
  schema_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, event_id, form_id) REFERENCES forms (org_id, event_id, id)
);
CREATE INDEX form_settings_event_idx ON form_settings (event_id, created_at, id);

-- What staff may tag a submission with, as FormSubmission.tags has it: no tag twice, each 1 to 40
-- characters and not of whitespace alone.
CREATE FUNCTION odeon_form_tags_ok(tags text[]) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, pg_temp AS $$
  SELECT count(*) = count(DISTINCT t)
    AND coalesce(bool_and(char_length(t) BETWEEN 1 AND 40 AND t ~ '\S'), true)
  FROM unnest(tags) AS t
$$;

-- 3. What visitors sent. Written by the public submit endpoint; staff set handled_at, note and
-- tags, and delete. `data` is {field key: text, boolean or list of texts}; `emails` holds the
-- addresses of the email fields, trimmed, composed (NFC) and lowercased, so "what do you hold
-- about this address" and "has this address entered already" are indexed lookups. ip_prefix is the
-- sender's address cut to /24 or /48, never the address. source is where the poster says it sent
-- from: `web` a page of the website, `link` the form's own page, `app` an app. An app install's id
-- serves the rate limit only and is not stored. A row references its form: deleting a form keeps
-- its submissions, and removing the form for good removes them with it.
CREATE TABLE form_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  form_id uuid NOT NULL,
  data jsonb NOT NULL CHECK (jsonb_typeof(data) = 'object'),
  emails text[] NOT NULL DEFAULT '{}',
  consent boolean,
  consent_text text,
  locale text NOT NULL,
  source text NOT NULL CHECK (source IN ('web', 'link', 'app')),
  ip_prefix text,
  user_agent text CHECK (char_length(user_agent) <= 300),
  handled_at timestamptz,
  note text CHECK (note ~ '\S' AND char_length(note) <= 2000),
  tags text[] NOT NULL DEFAULT '{}'
    CHECK (cardinality(tags) <= 10 AND odeon_form_tags_ok(tags)),
  schema_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, event_id, form_id) REFERENCES forms (org_id, event_id, id)
);
CREATE INDEX form_submissions_form_idx ON form_submissions (form_id, created_at, id);
CREATE INDEX form_submissions_event_idx ON form_submissions (event_id, created_at, id);
CREATE INDEX form_submissions_emails_idx ON form_submissions USING gin (emails);
CREATE INDEX form_submissions_tags_idx ON form_submissions USING gin (tags);

-- 4. Spent challenges. The submit path inserts the nonce of each challenge it accepts with
-- ON CONFLICT DO NOTHING: no row inserted means a replay. Rows are deleted once expired, when the
-- signature check refuses the challenge by itself.
CREATE TABLE form_challenges (
  org_id text NOT NULL REFERENCES organizations (id),
  nonce text NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (org_id, nonce)
);
CREATE INDEX form_challenges_expires_idx ON form_challenges (expires_at);

-- 5. Tenancy.
ALTER TABLE forms ENABLE ROW LEVEL SECURITY;
ALTER TABLE forms FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON forms
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

ALTER TABLE form_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE form_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON form_settings
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

ALTER TABLE form_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE form_submissions FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON form_submissions
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

ALTER TABLE form_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE form_challenges FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON form_challenges
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- 6. Feed positions after a restore: the owner-only policies odeon_feed_rebase() turns on.
CREATE POLICY feed_rebase_read ON forms FOR SELECT TO CURRENT_USER
  USING (current_setting('odeon.feed_rebase', true) = 'on');
CREATE POLICY feed_rebase_write ON forms FOR UPDATE TO CURRENT_USER
  USING (current_setting('odeon.feed_rebase', true) = 'on')
  WITH CHECK (current_setting('odeon.feed_rebase', true) = 'on');

-- 7. Public lookup. A visitor's post is addressed by a form id and carries no session, so the
-- server must find the organization before it can open withOrg, as feeds do with an edition id.
-- The function returns the organization of a live form and nothing else; whether the form is
-- public, and every read and write after that, goes through withOrg and org_isolation.
CREATE POLICY public_lookup ON forms FOR SELECT TO CURRENT_USER
  USING (current_setting('odeon.public_lookup', true) = 'on');

CREATE FUNCTION odeon_public_form(p_id uuid) RETURNS TABLE (org_id text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM set_config('odeon.public_lookup', 'on', true);
  RETURN QUERY SELECT f.org_id FROM public.forms f WHERE f.id = p_id AND f.deleted_at IS NULL;
  PERFORM set_config('odeon.public_lookup', '', true);
END
$$;

REVOKE EXECUTE ON FUNCTION odeon_public_form(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION odeon_public_form(uuid) TO odeon_app;

-- ---------------------------------------------------------------------------
-- Devices, favorites and push
-- ---------------------------------------------------------------------------

-- App installs, their favorites, and push notifications sent to them.
--
-- - devices: one row per app install and event. Attendees have no account: an install
--   authenticates with a secret whose sha256 is secret_hash. Registered through a public endpoint,
--   so the organization is found by odeon_public_event_by_id, and later calls by
--   odeon_public_device, before withOrg.
-- - device_favorites: an install's favorites as openodeon-sync merges them (last writer wins).
-- - push_credentials: the customer's APNs and FCM credentials per event, sealed (AES-256-GCM) by
--   the server. The database never holds a key or a plaintext secret.
-- - push_notifications: drafts and sent notifications of an event. Title and body are
--   translatable. state, the counters, started_at, finished_at and error are written by the send
--   path only.
-- - push_deliveries: one row per notification and install it went to, the record that keeps a
--   resumed send from sending twice. Deleted with the install.
--
-- None of them has feed columns or a notify trigger: nothing here is served in a feed.
-- Every table has org_id and row-level security, enabled and forced, with org_isolation.

-- 1. Installs. A push token belongs to one install of an event at a time. last_seen_at moves
-- with the install's calls; an install without a token unseen for 400 days is deleted.
CREATE TABLE devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  secret_hash text NOT NULL,
  platform text NOT NULL CHECK (platform IN ('ios', 'android')),
  app_version text NOT NULL CHECK (char_length(app_version) BETWEEN 1 AND 64),
  build integer CHECK (build >= 0),
  locale text NOT NULL CHECK (char_length(locale) BETWEEN 1 AND 64),
  time_zone text CHECK (char_length(time_zone) <= 64),
  push_token text CHECK (char_length(push_token) BETWEEN 1 AND 4096),
  apns_environment text CHECK (apns_environment IN ('production', 'sandbox')),
  notifications_enabled boolean NOT NULL DEFAULT false,
  topics text[] NOT NULL DEFAULT '{}' CHECK (cardinality(topics) <= 50),
  token_invalid_at timestamptz,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, event_id) REFERENCES events (org_id, id)
);
CREATE UNIQUE INDEX devices_event_token_key ON devices (event_id, push_token)
  WHERE push_token IS NOT NULL;
CREATE INDEX devices_event_idx ON devices (event_id, id) WHERE push_token IS NOT NULL;
-- Every install of an event, with or without a token: the insights' counts.
CREATE INDEX devices_event_all_idx ON devices (event_id);
CREATE INDEX devices_stale_idx ON devices (last_seen_at) WHERE push_token IS NULL;

-- 2. Favorites. item_id is `<kind>:<id>` as the apps send it; kind and ref_id split it for
-- audiences. writer is the deviceId of the winning entry, which the merge orders by.
CREATE TABLE device_favorites (
  org_id text NOT NULL,
  device_id uuid NOT NULL,
  event_id uuid NOT NULL,
  item_id text NOT NULL CHECK (item_id = kind || ':' || ref_id),
  kind text NOT NULL,
  ref_id text NOT NULL,
  favorite boolean NOT NULL,
  updated_at_ms bigint NOT NULL,
  writer text NOT NULL,
  PRIMARY KEY (device_id, item_id),
  FOREIGN KEY (org_id, device_id) REFERENCES devices (org_id, id) ON DELETE CASCADE
);
CREATE INDEX device_favorites_item_idx ON device_favorites (event_id, kind, ref_id)
  WHERE favorite;

-- 3. Credentials. sealed is the server's ciphertext of the secret part (the .p8 key, the service
-- account JSON) with the organization, event and platform as additional data; key_id names the
-- key it was sealed with. public holds what may be shown back: key id, team id, bundle id,
-- project id, client email.
CREATE TABLE push_credentials (
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  platform text NOT NULL CHECK (platform IN ('ios', 'android')),
  sealed text NOT NULL,
  key_id text NOT NULL,
  public jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(public) = 'object'),
  updated_by text REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, event_id, platform),
  FOREIGN KEY (org_id, event_id) REFERENCES events (org_id, id)
);

-- 4. Notifications. targeted is null until the audience is fanned out into push_deliveries.
CREATE TABLE push_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  title jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(title) = 'object'),
  body jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(body) = 'object'),
  link jsonb CHECK (jsonb_typeof(link) = 'object'),
  audience jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(audience) = 'object'),
  send_at timestamptz,
  state text NOT NULL DEFAULT 'draft'
    CHECK (state IN ('draft', 'scheduled', 'sending', 'sent', 'cancelled', 'failed')),
  targeted integer CHECK (targeted >= 0),
  sent integer NOT NULL DEFAULT 0 CHECK (sent >= 0),
  failed integer NOT NULL DEFAULT 0 CHECK (failed >= 0),
  invalid integer NOT NULL DEFAULT 0 CHECK (invalid >= 0),
  started_at timestamptz,
  finished_at timestamptz,
  error text CHECK (error ~ '^[a-z][a-z0-9_.]*$'),
  schema_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, event_id) REFERENCES events (org_id, id)
);
CREATE INDEX push_notifications_event_idx ON push_notifications (event_id, created_at, id);

CREATE TRIGGER push_notifications_translations_deleted AFTER UPDATE ON push_notifications
FOR EACH ROW WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
EXECUTE FUNCTION odeon_forget_translation_state('push_notification');
CREATE TRIGGER push_notifications_translations_removed AFTER DELETE ON push_notifications
FOR EACH ROW EXECUTE FUNCTION odeon_forget_translation_state('push_notification');

-- List search over the title, as for every content list.
CREATE TRIGGER push_notifications_search AFTER INSERT OR DELETE OR UPDATE OF title
ON push_notifications FOR EACH ROW EXECUTE FUNCTION odeon_search_sync('tr:title');

-- 5. Deliveries. Rows only move forward: pending → in_flight → sent, failed, invalid or
-- cancelled, and in_flight back to pending for a retry at next_attempt_at. locale is the text's
-- locale as picked for the install.
CREATE TABLE push_deliveries (
  org_id text NOT NULL,
  notification_id uuid NOT NULL,
  device_id uuid NOT NULL,
  platform text NOT NULL CHECK (platform IN ('ios', 'android')),
  locale text,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'in_flight', 'sent', 'failed', 'invalid', 'cancelled')),
  error text CHECK (error ~ '^[A-Za-z][A-Za-z0-9_.]*$'),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (notification_id, device_id),
  FOREIGN KEY (org_id, notification_id) REFERENCES push_notifications (org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, device_id) REFERENCES devices (org_id, id) ON DELETE CASCADE
);
CREATE INDEX push_deliveries_due_idx ON push_deliveries (notification_id, next_attempt_at)
  WHERE status = 'pending';
CREATE INDEX push_deliveries_device_idx ON push_deliveries (device_id);

-- 6. Tenancy.
ALTER TABLE devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE devices FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON devices
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

ALTER TABLE device_favorites ENABLE ROW LEVEL SECURITY;
ALTER TABLE device_favorites FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON device_favorites
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

ALTER TABLE push_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE push_credentials FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON push_credentials
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

ALTER TABLE push_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE push_notifications FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON push_notifications
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

ALTER TABLE push_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE push_deliveries FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON push_deliveries
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- 7. Public lookup. An install's calls carry its id and secret and no session, so the server must
-- find the organization before it can open withOrg. The function returns the organization of an
-- install and nothing else; the secret is checked inside withOrg.
CREATE POLICY public_lookup ON devices FOR SELECT TO CURRENT_USER
  USING (current_setting('odeon.public_lookup', true) = 'on');

CREATE FUNCTION odeon_public_device(p_id uuid) RETURNS TABLE (org_id text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM set_config('odeon.public_lookup', 'on', true);
  RETURN QUERY SELECT d.org_id FROM public.devices d WHERE d.id = p_id;
  PERFORM set_config('odeon.public_lookup', '', true);
END
$$;

REVOKE EXECUTE ON FUNCTION odeon_public_device(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION odeon_public_device(uuid) TO odeon_app;

-- ---------------------------------------------------------------------------
-- Insights
-- ---------------------------------------------------------------------------

-- Usage counters of an event's apps and website. Sums only: no row per person, per
-- action or per install, and no install id beside a count. The vocabulary is
-- packages/schema/src/insights.ts.
--
-- - stat_hours: one row per event, surface, hour, metric, kind and ref id. hour is the UTC hour
--   the counts fell in, so the counters of editions in different time zones never mix; a read
--   turns hours into the local days and hours of the zone it shows. kind and ref_id are '' for a
--   metric of the whole event, and for page_view of the whole site. count is the sum of the
--   counts; daily_uniques the installs (or the site's visitors) counted for the first time that
--   local day, in the hour they were; new_uniques the installs counted for the first time ever.
--   Reach over a range is the sum of new_uniques. Writers add: INSERT ... ON CONFLICT (event_id,
--   surface, hour, metric, kind, ref_id) DO UPDATE SET count = stat_hours.count + excluded.count,
--   and so on. The website's visitor rows count each new daily visitor once per trait (country,
--   device, browser, os).
-- - stat_visitors: the website's visitors of a day, as a salted hash, so a visitor
--   counts once per day and site. The day is local to the time zone of the event's current
--   edition (odeon_event_time_zone) when the visitor came. insights.cleanup deletes the days
--   before yesterday.
--
-- ref_id is not checked against content: a read joins the event's entities and leaves out a ref
-- id that matches none. Every table has org_id and row-level security, enabled and forced, with
-- org_isolation.

CREATE TABLE stat_hours (
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  surface text NOT NULL CHECK (surface IN ('app', 'web')),
  hour timestamptz NOT NULL CHECK (extract(epoch FROM hour) % 3600 = 0),
  metric text NOT NULL CHECK (metric ~ '^[a-z][a-z_]{0,31}$'),
  kind text NOT NULL DEFAULT '' CHECK (kind ~ '^([a-z][a-z_]{0,31})?$'),
  -- A URL path (page_view of kind path) may be longer than an id.
  ref_id text NOT NULL DEFAULT ''
    CHECK (char_length(ref_id) <= CASE WHEN kind = 'path' THEN 200 ELSE 64 END),
  count bigint NOT NULL DEFAULT 0 CHECK (count >= 0),
  daily_uniques bigint NOT NULL DEFAULT 0 CHECK (daily_uniques >= 0),
  new_uniques bigint NOT NULL DEFAULT 0 CHECK (new_uniques >= 0),
  CHECK ((kind = '') = (ref_id = '')),
  PRIMARY KEY (event_id, surface, hour, metric, kind, ref_id),
  FOREIGN KEY (org_id, event_id) REFERENCES events (org_id, id)
);
-- A partner's or a notification's counters over every hour.
CREATE INDEX stat_hours_ref_idx ON stat_hours (event_id, kind, ref_id) WHERE kind <> '';

CREATE TABLE stat_visitors (
  org_id text NOT NULL,
  site_id uuid NOT NULL,
  day date NOT NULL,
  hash text NOT NULL CHECK (hash ~ '^[0-9a-f]{64}$'),
  PRIMARY KEY (site_id, day, hash),
  FOREIGN KEY (org_id, site_id) REFERENCES sites (org_id, id) ON DELETE CASCADE
);
CREATE INDEX stat_visitors_day_idx ON stat_visitors (day);

ALTER TABLE stat_hours ENABLE ROW LEVEL SECURITY;
ALTER TABLE stat_hours FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON stat_hours
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

ALTER TABLE stat_visitors ENABLE ROW LEVEL SECURITY;
ALTER TABLE stat_visitors FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON stat_visitors
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- ---------------------------------------------------------------------------
-- Native app builds
-- ---------------------------------------------------------------------------

-- An event's native apps and the builds of them: the apps' identity and store
-- configuration, the store accounts' credentials (sealed, never read back), build requests frozen
-- into a manifest, and the agents that build them on a Mac the operator controls.

-- 1. Identity of an event's apps: one row per event, shared by the iOS and Android app.
--    `display_name` is `{ locale: name }`, the name under the icon (the app document
--    holds the name shown inside the app, the icon and the launch screen).
CREATE TABLE app_identities (
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  ios_bundle_id text CHECK (ios_bundle_id ~ '^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$'),
  android_application_id text
    CHECK (android_application_id ~ '^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$'),
  display_name jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(display_name) = 'object'),
  url_scheme text CHECK (url_scheme ~ '^[a-z][a-z0-9+.-]{0,63}$'),
  version text NOT NULL DEFAULT '1.0.0' CHECK (version ~ '^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$'),
  apple_team_id text CHECK (apple_team_id ~ '^[A-Z0-9]{10}$'),
  asc_app_id text CHECK (asc_app_id ~ '^[0-9]{1,20}$'),
  play_track text NOT NULL DEFAULT 'internal'
    CHECK (play_track IN ('internal', 'alpha', 'beta', 'production')),
  ring text NOT NULL DEFAULT 'general' CHECK (ring IN ('internal', 'canary', 'general')),
  -- App links: whether each store lists the app publicly, which needs the id the store
  -- knows it by, and the SHA-256 fingerprints of the Android signing certificates, as
  -- assetlinks.json writes them (32 bytes as uppercase hex pairs joined by ':'). A switch and
  -- not the id alone: an app has its ids weeks before its listing is public, and nothing polls
  -- the stores to learn when it is.
  ios_store_listed boolean NOT NULL DEFAULT false,
  android_store_listed boolean NOT NULL DEFAULT false,
  android_cert_fingerprints text[] NOT NULL DEFAULT '{}' CHECK (
    cardinality(android_cert_fingerprints) <= 4
    AND array_to_string(android_cert_fingerprints, ',')
      ~ '^(([0-9A-F]{2}:){31}[0-9A-F]{2}(,([0-9A-F]{2}:){31}[0-9A-F]{2})*)?$'),
  updated_by text REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, event_id),
  FOREIGN KEY (org_id, event_id) REFERENCES events (org_id, id),
  CONSTRAINT app_identities_ios_listed_check CHECK (NOT ios_store_listed OR asc_app_id IS NOT NULL),
  CONSTRAINT app_identities_android_listed_check
    CHECK (NOT android_store_listed OR android_application_id IS NOT NULL)
);

-- 2. Store credentials of an event's apps, the secret part sealed (packages/core/src/secrets.ts)
--    with the organization, event and kind as additional data, the rest in `public`. The same
--    shape as push credentials.
CREATE TABLE app_store_credentials (
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  kind text NOT NULL
    CHECK (kind IN ('asc_api_key', 'android_upload_key', 'play_service_account')),
  sealed text NOT NULL,
  key_id text NOT NULL,
  public jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(public) = 'object'),
  updated_by text REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, event_id, kind),
  FOREIGN KEY (org_id, event_id) REFERENCES events (org_id, id)
);

-- 3. Build agents: instance-level, no org_id and no RLS. An agent builds for every organization
--    of the install, so only instance admins issue one. `token_hash` is the sha256 of the token,
--    which is shown once. Agents are revoked, never deleted: builds keep pointing at them.
CREATE TABLE build_agents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (name ~ '^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}$'),
  token_hash text NOT NULL UNIQUE,
  platforms text[] NOT NULL
    CHECK (cardinality(platforms) > 0 AND platforms <@ ARRAY['ios', 'android']::text[]),
  created_by text REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz,
  revoked_at timestamptz
);
REVOKE DELETE ON build_agents FROM odeon_app;

-- 4. Rollouts of a shell version to the apps of one ring (internal, canary, general), started by
--    an instance admin. A stopped rollout's unclaimed builds are never claimed. Instance-level.
CREATE TABLE build_rollouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ring text NOT NULL CHECK (ring IN ('internal', 'canary', 'general')),
  shell_version text NOT NULL CHECK (shell_version ~ '^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$'),
  platforms text[] NOT NULL
    CHECK (cardinality(platforms) > 0 AND platforms <@ ARRAY['ios', 'android']::text[]),
  target text NOT NULL CHECK (target IN ('internal', 'store')),
  builds integer NOT NULL DEFAULT 0 CHECK (builds >= 0),
  created_by text REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  stopped_at timestamptz
);
REVOKE DELETE ON build_rollouts FROM odeon_app;

-- 5. Builds. A draft holds the request; starting it freezes `manifest` (named by
--    `manifest_sha256`, the sha256 of its canonical JSON), which never changes after. An agent
--    claims it for `lease_until`, renewed by every call it makes; a lease that runs out puts the
--    build back in the queue, up to three attempts. `job_token_hash` is the sha256 of the token
--    the claim answered.
CREATE TABLE builds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  platform text NOT NULL CHECK (platform IN ('ios', 'android')),
  state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'requested', 'claimed',
    'building', 'built', 'uploaded', 'failed', 'cancelled')),
  shell_version text NOT NULL CHECK (shell_version ~ '^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$'),
  version text CHECK (version ~ '^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$'),
  build_number integer CHECK (build_number > 0),
  release_notes jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(release_notes) = 'object'),
  target text NOT NULL DEFAULT 'internal' CHECK (target IN ('internal', 'store')),
  dry_run boolean NOT NULL DEFAULT false,
  caps text[],
  rollout_id uuid REFERENCES build_rollouts (id),
  manifest jsonb,
  manifest_sha256 text CHECK (manifest_sha256 ~ '^[0-9a-f]{64}$'),
  agent_id uuid REFERENCES build_agents (id),
  job_token_hash text,
  lease_until timestamptz,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  error text CHECK (error ~ '^[a-z][a-z0-9_]*$'),
  review_status text CHECK (review_status IN ('processing', 'waiting_for_review', 'in_review',
    'approved', 'rejected', 'live')),
  review_updated_at timestamptz,
  created_by text REFERENCES users (id) ON DELETE SET NULL,
  requested_by text REFERENCES users (id) ON DELETE SET NULL,
  requested_at timestamptz,
  claimed_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, event_id) REFERENCES events (org_id, id),
  CHECK (state = 'draft' OR (manifest IS NOT NULL AND manifest_sha256 IS NOT NULL
    AND version IS NOT NULL AND build_number IS NOT NULL))
);
CREATE INDEX builds_event_idx ON builds (org_id, event_id, created_at DESC, id DESC);
CREATE INDEX builds_queue_idx ON builds (requested_at, id)
  WHERE state IN ('requested', 'claimed', 'building');
CREATE INDEX builds_agent_idx ON builds (agent_id) WHERE state IN ('claimed', 'building');

-- 6. What an agent wrote while building, redacted by the agent before it was sent.
CREATE TABLE build_logs (
  org_id text NOT NULL,
  build_id uuid NOT NULL,
  seq integer NOT NULL CHECK (seq >= 0),
  line text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (build_id, seq),
  FOREIGN KEY (org_id, build_id) REFERENCES builds (org_id, id) ON DELETE CASCADE
);

-- 7. What a build produced, as the agent reported it: the files stay with the agent or the store.
CREATE TABLE build_artifacts (
  org_id text NOT NULL,
  build_id uuid NOT NULL,
  name text NOT NULL CHECK (name ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$'),
  kind text NOT NULL CHECK (kind IN ('ipa', 'app', 'aab', 'apk', 'dsym', 'mapping')),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  size bigint NOT NULL CHECK (size >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (build_id, name),
  FOREIGN KEY (org_id, build_id) REFERENCES builds (org_id, id) ON DELETE CASCADE
);

-- 8. Files a manifest names (the bundled content, icon, splash), stored by their sha256 when the
--    build is started, so the manifest builds the same app after the library or the site changed.
--    A file the file driver already keeps under its sha256 (a map's tile file) is not
--    copied: `storage_key` names it there instead of `body`, and the row keeps it from being
--    removed (`map.tiles_cleanup` leaves a tile file a row names).
CREATE TABLE build_files (
  org_id text NOT NULL REFERENCES organizations (id),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  content_type text NOT NULL,
  size bigint NOT NULL CHECK (size >= 0),
  body bytea,
  storage_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, sha256),
  CHECK ((body IS NULL) <> (storage_key IS NULL))
);
REVOKE UPDATE ON build_files FROM odeon_app;

-- 9. Tenancy.
ALTER TABLE app_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_identities FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON app_identities
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

ALTER TABLE app_store_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_store_credentials FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON app_store_credentials
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

ALTER TABLE builds ENABLE ROW LEVEL SECURITY;
ALTER TABLE builds FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON builds
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

ALTER TABLE build_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE build_logs FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON build_logs
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

ALTER TABLE build_artifacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE build_artifacts FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON build_artifacts
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

ALTER TABLE build_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE build_files FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON build_files
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- 10. Lookups across organizations. An agent's calls carry no organization, so the server must
--     find it before it opens withOrg, as public reads do (see Public lookups). These functions
--     return organization ids and build or event ids, never content. They run as the owner, which
--     reads builds and app_identities through a policy that applies only while
--     odeon.build_lookup is on.
CREATE POLICY build_lookup ON builds FOR SELECT TO CURRENT_USER
  USING (current_setting('odeon.build_lookup', true) = 'on');
CREATE POLICY build_lookup ON app_identities FOR SELECT TO CURRENT_USER
  USING (current_setting('odeon.build_lookup', true) = 'on');

-- Builds an agent may claim, oldest request first: requested ones, and claimed or building ones
-- whose lease ran out, outside stopped rollouts and suspended organizations.
CREATE FUNCTION odeon_build_queue(p_platforms text[], p_limit integer)
RETURNS TABLE (org_id text, build_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM set_config('odeon.build_lookup', 'on', true);
  RETURN QUERY SELECT b.org_id, b.id FROM public.builds b
    JOIN public.organizations o ON o.id = b.org_id AND o.suspended_at IS NULL
    LEFT JOIN public.build_rollouts r ON r.id = b.rollout_id
    WHERE b.platform = ANY (p_platforms)
      AND (b.state = 'requested' OR (b.state IN ('claimed', 'building') AND b.lease_until < now()))
      AND r.stopped_at IS NULL
    ORDER BY b.requested_at, b.id
    LIMIT p_limit;
  PERFORM set_config('odeon.build_lookup', '', true);
END
$$;

-- Builds an agent holds now.
CREATE FUNCTION odeon_agent_builds(p_agent uuid) RETURNS TABLE (org_id text, build_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM set_config('odeon.build_lookup', 'on', true);
  RETURN QUERY SELECT b.org_id, b.id FROM public.builds b
    WHERE b.agent_id = p_agent AND b.state IN ('claimed', 'building');
  PERFORM set_config('odeon.build_lookup', '', true);
END
$$;

-- The organization of a build.
CREATE FUNCTION odeon_build_org(p_id uuid) RETURNS TABLE (org_id text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM set_config('odeon.build_lookup', 'on', true);
  RETURN QUERY SELECT b.org_id FROM public.builds b WHERE b.id = p_id;
  PERFORM set_config('odeon.build_lookup', '', true);
END
$$;

-- The apps of a ring, for a rollout.
CREATE FUNCTION odeon_ring_apps(p_ring text) RETURNS TABLE (org_id text, event_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM set_config('odeon.build_lookup', 'on', true);
  RETURN QUERY SELECT a.org_id, a.event_id FROM public.app_identities a
    WHERE a.ring = p_ring ORDER BY a.org_id, a.event_id;
  PERFORM set_config('odeon.build_lookup', '', true);
END
$$;

-- The builds of a rollout no agent has claimed yet, for stopping it.
CREATE FUNCTION odeon_rollout_builds(p_rollout uuid) RETURNS TABLE (org_id text, build_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM set_config('odeon.build_lookup', 'on', true);
  RETURN QUERY SELECT b.org_id, b.id FROM public.builds b
    WHERE b.rollout_id = p_rollout AND b.state = 'requested';
  PERFORM set_config('odeon.build_lookup', '', true);
END
$$;

REVOKE EXECUTE ON FUNCTION odeon_build_queue(text[], integer), odeon_agent_builds(uuid),
  odeon_build_org(uuid), odeon_ring_apps(text), odeon_rollout_builds(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION odeon_build_queue(text[], integer), odeon_agent_builds(uuid),
  odeon_build_org(uuid), odeon_ring_apps(text), odeon_rollout_builds(uuid) TO odeon_app;

-- ---------------------------------------------------------------------------
-- App links
-- ---------------------------------------------------------------------------

-- An https address that opens an event's app.
--
-- 1. Taps on "Get it on the App Store" for a link with a target, so the app's first launch can
--    open that target. address_hash is an HMAC of the event and the client's address (an IPv6
--    one cut to its /64), keyed from the install's secrets key: the address is never stored.
--    Rows live one hour; app_links.cleanup deletes older ones. Written by the public tap route
--    and read by the public claim route, both inside the event's withOrg.
CREATE TABLE app_link_taps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  target text NOT NULL CHECK (target <> '' AND char_length(target) <= 256),
  address_hash text NOT NULL CHECK (address_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (org_id, event_id) REFERENCES events (org_id, id)
);
CREATE INDEX app_link_taps_match_idx ON app_link_taps (event_id, address_hash);
CREATE INDEX app_link_taps_created_idx ON app_link_taps (created_at);

ALTER TABLE app_link_taps ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_link_taps FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON app_link_taps
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- 2. The apps of the install, for the association files of the API host on an install without a
--    base domain, where every event's links share that host. Only what those files publish: the
--    app ids, the Apple team and the Android certificate fingerprints, of live events of active
--    organizations.
CREATE FUNCTION odeon_public_link_apps()
RETURNS TABLE (event_id uuid, ios_bundle_id text, apple_team_id text,
  android_application_id text, android_cert_fingerprints text[])
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM set_config('odeon.build_lookup', 'on', true);
  PERFORM set_config('odeon.public_lookup', 'on', true);
  RETURN QUERY SELECT a.event_id, a.ios_bundle_id, a.apple_team_id, a.android_application_id,
      a.android_cert_fingerprints
    FROM public.app_identities a
    JOIN public.events e ON e.id = a.event_id AND e.deleted_at IS NULL
    JOIN public.organizations o ON o.id = a.org_id AND o.suspended_at IS NULL
    WHERE a.ios_bundle_id IS NOT NULL OR a.android_application_id IS NOT NULL
    ORDER BY a.event_id;
  PERFORM set_config('odeon.build_lookup', '', true);
  PERFORM set_config('odeon.public_lookup', '', true);
END
$$;

REVOKE EXECUTE ON FUNCTION odeon_public_link_apps() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION odeon_public_link_apps() TO odeon_app;

-- ---------------------------------------------------------------------------
-- Maps
-- ---------------------------------------------------------------------------

-- The maps of an edition and their features, served in the `maps` and `map-features`
-- feeds. Feed tables like places: feed columns, the touch trigger, the live notification, the
-- rebase policies, the translation and search triggers. Every table has org_id and row-level
-- security, enabled and forced, with org_isolation.

-- 1. Maps. bounds, center, view and overlays are jsonb in the schema's shape; nothing reads inside them
-- in SQL except odeon_media_deleted, which drops an overlay whose image is deleted. tiles is the
-- map's tile file, which only the server sets (the `map.tiles` job); the write path never writes
-- it. place_id is the venue the map is of, a place of the edition's event: event_id is that event,
-- stored for the foreign keys.
CREATE TABLE maps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  edition_id uuid NOT NULL,
  name jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(name) = 'object'),
  place_id uuid,
  bounds jsonb CHECK (jsonb_typeof(bounds) = 'object'),
  center jsonb CHECK (jsonb_typeof(center) = 'object'),
  zoom double precision,
  bearing double precision,
  pitch double precision,
  view jsonb CHECK (jsonb_typeof(view) = 'object'),
  basemap text NOT NULL CHECK (basemap IN ('streets', 'none')),
  overlays jsonb CHECK (jsonb_typeof(overlays) = 'array'),
  tiles jsonb CHECK (jsonb_typeof(tiles) = 'object'),
  position integer NOT NULL,
  status text NOT NULL CHECK (status IN ('draft', 'published')),
  published_at timestamptz,
  schema_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  seq bigint NOT NULL DEFAULT nextval('odeon_feed_seq'),
  xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  UNIQUE (org_id, id),
  UNIQUE (org_id, edition_id, id),
  FOREIGN KEY (org_id, event_id, edition_id) REFERENCES editions (org_id, event_id, id),
  FOREIGN KEY (org_id, event_id, place_id) REFERENCES places (org_id, event_id, id)
);
CREATE INDEX maps_edition_xid_idx ON maps (edition_id, xid, seq);
CREATE INDEX maps_place_id_idx ON maps (place_id) WHERE place_id IS NOT NULL;
CREATE INDEX maps_scheduled_idx ON maps (published_at)
  WHERE status = 'published' AND published_at IS NOT NULL;

-- 2. Features. geometry is GeoJSON as the schema stores it (rounded, a polygon's ring closed). A
-- feature's target (`{ entity, id }`) is two columns: target_entity is `place` or
-- `collection:<key>`, target_id the item. Not a foreign key, as for x-odeon-ref: the API checks
-- that the item is live (a place of the map's event, an item of that collection in its event).
-- A map holds one live feature per target: a write that adds a second fails with unique_violation
-- (23505) on map_features_map_target_key. The map is of the feature's edition (the foreign key).
-- icon is a MapIcon, not checked here: the set grows with the sprite, and the API validates it.
CREATE TABLE map_features (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  edition_id uuid NOT NULL,
  map_id uuid NOT NULL,
  geometry jsonb NOT NULL CHECK (jsonb_typeof(geometry) = 'object'),
  target_entity text CHECK (target_entity = 'place' OR target_entity LIKE 'collection:%'),
  target_id uuid,
  name jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(name) = 'object'),
  icon text,
  icon_id uuid,
  color text CHECK (color ~ '^#[0-9a-fA-F]{6}$'),
  opacity double precision CHECK (opacity BETWEEN 0 AND 1),
  height double precision,
  base double precision,
  size text CHECK (size IN ('s', 'm', 'l')),
  show_label boolean,
  min_zoom double precision,
  position integer NOT NULL,
  status text NOT NULL CHECK (status IN ('draft', 'published')),
  published_at timestamptz,
  schema_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  seq bigint NOT NULL DEFAULT nextval('odeon_feed_seq'),
  xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  CHECK ((target_entity IS NULL) = (target_id IS NULL)),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, edition_id) REFERENCES editions (org_id, id),
  FOREIGN KEY (org_id, edition_id, map_id) REFERENCES maps (org_id, edition_id, id),
  FOREIGN KEY (org_id, icon_id) REFERENCES media (org_id, id)
);
CREATE INDEX map_features_edition_xid_idx ON map_features (edition_id, xid, seq);
CREATE INDEX map_features_map_id_idx ON map_features (map_id);
CREATE INDEX map_features_target_id_idx ON map_features (target_id) WHERE target_id IS NOT NULL;
CREATE UNIQUE INDEX map_features_map_target_key ON map_features (map_id, target_entity, target_id)
  WHERE deleted_at IS NULL AND target_id IS NOT NULL;
CREATE INDEX map_features_icon_id_idx ON map_features (icon_id) WHERE icon_id IS NOT NULL;
CREATE INDEX map_features_scheduled_idx ON map_features (published_at)
  WHERE status = 'published' AND published_at IS NOT NULL;

ALTER TABLE maps ENABLE ROW LEVEL SECURITY;
ALTER TABLE maps FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON maps
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));
ALTER TABLE map_features ENABLE ROW LEVEL SECURITY;
ALTER TABLE map_features FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON map_features
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- 3. Feed positions, the live notification, translation state and search, as for places.
CREATE TRIGGER maps_touch BEFORE INSERT OR UPDATE ON maps
FOR EACH ROW EXECUTE FUNCTION odeon_touch_feed_row();
CREATE TRIGGER map_features_touch BEFORE INSERT OR UPDATE ON map_features
FOR EACH ROW EXECUTE FUNCTION odeon_touch_feed_row();

CREATE TRIGGER maps_notify_insert AFTER INSERT ON maps REFERENCING NEW TABLE AS changed
FOR EACH STATEMENT EXECUTE FUNCTION odeon_notify_feed('maps', 'edition', 'edition_id');
CREATE TRIGGER maps_notify_update AFTER UPDATE ON maps REFERENCING NEW TABLE AS changed
FOR EACH STATEMENT EXECUTE FUNCTION odeon_notify_feed('maps', 'edition', 'edition_id');
CREATE TRIGGER maps_notify_delete AFTER DELETE ON maps REFERENCING OLD TABLE AS changed
FOR EACH STATEMENT EXECUTE FUNCTION odeon_notify_feed('maps', 'edition', 'edition_id');
CREATE TRIGGER map_features_notify_insert AFTER INSERT ON map_features
REFERENCING NEW TABLE AS changed
FOR EACH STATEMENT EXECUTE FUNCTION odeon_notify_feed('map-features', 'edition', 'edition_id');
CREATE TRIGGER map_features_notify_update AFTER UPDATE ON map_features
REFERENCING NEW TABLE AS changed
FOR EACH STATEMENT EXECUTE FUNCTION odeon_notify_feed('map-features', 'edition', 'edition_id');
CREATE TRIGGER map_features_notify_delete AFTER DELETE ON map_features
REFERENCING OLD TABLE AS changed
FOR EACH STATEMENT EXECUTE FUNCTION odeon_notify_feed('map-features', 'edition', 'edition_id');

CREATE TRIGGER maps_translations_deleted AFTER UPDATE ON maps FOR EACH ROW
WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
EXECUTE FUNCTION odeon_forget_translation_state('map');
CREATE TRIGGER maps_translations_removed AFTER DELETE ON maps FOR EACH ROW
EXECUTE FUNCTION odeon_forget_translation_state('map');
CREATE TRIGGER map_features_translations_deleted AFTER UPDATE ON map_features FOR EACH ROW
WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
EXECUTE FUNCTION odeon_forget_translation_state('map_feature');
CREATE TRIGGER map_features_translations_removed AFTER DELETE ON map_features FOR EACH ROW
EXECUTE FUNCTION odeon_forget_translation_state('map_feature');

CREATE TRIGGER maps_search AFTER INSERT OR DELETE OR UPDATE OF name ON maps
FOR EACH ROW EXECUTE FUNCTION odeon_search_sync('tr:name');
CREATE TRIGGER map_features_search AFTER INSERT OR DELETE OR UPDATE OF name ON map_features
FOR EACH ROW EXECUTE FUNCTION odeon_search_sync('tr:name');

-- 4. A feature is public only while its map and its target are. The `map-features` feed
-- reads that state from the rows (packages/core/src/feed.ts), so a change of it touches the
-- features, as a participant's write touches its lineup entries: the feed then serves them again,
-- as upserts or tombstones. What changes it: status, published_at, deleted_at (and a custom item's
-- edition), and the first write after a scheduled published_at, which is how the
-- scheduled-publication job's touch makes an item public. A place is public in the feature's
-- edition while its entry there is, so the entry's state is the place's, and so is a new entry;
-- of the place itself only its deletion counts. Other writes of a map or a target leave its features where they are. A deleted
-- target leaves its feature in place, not public; restoring the target makes it public again.
CREATE FUNCTION odeon_map_target_changed() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_ARGV[0] = 'map' THEN
    UPDATE public.map_features SET seq = seq WHERE map_id = NEW.id AND deleted_at IS NULL;
  ELSIF TG_ARGV[0] = 'place' THEN
    UPDATE public.map_features SET seq = seq
      WHERE target_id = NEW.id AND target_entity = 'place' AND deleted_at IS NULL;
  ELSIF TG_ARGV[0] = 'place_entry' THEN
    UPDATE public.map_features SET seq = seq
      WHERE target_id = NEW.place_id AND target_entity = 'place'
        AND edition_id = NEW.edition_id AND deleted_at IS NULL;
  ELSE
    UPDATE public.map_features SET seq = seq
      WHERE target_id = NEW.id AND target_entity <> 'place' AND deleted_at IS NULL;
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER maps_public_changed AFTER UPDATE ON maps FOR EACH ROW
WHEN (OLD.status IS DISTINCT FROM NEW.status
  OR OLD.published_at IS DISTINCT FROM NEW.published_at
  OR OLD.deleted_at IS DISTINCT FROM NEW.deleted_at
  OR (NEW.published_at IS NOT NULL AND OLD.updated_at < NEW.published_at
      AND NEW.published_at <= NEW.updated_at))
EXECUTE FUNCTION odeon_map_target_changed('map');
CREATE TRIGGER places_map_public_changed AFTER UPDATE ON places FOR EACH ROW
WHEN (OLD.deleted_at IS DISTINCT FROM NEW.deleted_at)
EXECUTE FUNCTION odeon_map_target_changed('place');
CREATE TRIGGER place_entries_map_public_added AFTER INSERT ON place_entries FOR EACH ROW
EXECUTE FUNCTION odeon_map_target_changed('place_entry');
CREATE TRIGGER place_entries_map_public_changed AFTER UPDATE ON place_entries FOR EACH ROW
WHEN (OLD.status IS DISTINCT FROM NEW.status
  OR OLD.published_at IS DISTINCT FROM NEW.published_at
  OR OLD.deleted_at IS DISTINCT FROM NEW.deleted_at
  OR (NEW.published_at IS NOT NULL AND OLD.updated_at < NEW.published_at
      AND NEW.published_at <= NEW.updated_at))
EXECUTE FUNCTION odeon_map_target_changed('place_entry');
CREATE TRIGGER collection_items_map_public_changed AFTER UPDATE ON collection_items FOR EACH ROW
WHEN (OLD.status IS DISTINCT FROM NEW.status
  OR OLD.published_at IS DISTINCT FROM NEW.published_at
  OR OLD.deleted_at IS DISTINCT FROM NEW.deleted_at
  OR OLD.edition_id IS DISTINCT FROM NEW.edition_id
  OR (NEW.published_at IS NOT NULL AND OLD.updated_at < NEW.published_at
      AND NEW.published_at <= NEW.updated_at))
EXECUTE FUNCTION odeon_map_target_changed('collection_item');

-- 5. Feed positions after a restore: the owner-only policies odeon_feed_rebase() turns on.
CREATE POLICY feed_rebase_read ON maps FOR SELECT TO CURRENT_USER
  USING (current_setting('odeon.feed_rebase', true) = 'on');
CREATE POLICY feed_rebase_write ON maps FOR UPDATE TO CURRENT_USER
  USING (current_setting('odeon.feed_rebase', true) = 'on')
  WITH CHECK (current_setting('odeon.feed_rebase', true) = 'on');
CREATE POLICY feed_rebase_read ON map_features FOR SELECT TO CURRENT_USER
  USING (current_setting('odeon.feed_rebase', true) = 'on');
CREATE POLICY feed_rebase_write ON map_features FOR UPDATE TO CURRENT_USER
  USING (current_setting('odeon.feed_rebase', true) = 'on')
  WITH CHECK (current_setting('odeon.feed_rebase', true) = 'on');

-- 6. Map styles: the MapLibre style of a map on a surface (`web`, `app`) in a locale, as
-- canonical JSON named by its sha256, served at GET /v1/map-styles/<name>. A style is built from
-- the map, the live theme of its surface and the locale of the `maps` feed that names it; the feed
-- stores what it names here, so a name it hands out can always be read back, on any replica.
-- Public reads find the organization with odeon_public_map_style(name), as for snapshots. Rows
-- are never updated: a name is its content. Nothing deletes them yet; they are small.
CREATE TABLE map_styles (
  org_id text NOT NULL,
  name text NOT NULL CHECK (name ~ '^[0-9a-f]{64}$'),
  body jsonb NOT NULL CHECK (jsonb_typeof(body) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, name)
);
CREATE INDEX map_styles_name_idx ON map_styles (name);

ALTER TABLE map_styles ENABLE ROW LEVEL SECURITY;
ALTER TABLE map_styles FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON map_styles
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));
CREATE POLICY public_lookup ON map_styles FOR SELECT TO CURRENT_USER
  USING (current_setting('odeon.public_lookup', true) = 'on');
REVOKE UPDATE, TRUNCATE ON map_styles FROM odeon_app;

-- Style names are content hashes: two organizations holding the same name hold the same bytes.
CREATE FUNCTION odeon_public_map_style(p_name text) RETURNS TABLE (org_id text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM set_config('odeon.public_lookup', 'on', true);
  RETURN QUERY SELECT s.org_id FROM public.map_styles s WHERE s.name = p_name LIMIT 1;
  PERFORM set_config('odeon.public_lookup', '', true);
END
$$;
REVOKE EXECUTE ON FUNCTION odeon_public_map_style(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION odeon_public_map_style(text) TO odeon_app;

-- 7. A style's colours are the live theme's: a publish, a rollback or an unpublish of the site
-- (the web style) or of the app (the app style) that changes the theme's colours touches every
-- map of the event, so the `maps` feed serves them again with their new style names and the live
-- channel announces it. Only `theme.colors` is compared; a version that keeps them touches nothing.
CREATE FUNCTION odeon_map_theme_changed() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  before jsonb;
  after jsonb;
BEGIN
  IF TG_ARGV[0] = 'site' THEN
    SELECT body #> '{site,theme,colors}' INTO before FROM public.site_versions
      WHERE event_id = OLD.event_id AND version = OLD.live_version;
    SELECT body #> '{site,theme,colors}' INTO after FROM public.site_versions
      WHERE event_id = NEW.event_id AND version = NEW.live_version;
  ELSE
    SELECT body #> '{app,theme,colors}' INTO before FROM public.app_versions
      WHERE event_id = OLD.event_id AND version = OLD.live_version;
    SELECT body #> '{app,theme,colors}' INTO after FROM public.app_versions
      WHERE event_id = NEW.event_id AND version = NEW.live_version;
  END IF;
  IF before IS DISTINCT FROM after THEN
    UPDATE public.maps m SET seq = m.seq FROM public.editions e
      WHERE e.event_id = NEW.event_id AND m.edition_id = e.id AND m.deleted_at IS NULL;
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER sites_map_theme_changed AFTER UPDATE OF live_version ON sites FOR EACH ROW
WHEN (OLD.live_version IS DISTINCT FROM NEW.live_version)
EXECUTE FUNCTION odeon_map_theme_changed('site');
CREATE TRIGGER apps_map_theme_changed AFTER UPDATE OF live_version ON apps FOR EACH ROW
WHEN (OLD.live_version IS DISTINCT FROM NEW.live_version)
EXECUTE FUNCTION odeon_map_theme_changed('app');

-- ---------------------------------------------------------------------------
-- Ticketing
-- ---------------------------------------------------------------------------

-- Native ticket sales: the payment accounts of an organization and the catalog of an edition.
--
-- - payment_accounts: an organization's Stripe accounts, reused by its events, with the legal
--   details receipts carry. Exported with the organization.
-- - payment_account_credentials: how each account reaches Stripe, sealed
--   (packages/core/src/secrets.ts) with the organization and the account as additional data,
--   beside what identifies it in `public`. connection says which way. `key`: a row holds the
--   restricted key and, once its webhook is set up, the endpoint's signing secret; webhook says
--   how its endpoint was made (automatic: by the server, whose Stripe id is webhook_endpoint_id;
--   manual: in Stripe's dashboard), null while there is no signing secret, and the account is
--   connected once webhook is set. `app`: the install's Stripe App is installed on the Stripe
--   account stripe_account_id, the row holds its access and refresh tokens, token_expires_at is
--   when the access token lapses, and the account is connected. checked_at and check_ok are the
--   last connection check. Never read back through the API, and left out of organization exports
--   (secretsToReenter), as app_store_credentials.
-- - ticket_types: what an edition sells. A feed table, served as `ticket-types` once published
--   and not hidden: feed columns, the touch trigger, the live notification, the rebase policies
--   and the translation triggers. short_id is the type's number in its edition, from 1, set by
--   odeon_assign_short_id and never reused there.
-- - allocations: pools of stock of an edition or of one of its sessions. ticket_type_ids lists
--   the types that draw from it, and all_types makes it the session's own pool that every type
--   sold for the session draws from. taken counts the tickets of paid and pending orders, live
--   holds and stock codes reserve; only the server writes it, with one conditional update, so the
--   table checks `taken >= 0` alone: staff may lower size below it to stop sales at once.
-- - price_lists: prices of session-scope types, `prices` as [{ ticketTypeId, price }].
-- - session_tickets: one session's sales: its price list, its own pool (room_allocation_id) and
--   its overrides. The derived_ columns hold what the session shows while it sells natively
--   (packages/core/src/tickets/derive.ts): writing them touches no session, so a change of
--   availability alone sends no live notification.
-- - ticket_settings: an edition's currency, terms, order button, payment accounts, whether
--   sales are open, and the questions asked once per order at checkout (form fields).
--   test_key_version is part of what the edition's test key is a MAC of
--   (packages/core/src/tickets/test-key.ts): raising it revokes every test checkout address.
-- - codes: an edition's discount and unlock codes (packages/core/src/tickets/codes.ts), unique per
--   edition among live ones. What one applies to is explicit: applies_to `allTypes`, or the types
--   of ticket_type_ids (never empty), the pool allocation_id or the session session_id; a type,
--   pool or session deleted is matched no more, so a scope never widens. used counts the tickets
--   that hold the code now (held, pending and paid, test orders aside), changed like an
--   allocation's taken: one conditional update, released after a guarded transition, so the
--   table checks `used >= 0` alone.
--
-- None but ticket_types has feed columns. Every table has org_id and row-level security, enabled
-- and forced, with org_isolation.

-- 1. Short ids, which a ticket's signed secret names: a session's in four bytes, a ticket type's
--    in two. A row given one (an organization imported with its rows) keeps it.
--
--    A session takes the next value of one sequence for the install, skipping a value its edition
--    already holds (an imported session's): sessions are written concurrently (imports, many
--    editors) and a sequence makes none wait for another. Its numbers grow across editions, so an
--    edition's are not 1, 2, 3.
--
--    A ticket type takes its edition's next number (editions.next_ticket_type_short_id), from 1:
--    two bytes would not last an install. Writing the counter locks the edition's row until the
--    transaction ends, so two writes adding types to one edition take turns.
CREATE SEQUENCE odeon_session_short_id_seq AS bigint MAXVALUE 4294967295;

CREATE FUNCTION odeon_assign_short_id() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  n bigint;
BEGIN
  IF NEW.short_id IS NOT NULL THEN
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'sessions' THEN
    LOOP
      n := nextval('public.odeon_session_short_id_seq');
      EXIT WHEN NOT EXISTS (SELECT 1 FROM public.sessions
        WHERE edition_id = NEW.edition_id AND short_id = n);
    END LOOP;
    NEW.short_id := n;
  ELSE
    UPDATE public.editions SET next_ticket_type_short_id = next_ticket_type_short_id + 1
      WHERE id = NEW.edition_id RETURNING next_ticket_type_short_id - 1 INTO NEW.short_id;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER sessions_short_id BEFORE INSERT ON sessions
FOR EACH ROW EXECUTE FUNCTION odeon_assign_short_id();

-- 2. Payment accounts and their sealed credentials.
CREATE TABLE payment_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  name text NOT NULL CHECK (name <> ''),
  mode text NOT NULL CHECK (mode IN ('live', 'test')),
  provider text NOT NULL CHECK (provider IN ('stripe')),
  legal_name text NOT NULL CHECK (legal_name <> ''),
  street_address text NOT NULL CHECK (street_address <> ''),
  tax_id text CHECK (tax_id <> ''),
  schema_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (org_id, id)
);
CREATE INDEX payment_accounts_org_idx ON payment_accounts (org_id, created_at, id);

CREATE TABLE payment_account_credentials (
  org_id text NOT NULL,
  payment_account_id uuid NOT NULL,
  sealed text NOT NULL,
  key_id text NOT NULL,
  public jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(public) = 'object'),
  webhook text CHECK (webhook IN ('automatic', 'manual')),
  webhook_endpoint_id text CHECK (webhook_endpoint_id IS NULL OR webhook = 'automatic'),
  connection text NOT NULL DEFAULT 'key' CHECK (connection IN ('key', 'app')),
  stripe_account_id text CHECK (stripe_account_id <> ''),
  token_expires_at timestamptz,
  checked_at timestamptz,
  check_ok boolean,
  updated_by text REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, payment_account_id),
  FOREIGN KEY (org_id, payment_account_id) REFERENCES payment_accounts (org_id, id),
  CHECK ((connection = 'app') = (stripe_account_id IS NOT NULL)),
  CHECK ((connection = 'app') = (token_expires_at IS NOT NULL)),
  CHECK (connection = 'key' OR webhook IS NULL)
);
CREATE INDEX payment_account_credentials_stripe_account_idx
  ON payment_account_credentials (stripe_account_id) WHERE stripe_account_id IS NOT NULL;

-- 3. Ticket types.
CREATE TABLE ticket_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  edition_id uuid NOT NULL,
  short_id integer NOT NULL CHECK (short_id BETWEEN 1 AND 65535),
  name jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(name) = 'object'),
  description jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(description) = 'object'),
  kind text NOT NULL CHECK (kind IN ('admission', 'addon')),
  scope text NOT NULL CHECK (scope IN ('edition', 'days', 'session')),
  days text[] NOT NULL DEFAULT '{}' CHECK (cardinality(days) <= 32),
  price integer NOT NULL CHECK (price BETWEEN 0 AND 100000000),
  tax_rate double precision CHECK (tax_rate BETWEEN 0 AND 100),
  sale_from timestamptz,
  sale_until timestamptz,
  min_per_order integer CHECK (min_per_order BETWEEN 1 AND 100),
  max_per_order integer CHECK (max_per_order BETWEEN 1 AND 100),
  personalized boolean,
  hidden boolean,
  requires_code boolean,
  check_in_text jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(check_in_text) = 'object'),
  -- A pass's booking rules (TicketType.booking): the sessions an edition type books.
  booking jsonb CHECK (booking IS NULL OR (jsonb_typeof(booking) = 'object' AND scope = 'edition')),
  position integer NOT NULL,
  status text NOT NULL CHECK (status IN ('draft', 'published')),
  published_at timestamptz,
  schema_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  seq bigint NOT NULL DEFAULT nextval('odeon_feed_seq'),
  xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  UNIQUE (org_id, id),
  CHECK (sale_until > sale_from),
  CHECK (max_per_order >= min_per_order),
  FOREIGN KEY (org_id, event_id, edition_id) REFERENCES editions (org_id, event_id, id)
);
CREATE UNIQUE INDEX ticket_types_edition_short_id_key ON ticket_types (edition_id, short_id);
CREATE INDEX ticket_types_edition_xid_idx ON ticket_types (edition_id, xid, seq);
CREATE INDEX ticket_types_scheduled_idx ON ticket_types (published_at)
  WHERE status = 'published' AND published_at IS NOT NULL;

CREATE TRIGGER ticket_types_short_id BEFORE INSERT ON ticket_types
FOR EACH ROW EXECUTE FUNCTION odeon_assign_short_id();

CREATE TRIGGER ticket_types_touch BEFORE INSERT OR UPDATE ON ticket_types
FOR EACH ROW EXECUTE FUNCTION odeon_touch_feed_row();

CREATE TRIGGER ticket_types_notify_insert AFTER INSERT ON ticket_types
REFERENCING NEW TABLE AS changed
FOR EACH STATEMENT EXECUTE FUNCTION odeon_notify_feed('ticket-types', 'edition', 'edition_id');
CREATE TRIGGER ticket_types_notify_update AFTER UPDATE ON ticket_types
REFERENCING NEW TABLE AS changed
FOR EACH STATEMENT EXECUTE FUNCTION odeon_notify_feed('ticket-types', 'edition', 'edition_id');
CREATE TRIGGER ticket_types_notify_delete AFTER DELETE ON ticket_types
REFERENCING OLD TABLE AS changed
FOR EACH STATEMENT EXECUTE FUNCTION odeon_notify_feed('ticket-types', 'edition', 'edition_id');

CREATE TRIGGER ticket_types_translations_deleted AFTER UPDATE ON ticket_types FOR EACH ROW
WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
EXECUTE FUNCTION odeon_forget_translation_state('ticket_type');
CREATE TRIGGER ticket_types_translations_removed AFTER DELETE ON ticket_types FOR EACH ROW
EXECUTE FUNCTION odeon_forget_translation_state('ticket_type');
CREATE TRIGGER ticket_types_search AFTER INSERT OR DELETE OR UPDATE OF name ON ticket_types
FOR EACH ROW EXECUTE FUNCTION odeon_search_sync('tr:name');

-- 4. Pools of stock.
CREATE TABLE allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  edition_id uuid NOT NULL,
  session_id uuid,
  name text CHECK (name <> ''),
  size integer CHECK (size BETWEEN 0 AND 10000000),
  all_types boolean,
  ticket_type_ids uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(ticket_type_ids) <= 200),
  taken integer NOT NULL DEFAULT 0 CHECK (taken >= 0),
  schema_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (org_id, id),
  CHECK (all_types IS NOT TRUE OR (session_id IS NOT NULL AND cardinality(ticket_type_ids) = 0)),
  FOREIGN KEY (org_id, event_id, edition_id) REFERENCES editions (org_id, event_id, id),
  FOREIGN KEY (org_id, event_id, session_id) REFERENCES sessions (org_id, event_id, id)
);
CREATE INDEX allocations_edition_idx ON allocations (edition_id, created_at, id);
CREATE INDEX allocations_session_idx ON allocations (session_id) WHERE session_id IS NOT NULL;
CREATE INDEX allocations_ticket_type_ids_idx ON allocations USING gin (ticket_type_ids);

-- 5. Price lists.
CREATE TABLE price_lists (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  edition_id uuid NOT NULL,
  name text NOT NULL CHECK (name <> ''),
  prices jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(prices) = 'array'),
  schema_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, event_id, edition_id) REFERENCES editions (org_id, event_id, id)
);
CREATE INDEX price_lists_edition_idx ON price_lists (edition_id, created_at, id);

-- 6. A session's sales: one live row per session.
CREATE TABLE session_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  edition_id uuid NOT NULL,
  session_id uuid NOT NULL,
  price_list_id uuid,
  room_allocation_id uuid,
  overrides jsonb CHECK (jsonb_typeof(overrides) = 'array'),
  derived_price_min double precision,
  derived_price_max double precision,
  derived_currency text CHECK (derived_currency ~ '^[A-Z]{3}$'),
  derived_on_sale_at timestamptz,
  derived_sale_until timestamptz,
  derived_availability text CHECK (derived_availability IN ('onSale', 'fewLeft', 'inCheckout',
    'soldOut', 'ended')),
  schema_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, event_id, edition_id) REFERENCES editions (org_id, event_id, id),
  FOREIGN KEY (org_id, event_id, session_id) REFERENCES sessions (org_id, event_id, id),
  FOREIGN KEY (org_id, price_list_id) REFERENCES price_lists (org_id, id),
  FOREIGN KEY (org_id, room_allocation_id) REFERENCES allocations (org_id, id)
);
CREATE UNIQUE INDEX session_tickets_session_key ON session_tickets (session_id)
  WHERE deleted_at IS NULL;
CREATE INDEX session_tickets_edition_idx ON session_tickets (edition_id, created_at, id);
CREATE INDEX session_tickets_price_list_idx ON session_tickets (price_list_id)
  WHERE price_list_id IS NOT NULL;

-- 7. An edition's ticket settings: one live row per edition.
CREATE TABLE ticket_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  edition_id uuid NOT NULL,
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  terms jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(terms) = 'object'),
  order_button_label jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(order_button_label) = 'object'),
  live_account_id uuid,
  test_account_id uuid,
  sales_open boolean,
  questions jsonb CHECK (jsonb_typeof(questions) = 'array'),
  test_key_version integer NOT NULL DEFAULT 1 CHECK (test_key_version >= 1),
  schema_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (org_id, id),
  CHECK (test_account_id <> live_account_id),
  FOREIGN KEY (org_id, event_id, edition_id) REFERENCES editions (org_id, event_id, id),
  FOREIGN KEY (org_id, live_account_id) REFERENCES payment_accounts (org_id, id),
  FOREIGN KEY (org_id, test_account_id) REFERENCES payment_accounts (org_id, id)
);
CREATE UNIQUE INDEX ticket_settings_edition_key ON ticket_settings (edition_id)
  WHERE deleted_at IS NULL;
CREATE INDEX ticket_settings_live_account_idx ON ticket_settings (live_account_id)
  WHERE live_account_id IS NOT NULL;
CREATE INDEX ticket_settings_test_account_idx ON ticket_settings (test_account_id)
  WHERE test_account_id IS NOT NULL;

CREATE TRIGGER ticket_settings_translations_deleted AFTER UPDATE ON ticket_settings FOR EACH ROW
WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
EXECUTE FUNCTION odeon_forget_translation_state('ticket_settings');
CREATE TRIGGER ticket_settings_translations_removed AFTER DELETE ON ticket_settings FOR EACH ROW
EXECUTE FUNCTION odeon_forget_translation_state('ticket_settings');

-- 8. Codes.
CREATE TABLE codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  edition_id uuid NOT NULL,
  code text NOT NULL CHECK (code ~ '^[A-Z0-9][A-Z0-9-]{2,39}$'),
  effect text NOT NULL CHECK (effect IN ('none', 'set', 'subtract', 'percent')),
  value double precision CHECK (value BETWEEN 0 AND 100000000),
  applies_to text NOT NULL CHECK (applies_to IN ('allTypes', 'ticketTypes', 'allocation',
    'session')),
  ticket_type_ids uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(ticket_type_ids) <= 200),
  allocation_id uuid,
  session_id uuid,
  max_uses integer CHECK (max_uses BETWEEN 1 AND 1000000),
  max_per_order integer CHECK (max_per_order BETWEEN 1 AND 100),
  valid_from timestamptz,
  valid_until timestamptz,
  tag text CHECK (tag <> '' AND length(tag) <= 60),
  used integer NOT NULL DEFAULT 0 CHECK (used >= 0),
  schema_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (org_id, id),
  CHECK (valid_until > valid_from),
  CHECK ((effect = 'none') = (value IS NULL)),
  CHECK (effect <> 'percent' OR value <= 100),
  CHECK ((applies_to = 'ticketTypes') = (cardinality(ticket_type_ids) > 0)),
  CHECK ((applies_to = 'allocation') = (allocation_id IS NOT NULL)),
  CHECK ((applies_to = 'session') = (session_id IS NOT NULL)),
  FOREIGN KEY (org_id, event_id, edition_id) REFERENCES editions (org_id, event_id, id)
);
CREATE UNIQUE INDEX codes_edition_code_key ON codes (edition_id, code) WHERE deleted_at IS NULL;
CREATE INDEX codes_edition_idx ON codes (edition_id, created_at, id);

-- 9. Tenancy.
ALTER TABLE payment_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_accounts FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON payment_accounts
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

ALTER TABLE payment_account_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_account_credentials FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON payment_account_credentials
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

ALTER TABLE ticket_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE ticket_types FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON ticket_types
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

ALTER TABLE allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE allocations FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON allocations
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

ALTER TABLE price_lists ENABLE ROW LEVEL SECURITY;
ALTER TABLE price_lists FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON price_lists
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

ALTER TABLE session_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE session_tickets FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON session_tickets
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

ALTER TABLE ticket_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE ticket_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON ticket_settings
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

ALTER TABLE codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE codes FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON codes
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- 10. Feed positions after a restore: the owner-only policies odeon_feed_rebase() turns on.
CREATE POLICY feed_rebase_read ON ticket_types FOR SELECT TO CURRENT_USER
  USING (current_setting('odeon.feed_rebase', true) = 'on');
CREATE POLICY feed_rebase_write ON ticket_types FOR UPDATE TO CURRENT_USER
  USING (current_setting('odeon.feed_rebase', true) = 'on')
  WITH CHECK (current_setting('odeon.feed_rebase', true) = 'on');

-- ---------------------------------------------------------------------------
-- Ticket sales: orders, tickets, payments
-- ---------------------------------------------------------------------------

-- What buyers hold and pay (packages/core/src/tickets/orders.ts). Every table is private: org_id,
-- row-level security enabled and forced with org_isolation, no feed columns. An organization
-- export carries them all but edition_signing_private_keys, including each order's and ticket's
-- access_secret: the archive opens every live order and ticket page and is handled as a secret.
--
-- - edition_signing_keys: the public halves of an edition's Ed25519 keys, by kid, which tickets'
--   signed secrets name. Never removed while a ticket names them; exported, so scanners of
--   another install verify tickets sold here.
-- - edition_signing_private_keys: the edition's active private key, sealed (secrets.ts) with the
--   organization and the edition as additional data. Left out of exports: an import makes a new
--   key with the next kid when it next sells.
-- - org_counters: the gapless receipt numbers of a payment account, taken by one UPDATE as the
--   last statement before a paying order commits.
-- - orders: the buyer and the money. state is held, pending, paid, expired or cancelled; whether
--   payments cover the total is derived from order_payments and order_refunds. basket_id is the
--   client's, unique per event, so a repeated creation answers the first order. sender_prefix is
--   the creator's /24 or /48 while the order is held, for the cap on unpaid stock per sender.
-- - order_lines: what the order asked for, with the price, discount and tax of each ticket as
--   held, the code its tickets took (code_id; a request line some of whose tickets took it is two
--   rows), and allocation_ids, the pools its stock was taken from (empty for a test order, which
--   never takes stock).
-- - tickets: one row per admission of a paid order, with its signed secret. stock_released turns
--   true once, when the ticket's stock goes back to its pools, so nothing releases it twice.
--   booked_with is the pass ticket that booked it.
-- - ticket_revocations: the seeds no scanner admits: a cancelled ticket's for good, a blocked
--   one's until lifted_at.
-- - payment_attempts: each start of a payment, numbered in its order, so a start never races an
--   expiry. At most 3 per order count (orders.payment_starts); a start the provider refused or
--   did not answer is failed, counts no more, and keeps the provider's failure_code and
--   failure_message for staff. superseding: replaced (a later start, staff marking the order paid
--   or cancelling it), its checkout still to be expired at the provider, which closes it.
-- - order_payments, order_refunds, order_disputes: money as the provider reports it. Nothing
--   deletes them.
-- - payment_events: the provider's events already handled, by id, per payment account.
-- - ticket_ledger: one row per ticket sold and per ticket cancelled (its amounts negated), test
--   tickets flagged, with the code the ticket took and what it took off (discount). Append-only for the server's role; reports read only this. Money paid and
--   refunded is in order_payments and order_refunds.
-- - device_orders, device_tickets: the orders and tickets app installs claimed with their links
--   (G3), with the token_version each link was made with and, for a ticket, its capability.
-- - device_emails, device_email_codes: the address an app install verified with a mailed code,
--   which shows it the paid orders of its event made with that address, and the code waiting to
--   be typed.

-- 1. An edition's signing keys.
CREATE TABLE edition_signing_keys (
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  edition_id uuid NOT NULL,
  kid smallint NOT NULL CHECK (kid BETWEEN 0 AND 255),
  public_key text NOT NULL CHECK (public_key ~ '^[A-Za-z0-9_-]{43}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, edition_id, kid),
  FOREIGN KEY (org_id, event_id, edition_id) REFERENCES editions (org_id, event_id, id)
);

CREATE TABLE edition_signing_private_keys (
  org_id text NOT NULL,
  edition_id uuid NOT NULL,
  kid smallint NOT NULL,
  sealed text NOT NULL,
  key_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, edition_id),
  FOREIGN KEY (org_id, edition_id, kid) REFERENCES edition_signing_keys (org_id, edition_id, kid)
);

-- 2. Receipt numbers per payment account.
CREATE TABLE org_counters (
  org_id text NOT NULL,
  payment_account_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('receipt')),
  value bigint NOT NULL CHECK (value >= 1),
  PRIMARY KEY (org_id, payment_account_id, kind),
  FOREIGN KEY (org_id, payment_account_id) REFERENCES payment_accounts (org_id, id)
);

-- 3. Orders and their lines.
CREATE TABLE orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  edition_id uuid NOT NULL,
  code text NOT NULL CHECK (code ~ '^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$'),
  basket_id text CHECK (basket_id ~ '^[A-Za-z0-9_-]{22,64}$'),
  state text NOT NULL CHECK (state IN ('held', 'pending', 'paid', 'expired', 'cancelled')),
  source text NOT NULL CHECK (source IN ('web', 'app', 'go', 'staff')),
  test boolean NOT NULL DEFAULT false,
  email text CHECK (length(email) <= 254),
  name text CHECK (length(name) <= 200),
  locale text CHECK (length(locale) <= 35),
  answers jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(answers) = 'object'),
  consent boolean,
  terms_accepted_at timestamptz,
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  total integer NOT NULL CHECK (total >= 0),
  held_until timestamptz,
  -- When the sweeper last looked at the lapsed hold and left it held: it takes those last.
  swept_at timestamptz,
  payment_account_id uuid,
  payment_starts smallint NOT NULL DEFAULT 0 CHECK (payment_starts BETWEEN 0 AND 3),
  sender_prefix text,
  replaced_by uuid,
  receipt_number bigint CHECK (receipt_number >= 1),
  needs_review boolean NOT NULL DEFAULT false,
  access_secret text NOT NULL CHECK (access_secret ~ '^[A-Za-z0-9_-]{22}$'),
  token_version integer NOT NULL DEFAULT 1 CHECK (token_version >= 1),
  claim_hash text CHECK (claim_hash ~ '^[0-9a-f]{64}$'),
  claimed_by_device uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz,
  ended_at timestamptz,
  anonymized_at timestamptz,
  UNIQUE (org_id, id),
  UNIQUE (org_id, code),
  UNIQUE (org_id, payment_account_id, receipt_number),
  FOREIGN KEY (org_id, event_id, edition_id) REFERENCES editions (org_id, event_id, id),
  FOREIGN KEY (org_id, payment_account_id) REFERENCES payment_accounts (org_id, id),
  FOREIGN KEY (org_id, replaced_by) REFERENCES orders (org_id, id)
);
CREATE UNIQUE INDEX orders_basket_key ON orders (event_id, basket_id) WHERE basket_id IS NOT NULL;
CREATE INDEX orders_held_idx ON orders (held_until) WHERE state = 'held';
CREATE INDEX orders_edition_held_idx ON orders (edition_id) WHERE state = 'held';
CREATE INDEX orders_sender_idx ON orders (event_id, sender_prefix) WHERE state = 'held';
CREATE INDEX orders_event_email_idx ON orders (event_id, lower(email)) WHERE email IS NOT NULL;
CREATE INDEX orders_edition_idx ON orders (edition_id, created_at, id);
CREATE INDEX orders_updated_idx ON orders (updated_at);
CREATE INDEX orders_claim_idx ON orders (event_id, claim_hash) WHERE claim_hash IS NOT NULL;

CREATE TABLE order_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  order_id uuid NOT NULL,
  position smallint NOT NULL CHECK (position >= 0),
  ticket_type_id uuid NOT NULL,
  session_id uuid,
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 100),
  list_price integer NOT NULL CHECK (list_price >= 0),
  discount integer NOT NULL DEFAULT 0 CHECK (discount >= 0),
  price integer NOT NULL CHECK (price >= 0),
  tax integer NOT NULL CHECK (tax >= 0),
  tax_rate double precision NOT NULL DEFAULT 0 CHECK (tax_rate BETWEEN 0 AND 100),
  code_id uuid,
  allocation_ids uuid[] NOT NULL DEFAULT '{}',
  holders jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(holders) = 'array'),
  UNIQUE (org_id, id),
  CHECK (price = list_price - discount),
  CHECK (code_id IS NOT NULL OR discount = 0),
  FOREIGN KEY (org_id, order_id) REFERENCES orders (org_id, id),
  FOREIGN KEY (org_id, ticket_type_id) REFERENCES ticket_types (org_id, id),
  FOREIGN KEY (org_id, session_id) REFERENCES sessions (org_id, id),
  FOREIGN KEY (org_id, code_id) REFERENCES codes (org_id, id)
);
CREATE INDEX order_lines_order_idx ON order_lines (order_id, position);
CREATE INDEX order_lines_code_idx ON order_lines (code_id) WHERE code_id IS NOT NULL;

-- 4. Tickets and the seeds scanners refuse.
CREATE TABLE tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  edition_id uuid NOT NULL,
  order_id uuid NOT NULL,
  -- The line it was sold with; none for a booking, which a pass of the order made (booked_with).
  line_id uuid,
  position smallint NOT NULL CHECK (position >= 0),
  ticket_type_id uuid NOT NULL,
  session_id uuid,
  list_price integer NOT NULL CHECK (list_price >= 0),
  discount integer NOT NULL DEFAULT 0 CHECK (discount >= 0),
  price integer NOT NULL CHECK (price >= 0),
  tax integer NOT NULL CHECK (tax >= 0),
  tax_rate double precision NOT NULL DEFAULT 0,
  code_id uuid,
  booked_with uuid,
  -- A pass's bookings that are not cancelled, counted under its row's lock (A9).
  uses integer NOT NULL DEFAULT 0 CHECK (uses >= 0),
  holder_name text CHECK (length(holder_name) <= 200),
  holder_email text CHECK (length(holder_email) <= 254),
  state text NOT NULL CHECK (state IN ('valid', 'cancelled', 'blocked')),
  stock_released boolean NOT NULL DEFAULT false,
  allocation_ids uuid[] NOT NULL DEFAULT '{}',
  test boolean NOT NULL DEFAULT false,
  kid smallint NOT NULL,
  seed text NOT NULL CHECK (seed ~ '^[A-Za-z0-9_-]{16}$'),
  secret text NOT NULL,
  access_secret text NOT NULL CHECK (access_secret ~ '^[A-Za-z0-9_-]{22}$'),
  token_version integer NOT NULL DEFAULT 1 CHECK (token_version >= 1),
  -- The staff or provider refund that returned its money, once one did.
  refund_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  UNIQUE (org_id, id),
  UNIQUE (edition_id, seed),
  FOREIGN KEY (org_id, event_id, edition_id) REFERENCES editions (org_id, event_id, id),
  FOREIGN KEY (org_id, order_id) REFERENCES orders (org_id, id),
  FOREIGN KEY (org_id, line_id) REFERENCES order_lines (org_id, id),
  FOREIGN KEY (org_id, ticket_type_id) REFERENCES ticket_types (org_id, id),
  FOREIGN KEY (org_id, session_id) REFERENCES sessions (org_id, id),
  FOREIGN KEY (org_id, edition_id, kid) REFERENCES edition_signing_keys (org_id, edition_id, kid),
  -- Deferrable: an organization's import puts a booking in before or after its pass.
  FOREIGN KEY (org_id, booked_with) REFERENCES tickets (org_id, id) DEFERRABLE INITIALLY IMMEDIATE,
  FOREIGN KEY (org_id, code_id) REFERENCES codes (org_id, id),
  CHECK ((line_id IS NULL) = (booked_with IS NOT NULL)),
  CHECK (booked_with IS NULL OR (session_id IS NOT NULL AND code_id IS NULL))
);
CREATE INDEX tickets_order_idx ON tickets (order_id, position);
CREATE INDEX tickets_session_idx ON tickets (session_id) WHERE session_id IS NOT NULL;
CREATE INDEX tickets_booked_with_idx ON tickets (booked_with) WHERE booked_with IS NOT NULL;

CREATE TABLE ticket_revocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  edition_id uuid NOT NULL,
  ticket_id uuid NOT NULL,
  seed text NOT NULL,
  reason text NOT NULL CHECK (reason IN ('cancelled', 'blocked')),
  created_at timestamptz NOT NULL DEFAULT now(),
  lifted_at timestamptz,
  FOREIGN KEY (org_id, ticket_id) REFERENCES tickets (org_id, id)
);
CREATE INDEX ticket_revocations_edition_idx ON ticket_revocations (edition_id, created_at);
CREATE INDEX ticket_revocations_ticket_idx ON ticket_revocations (ticket_id);

-- 5. Payments.
CREATE TABLE payment_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  order_id uuid NOT NULL,
  number smallint NOT NULL CHECK (number >= 1),
  state text NOT NULL CHECK (state IN ('creating', 'open', 'superseding', 'completed', 'expired',
    'failed')),
  checkout_session_id text,
  failure_code text,
  failure_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  UNIQUE (order_id, number),
  FOREIGN KEY (org_id, order_id) REFERENCES orders (org_id, id)
);
CREATE UNIQUE INDEX payment_attempts_session_key ON payment_attempts (checkout_session_id)
  WHERE checkout_session_id IS NOT NULL;

CREATE TABLE order_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  order_id uuid NOT NULL,
  attempt_id uuid,
  provider text NOT NULL CHECK (provider IN ('stripe', 'manual')),
  amount integer NOT NULL CHECK (amount >= 0),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  state text NOT NULL CHECK (state IN ('pending', 'confirmed', 'failed')),
  checkout_session_id text,
  payment_intent_id text,
  charge_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz,
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, order_id) REFERENCES orders (org_id, id),
  FOREIGN KEY (org_id, attempt_id) REFERENCES payment_attempts (org_id, id)
);
CREATE UNIQUE INDEX order_payments_session_key ON order_payments (provider, checkout_session_id)
  WHERE checkout_session_id IS NOT NULL;
CREATE INDEX order_payments_order_idx ON order_payments (order_id);
CREATE INDEX order_payments_intent_idx ON order_payments (payment_intent_id)
  WHERE payment_intent_id IS NOT NULL;
CREATE INDEX order_payments_charge_idx ON order_payments (charge_id) WHERE charge_id IS NOT NULL;

CREATE TABLE order_refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  order_id uuid NOT NULL,
  payment_id uuid,
  amount integer NOT NULL CHECK (amount >= 0),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  state text NOT NULL CHECK (state IN ('pending', 'succeeded', 'failed', 'canceled')),
  source text NOT NULL CHECK (source IN ('provider', 'automatic', 'staff')),
  reason text CHECK (length(reason) <= 200),
  provider_refund_id text,
  receipt_number bigint CHECK (receipt_number >= 1),
  -- A staff refund: the tickets it returns the money of, whether staff returned the money
  -- themselves (`manual`) rather than through the provider, and the key that makes a repeated
  -- request answer the refund the first one made.
  ticket_ids uuid[] NOT NULL DEFAULT '{}',
  manual boolean NOT NULL DEFAULT false,
  request_key text CHECK (length(request_key) <= 100),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  CHECK (NOT manual OR source = 'staff'),
  FOREIGN KEY (org_id, order_id) REFERENCES orders (org_id, id),
  FOREIGN KEY (org_id, payment_id) REFERENCES order_payments (org_id, id)
);
CREATE UNIQUE INDEX order_refunds_provider_key ON order_refunds (provider_refund_id)
  WHERE provider_refund_id IS NOT NULL;
CREATE UNIQUE INDEX order_refunds_request_key ON order_refunds (order_id, request_key)
  WHERE request_key IS NOT NULL;
ALTER TABLE tickets ADD FOREIGN KEY (org_id, refund_id) REFERENCES order_refunds (org_id, id);
CREATE INDEX order_refunds_order_idx ON order_refunds (order_id);

CREATE TABLE order_disputes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  order_id uuid NOT NULL,
  dispute_id text NOT NULL,
  charge_id text,
  amount integer NOT NULL CHECK (amount >= 0),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  status text NOT NULL,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  UNIQUE (dispute_id),
  FOREIGN KEY (org_id, order_id) REFERENCES orders (org_id, id)
);
CREATE INDEX order_disputes_order_idx ON order_disputes (order_id);

CREATE TABLE payment_events (
  org_id text NOT NULL,
  payment_account_id uuid NOT NULL,
  event_id text NOT NULL,
  type text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, payment_account_id, event_id),
  FOREIGN KEY (org_id, payment_account_id) REFERENCES payment_accounts (org_id, id)
);

-- 6. The ledger.
CREATE TABLE ticket_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  edition_id uuid NOT NULL,
  order_id uuid NOT NULL,
  ticket_id uuid,
  -- `sold` and `cancelled` count tickets and their value; `refunded` is money given back, for a
  -- ticket or, with no ticket, a part refund the provider reported that names none.
  kind text NOT NULL CHECK (kind IN ('sold', 'cancelled', 'refunded')),
  ticket_type_id uuid,
  session_id uuid,
  amount integer NOT NULL,
  tax integer NOT NULL,
  tax_rate double precision,
  code_id uuid,
  discount integer NOT NULL DEFAULT 0,
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  test boolean NOT NULL,
  refund_id uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((kind = 'refunded') = (refund_id IS NOT NULL)),
  FOREIGN KEY (org_id, event_id, edition_id) REFERENCES editions (org_id, event_id, id),
  FOREIGN KEY (org_id, order_id) REFERENCES orders (org_id, id),
  FOREIGN KEY (org_id, ticket_id) REFERENCES tickets (org_id, id),
  FOREIGN KEY (org_id, code_id) REFERENCES codes (org_id, id),
  FOREIGN KEY (org_id, refund_id) REFERENCES order_refunds (org_id, id)
);
CREATE INDEX ticket_ledger_code_idx ON ticket_ledger (code_id) WHERE code_id IS NOT NULL;
CREATE INDEX ticket_ledger_edition_idx ON ticket_ledger (edition_id, created_at);
CREATE INDEX ticket_ledger_order_idx ON ticket_ledger (order_id);

-- 7. What app installs claimed (G3). An install of the event's app claims a whole order with its
--    order link (device_orders) or one ticket with a ticket link (device_tickets), keeping the
--    token_version of the row its link was made with: a read or a pass booking through the claim
--    checks it against the row's current one, so raising token_version cuts every install off at
--    once. capability is what the claim lets the install do with a ticket: `manage` (an order
--    link, a manage link) books sessions with a pass, `view` shows it. Several installs may claim
--    the same order or ticket. A claim goes with its install, and when its order is anonymized,
--    erased or removed.
CREATE TABLE device_orders (
  org_id text NOT NULL,
  device_id uuid NOT NULL,
  order_id uuid NOT NULL,
  claimed_token_version integer NOT NULL CHECK (claimed_token_version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (device_id, order_id),
  FOREIGN KEY (org_id, device_id) REFERENCES devices (org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, order_id) REFERENCES orders (org_id, id) ON DELETE CASCADE
);
CREATE INDEX device_orders_order_idx ON device_orders (order_id);

CREATE TABLE device_tickets (
  org_id text NOT NULL,
  device_id uuid NOT NULL,
  ticket_id uuid NOT NULL,
  -- The ticket's order: what anonymizing and erasing an order find its claims by.
  order_id uuid NOT NULL,
  claimed_token_version integer NOT NULL CHECK (claimed_token_version >= 1),
  capability text NOT NULL CHECK (capability IN ('view', 'manage')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (device_id, ticket_id),
  FOREIGN KEY (org_id, device_id) REFERENCES devices (org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, ticket_id) REFERENCES tickets (org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, order_id) REFERENCES orders (org_id, id) ON DELETE CASCADE
);
CREATE INDEX device_tickets_ticket_idx ON device_tickets (ticket_id);
CREATE INDEX device_tickets_order_idx ON device_tickets (order_id);

-- An install's verified address (email, trimmed and lowercased as "find my orders" compares it):
-- every read of its tickets adds the paid orders of its event whose buyer's address is this one,
-- not test ones, with `manage`, computed then and never stored, so a change of an order's address,
-- an anonymized or erased order and a later order take effect at the next read. One per install;
-- verifying another replaces it. It goes with its install, and when staff erase the address.
CREATE TABLE device_emails (
  org_id text NOT NULL,
  device_id uuid PRIMARY KEY,
  email text NOT NULL CHECK (email = lower(btrim(email)) AND length(email) BETWEEN 3 AND 254),
  verified_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (org_id, device_id) REFERENCES devices (org_id, id) ON DELETE CASCADE
);
CREATE INDEX device_emails_email_idx ON device_emails (email);

-- The code mailed to an address an install asked to verify: 6 digits, kept as an HMAC (under a key
-- derived from the server's secret) of the install, the address and the code, valid until
-- expires_at for one success; each wrong try counts in attempts, and the fifth ends it. One per
-- install: asking again replaces it.
CREATE TABLE device_email_codes (
  org_id text NOT NULL,
  device_id uuid PRIMARY KEY,
  email text NOT NULL,
  code_hash text NOT NULL CHECK (code_hash ~ '^[0-9a-f]{64}$'),
  attempts smallint NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (org_id, device_id) REFERENCES devices (org_id, id) ON DELETE CASCADE
);
CREATE INDEX device_email_codes_email_idx ON device_email_codes (email);

-- 8. Tenancy.
ALTER TABLE edition_signing_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE edition_signing_keys FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON edition_signing_keys
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

ALTER TABLE edition_signing_private_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE edition_signing_private_keys FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON edition_signing_private_keys
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

ALTER TABLE org_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE org_counters FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON org_counters
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE orders FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON orders
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

ALTER TABLE order_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_lines FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON order_lines
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

ALTER TABLE tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE tickets FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON tickets
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

ALTER TABLE ticket_revocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE ticket_revocations FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON ticket_revocations
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

ALTER TABLE payment_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_attempts FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON payment_attempts
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

ALTER TABLE order_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_payments FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON order_payments
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

ALTER TABLE order_refunds ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_refunds FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON order_refunds
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

ALTER TABLE order_disputes ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_disputes FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON order_disputes
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

ALTER TABLE payment_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_events FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON payment_events
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

ALTER TABLE device_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE device_orders FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON device_orders
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

ALTER TABLE device_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE device_tickets FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON device_tickets
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

ALTER TABLE device_emails ENABLE ROW LEVEL SECURITY;
ALTER TABLE device_emails FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON device_emails
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

ALTER TABLE device_email_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE device_email_codes FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON device_email_codes
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

ALTER TABLE ticket_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE ticket_ledger FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON ticket_ledger
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- The server may add ledger rows and read them, never change or remove them.
REVOKE UPDATE, DELETE, TRUNCATE ON ticket_ledger FROM odeon_app;

-- Staff remove test orders (C10) with everything that hangs off them, their ledger rows included:
-- only orders flagged test, of the organization of the transaction (withOrg), so the ledger of
-- real sales stays append-only. Answers how many orders it removed.
CREATE FUNCTION odeon_remove_test_orders(p_ids uuid[]) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_org text := current_setting('odeon.org_id', true);
  v_ids uuid[];
BEGIN
  IF v_org IS NULL OR v_org = '' THEN
    RAISE EXCEPTION 'odeon_remove_test_orders runs inside withOrg';
  END IF;
  SELECT coalesce(array_agg(o.id), '{}') INTO v_ids FROM public.orders o
    WHERE o.id = ANY(p_ids) AND o.org_id = v_org AND o.test;
  IF cardinality(v_ids) = 0 THEN
    RETURN 0;
  END IF;
  DELETE FROM public.ticket_ledger WHERE order_id = ANY(v_ids) AND test;
  DELETE FROM public.ticket_revocations r USING public.tickets t
    WHERE r.ticket_id = t.id AND t.order_id = ANY(v_ids);
  UPDATE public.tickets SET refund_id = NULL WHERE order_id = ANY(v_ids);
  DELETE FROM public.order_refunds WHERE order_id = ANY(v_ids);
  DELETE FROM public.tickets WHERE order_id = ANY(v_ids) AND booked_with IS NOT NULL;
  DELETE FROM public.tickets WHERE order_id = ANY(v_ids);
  DELETE FROM public.order_disputes WHERE order_id = ANY(v_ids);
  DELETE FROM public.order_payments WHERE order_id = ANY(v_ids);
  DELETE FROM public.payment_attempts WHERE order_id = ANY(v_ids);
  DELETE FROM public.order_lines WHERE order_id = ANY(v_ids);
  UPDATE public.orders SET replaced_by = NULL WHERE replaced_by = ANY(v_ids);
  DELETE FROM public.orders WHERE id = ANY(v_ids);
  RETURN cardinality(v_ids);
END
$$;
REVOKE EXECUTE ON FUNCTION odeon_remove_test_orders(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION odeon_remove_test_orders(uuid[]) TO odeon_app;

-- 9. Lookups before withOrg. A buyer's link names an order or a ticket by id, and a provider's
-- webhook a payment account: the server finds the organization first, as for forms. Each function
-- returns ids and nothing else. odeon_webhook_payment_account answers for a suspended organization
-- too: money its provider reports is recorded whatever the organization's state.
-- odeon_webhook_stripe_app_accounts lists the payment accounts of a mode connected through the
-- install's Stripe App to one Stripe account: several may be, of one organization or of more.
-- odeon_stale_holds lists, for the sweeper, the held orders of every organization whose hold
-- lapsed more than a minute ago: those it has not looked at first, oldest first, then those it
-- left held (`swept_at`), the longest left first, so holds it cannot end never keep it from others.
CREATE POLICY public_lookup ON orders FOR SELECT TO CURRENT_USER
  USING (current_setting('odeon.public_lookup', true) = 'on');
CREATE POLICY public_lookup ON tickets FOR SELECT TO CURRENT_USER
  USING (current_setting('odeon.public_lookup', true) = 'on');
CREATE POLICY public_lookup ON payment_accounts FOR SELECT TO CURRENT_USER
  USING (current_setting('odeon.public_lookup', true) = 'on');
CREATE POLICY public_lookup ON payment_account_credentials FOR SELECT TO CURRENT_USER
  USING (current_setting('odeon.public_lookup', true) = 'on');

CREATE FUNCTION odeon_public_order(p_id uuid) RETURNS TABLE (org_id text, event_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM set_config('odeon.public_lookup', 'on', true);
  RETURN QUERY SELECT o.org_id, o.event_id FROM public.orders o WHERE o.id = p_id;
  PERFORM set_config('odeon.public_lookup', '', true);
END
$$;

CREATE FUNCTION odeon_public_ticket(p_id uuid) RETURNS TABLE (org_id text, event_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM set_config('odeon.public_lookup', 'on', true);
  RETURN QUERY SELECT t.org_id, t.event_id FROM public.tickets t WHERE t.id = p_id;
  PERFORM set_config('odeon.public_lookup', '', true);
END
$$;

CREATE FUNCTION odeon_webhook_payment_account(p_id uuid) RETURNS TABLE (org_id text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM set_config('odeon.public_lookup', 'on', true);
  RETURN QUERY SELECT a.org_id FROM public.payment_accounts a WHERE a.id = p_id;
  PERFORM set_config('odeon.public_lookup', '', true);
END
$$;

CREATE FUNCTION odeon_webhook_stripe_app_accounts(p_stripe_account text, p_mode text)
RETURNS TABLE (org_id text, account_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM set_config('odeon.public_lookup', 'on', true);
  RETURN QUERY SELECT a.org_id, a.id FROM public.payment_account_credentials c
    JOIN public.payment_accounts a ON a.id = c.payment_account_id
    WHERE c.stripe_account_id = p_stripe_account AND c.connection = 'app' AND a.mode = p_mode
    ORDER BY a.id;
  PERFORM set_config('odeon.public_lookup', '', true);
END
$$;

CREATE FUNCTION odeon_stale_holds(p_limit integer) RETURNS TABLE (org_id text, order_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM set_config('odeon.public_lookup', 'on', true);
  RETURN QUERY SELECT o.org_id, o.id FROM public.orders o
    WHERE o.state = 'held' AND o.held_until < now() - interval '60 seconds'
    ORDER BY o.swept_at NULLS FIRST, o.held_until LIMIT p_limit;
  PERFORM set_config('odeon.public_lookup', '', true);
END
$$;

-- odeon_recent_sales lists the editions whose orders changed since p_since, for the sweeper to
-- derive again what their sessions show.
CREATE FUNCTION odeon_recent_sales(p_since timestamptz)
RETURNS TABLE (org_id text, edition_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM set_config('odeon.public_lookup', 'on', true);
  RETURN QUERY SELECT DISTINCT o.org_id, o.edition_id FROM public.orders o
    WHERE o.updated_at >= p_since AND NOT o.test;
  PERFORM set_config('odeon.public_lookup', '', true);
END
$$;

REVOKE EXECUTE ON FUNCTION odeon_public_order(uuid), odeon_public_ticket(uuid),
  odeon_webhook_payment_account(uuid), odeon_webhook_stripe_app_accounts(text, text),
  odeon_stale_holds(integer),
  odeon_recent_sales(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION odeon_public_order(uuid), odeon_public_ticket(uuid),
  odeon_webhook_payment_account(uuid), odeon_webhook_stripe_app_accounts(text, text),
  odeon_stale_holds(integer),
  odeon_recent_sales(timestamptz) TO odeon_app;

-- ---------------------------------------------------------------------------
-- Check-in: lists, paired scanners and their scans
-- ---------------------------------------------------------------------------

-- What doors admit and who scanned what (packages/core/src/tickets/checkin.ts). Private tables:
-- org_id, row-level security enabled and forced with org_isolation, no feed columns.
--
-- - checkin_lists: what a scanner admits (H1): the edition, a day or a session, of some types or
--   every admission type, inside a window (absent: the server's default, checkin.ts). automatic
--   marks a session's own list, made with its sales, one live per session, and an edition's
--   own list, made once its sales open with a pass or day ticket, one live per edition.
--   fast_mode lets its scanners decide locally first.
-- - checkin_devices: a paired openodeon Scan install of one edition: its name, gate, profile
--   (gate: no buyer data; names: holders' names and order codes), the lists it scans (empty: the
--   edition's active lists), the hash of its token, and what it last reported.
-- - checkin_pairings: single-use pairing codes, by the hash of their token: shown as a QR code
--   and good for minutes, or sent as a link (invite) and good for two days.
-- - checkin_scans: one row per admission. Uniqueness of an admission per (ticket, list) is the
--   online decision's, under an advisory lock; uploads of offline admissions are always kept, so
--   two offline devices admitting one ticket leave two rows (the duplicate report). nonce is the
--   device's, unique per device. An undone scan (undone_at) no longer counts. device_id is null
--   for a check-in staff made in the admin.

CREATE TABLE checkin_lists (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  edition_id uuid NOT NULL,
  name text CHECK (name <> '' AND length(name) <= 200),
  admits text NOT NULL CHECK (admits IN ('edition', 'day', 'session')),
  day date,
  session_id uuid,
  automatic boolean,
  ticket_type_ids uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(ticket_type_ids) <= 200),
  valid_from timestamptz,
  valid_until timestamptz,
  fast_mode boolean,
  schema_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (org_id, id),
  CHECK ((admits = 'day') = (day IS NOT NULL)),
  CHECK ((admits = 'session') = (session_id IS NOT NULL)),
  CHECK (automatic IS NOT TRUE OR admits IN ('session', 'edition')),
  CHECK (valid_until > valid_from),
  FOREIGN KEY (org_id, event_id, edition_id) REFERENCES editions (org_id, event_id, id),
  FOREIGN KEY (org_id, session_id) REFERENCES sessions (org_id, id)
);
CREATE UNIQUE INDEX checkin_lists_automatic_key ON checkin_lists (session_id)
  WHERE automatic AND deleted_at IS NULL;
CREATE UNIQUE INDEX checkin_lists_automatic_edition_key ON checkin_lists (edition_id)
  WHERE automatic AND admits = 'edition' AND deleted_at IS NULL;
CREATE INDEX checkin_lists_edition_idx ON checkin_lists (edition_id, created_at, id);
CREATE INDEX checkin_lists_session_idx ON checkin_lists (session_id) WHERE session_id IS NOT NULL;

CREATE TABLE checkin_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  edition_id uuid NOT NULL,
  name text NOT NULL CHECK (name <> '' AND length(name) <= 100),
  gate text CHECK (gate <> '' AND length(gate) <= 100),
  profile text NOT NULL CHECK (profile IN ('gate', 'names')),
  list_ids uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(list_ids) <= 200),
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  platform text CHECK (length(platform) <= 100),
  app_version text CHECK (length(app_version) <= 50),
  queued integer CHECK (queued >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz,
  last_sync_at timestamptz,
  revoked_at timestamptz,
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, event_id, edition_id) REFERENCES editions (org_id, event_id, id)
);
CREATE INDEX checkin_devices_edition_idx ON checkin_devices (edition_id, created_at, id);

CREATE TABLE checkin_pairings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  edition_id uuid NOT NULL,
  code_hash text NOT NULL UNIQUE CHECK (code_hash ~ '^[0-9a-f]{64}$'),
  name text NOT NULL CHECK (name <> '' AND length(name) <= 100),
  gate text CHECK (gate <> '' AND length(gate) <= 100),
  profile text NOT NULL CHECK (profile IN ('gate', 'names')),
  list_ids uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(list_ids) <= 200),
  invite boolean NOT NULL DEFAULT false,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  device_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, event_id, edition_id) REFERENCES editions (org_id, event_id, id),
  FOREIGN KEY (org_id, device_id) REFERENCES checkin_devices (org_id, id)
);
CREATE INDEX checkin_pairings_expires_idx ON checkin_pairings (expires_at);

CREATE TABLE checkin_scans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  event_id uuid NOT NULL,
  edition_id uuid NOT NULL,
  list_id uuid NOT NULL,
  ticket_id uuid NOT NULL,
  -- The seed of the secret scanned: an earlier secret of a reissued ticket counts for it too.
  seed text NOT NULL CHECK (seed ~ '^[A-Za-z0-9_-]{16}$'),
  device_id uuid,
  nonce text NOT NULL CHECK (nonce ~ '^[A-Za-z0-9_-]{16,64}$'),
  -- When it was scanned: the server's clock online, the device's for an upload.
  scanned_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- Decided on the device (an upload) rather than by the server.
  offline boolean NOT NULL DEFAULT false,
  undone_at timestamptz,
  -- Set when the device undid it; null with undone_at when staff did in the admin.
  undone_by uuid,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, event_id, edition_id) REFERENCES editions (org_id, event_id, id),
  FOREIGN KEY (org_id, list_id) REFERENCES checkin_lists (org_id, id),
  FOREIGN KEY (org_id, ticket_id) REFERENCES tickets (org_id, id),
  FOREIGN KEY (org_id, device_id) REFERENCES checkin_devices (org_id, id),
  FOREIGN KEY (org_id, undone_by) REFERENCES checkin_devices (org_id, id)
);
CREATE UNIQUE INDEX checkin_scans_nonce_key ON checkin_scans (device_id, nonce)
  WHERE device_id IS NOT NULL;
CREATE INDEX checkin_scans_ticket_idx ON checkin_scans (ticket_id, list_id);
CREATE INDEX checkin_scans_list_idx ON checkin_scans (list_id, scanned_at);
CREATE INDEX checkin_scans_changes_idx ON checkin_scans (edition_id, updated_at, id);
CREATE INDEX tickets_changes_idx ON tickets (edition_id, updated_at, id);
CREATE INDEX ticket_revocations_ticket_seed_idx ON ticket_revocations (seed);

ALTER TABLE checkin_lists ENABLE ROW LEVEL SECURITY;
ALTER TABLE checkin_lists FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON checkin_lists
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

ALTER TABLE checkin_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE checkin_devices FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON checkin_devices
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

ALTER TABLE checkin_pairings ENABLE ROW LEVEL SECURITY;
ALTER TABLE checkin_pairings FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON checkin_pairings
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

ALTER TABLE checkin_scans ENABLE ROW LEVEL SECURITY;
ALTER TABLE checkin_scans FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON checkin_scans
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

-- Lookups before withOrg: a scanner's token names its device, a pairing code its pairing, both by
-- the hash of the token. odeon_checkin_device also notes when the device was last seen (at most
-- every 30 seconds). Each returns ids and nothing else.
CREATE POLICY public_lookup ON checkin_devices TO CURRENT_USER
  USING (current_setting('odeon.public_lookup', true) = 'on')
  WITH CHECK (current_setting('odeon.public_lookup', true) = 'on');
CREATE POLICY public_lookup ON checkin_pairings FOR SELECT TO CURRENT_USER
  USING (current_setting('odeon.public_lookup', true) = 'on');

CREATE FUNCTION odeon_checkin_device(p_token_hash text)
RETURNS TABLE (org_id text, device_id uuid, revoked boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM set_config('odeon.public_lookup', 'on', true);
  UPDATE public.checkin_devices d SET last_seen_at = now()
    WHERE d.token_hash = p_token_hash AND d.revoked_at IS NULL
      AND (d.last_seen_at IS NULL OR d.last_seen_at < now() - interval '30 seconds');
  RETURN QUERY SELECT d.org_id, d.id, d.revoked_at IS NOT NULL FROM public.checkin_devices d
    WHERE d.token_hash = p_token_hash;
  PERFORM set_config('odeon.public_lookup', '', true);
END
$$;

CREATE FUNCTION odeon_checkin_pairing(p_code_hash text)
RETURNS TABLE (org_id text, pairing_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM set_config('odeon.public_lookup', 'on', true);
  RETURN QUERY SELECT p.org_id, p.id FROM public.checkin_pairings p
    WHERE p.code_hash = p_code_hash;
  PERFORM set_config('odeon.public_lookup', '', true);
END
$$;

REVOKE EXECUTE ON FUNCTION odeon_checkin_device(text), odeon_checkin_pairing(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION odeon_checkin_device(text), odeon_checkin_pairing(text) TO odeon_app;

-- ---------------------------------------------------------------------------
-- Deleting an organization
-- ---------------------------------------------------------------------------

-- The `organizations.delete` job removes a deleted organization's tenant rows in
-- batches, as the server's role, through this function: the role may not remove audit entries
-- or site and app versions itself (they are append-only for it), and only an organization being
-- deleted (deleting_at set) can be purged this way. It runs as the owner, with `odeon.org_id` set
-- to the organization, so row-level security still confines it to that organization's rows on a
-- managed Postgres whose owner does not bypass it. `p_table` must be a tenant table (an `org_id`
-- column). `p_null` names columns of a foreign key from the table to itself, which are cleared
-- first so a batch never removes a row another row still points at. `p_first` names those a check
-- keeps from being cleared (a booking's `booked_with`): the rows that hold one are removed before
-- the rows they point at. Returns the rows removed.
CREATE FUNCTION odeon_purge_org_rows(p_org text, p_table text, p_limit integer,
  p_null text[] DEFAULT '{}', p_first text[] DEFAULT '{}') RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  rel regclass;
  n integer;
  first_order text := '';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.organizations WHERE id = p_org AND deleting_at IS NOT NULL) THEN
    RAISE EXCEPTION 'organization is not being deleted' USING ERRCODE = 'P0001';
  END IF;
  SELECT c.oid INTO rel FROM pg_class c
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'org_id' AND NOT a.attisdropped
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relname = p_table;
  IF rel IS NULL THEN
    RAISE EXCEPTION 'not a tenant table: %', p_table USING ERRCODE = 'P0001';
  END IF;
  PERFORM set_config('odeon.org_id', p_org, true);
  IF EXISTS (SELECT 1 FROM unnest(p_null || p_first) x(col) WHERE NOT EXISTS (
      SELECT 1 FROM pg_attribute a WHERE a.attrelid = rel AND a.attname = x.col
        AND a.attnum > 0 AND NOT a.attisdropped)) THEN
    RAISE EXCEPTION 'no such column in %', p_table USING ERRCODE = 'P0001';
  END IF;
  IF cardinality(p_null) > 0 THEN
    EXECUTE format('UPDATE %s SET %s WHERE org_id = $1 AND (%s)', rel,
      (SELECT string_agg(format('%I = NULL', col), ', ') FROM unnest(p_null) x(col)),
      (SELECT string_agg(format('%I IS NOT NULL', col), ' OR ') FROM unnest(p_null) x(col)))
      USING p_org;
  END IF;
  IF cardinality(p_first) > 0 THEN
    first_order := ' ORDER BY (' ||
      (SELECT string_agg(format('%I IS NOT NULL', col), ' OR ') FROM unnest(p_first) x(col)) ||
      ') DESC';
  END IF;
  EXECUTE format('DELETE FROM %s WHERE ctid = ANY (ARRAY(SELECT ctid FROM %s WHERE org_id = $1%s LIMIT $2))',
    rel, rel, first_order) USING p_org, p_limit;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END
$$;

REVOKE EXECUTE ON FUNCTION odeon_purge_org_rows(text, text, integer, text[], text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION odeon_purge_org_rows(text, text, integer, text[], text[]) TO odeon_app;

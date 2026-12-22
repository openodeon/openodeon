-- A feed notification says whether the statement could change what the feed serves. One whose rows
-- the feed served neither before the statement nor after it carries `"quiet": true`: a draft that is
-- created, saved or deleted. The server drops the responses it keeps of the feed on every
-- notification (the row's position moved, and a read serves its tombstone there), and tells the
-- live channel's streams of the ones that are not quiet.
--
-- A row counts as served when it is not deleted, its status is `published` and its published_at is
-- null or has come. That is the condition every feed of a table with a status starts from
-- (`publicNow` in packages/core/src/resources/feeds.ts). Some feeds ask for more (a session names
-- something public, a map feature's map and target are public, a ticket type is not hidden): such a
-- row counts as served here, so its notification is not quiet. The time is read after the
-- statement wrote its rows, so a row whose published_at is still to come has an updated_at before
-- it: the scheduled-publication job touches it when its time comes, and that notification is not
-- quiet.
--
-- The tables with a status pass 'status' as the last argument and give an UPDATE's rows as they
-- were in `before`. An entry (lineup_entries, place_entries, ...) has the status of its item in the
-- edition, and is deleted with it. The other tables of the feeds (activity_types, categories,
-- seasons, tags, media, collections) have no status, and their notifications are never quiet.
-- `pages` is announced by odeon_notify_pages_live, which hears only what is live.
--
-- A write that touches other rows notifies for each table by its own rows: the name of a
-- participant with a draft entry is quiet for `participants`, and not for `sessions` when a
-- published session names them. A transaction with a quiet and another change of one feed sends
-- both notifications, since their payloads differ.
CREATE OR REPLACE FUNCTION odeon_notify_feed() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  r record;
  x text := pg_current_xact_id()::text;
  custom boolean := TG_ARGV[0] = 'collection_items';
  -- A custom item's scope is found through its collection.
  col text := CASE WHEN custom THEN 'collection_id' ELSE TG_ARGV[2] END;
  written text;
BEGIN
  IF TG_ARGV[3] IS DISTINCT FROM 'status' THEN
    written := format('SELECT DISTINCT %I AS id, true AS served FROM changed', col);
  ELSE
    written := format('SELECT %I AS id, deleted_at, status, published_at FROM changed', col);
    IF TG_OP = 'UPDATE' THEN
      written := written
        || format(' UNION ALL SELECT %I, deleted_at, status, published_at FROM before', col);
    END IF;
    written := format('SELECT id, bool_or(deleted_at IS NULL AND status = ''published''
        AND (published_at IS NULL OR published_at <= $1)) AS served
      FROM (%s) w GROUP BY id', written);
  END IF;
  IF custom THEN
    -- Custom items are served as `collection:<key>` of their event. The collection is in the
    -- same organization, so the writer's withOrg sees it.
    written := format('SELECT c.event_id::text AS id, ''collection:'' || c.key AS feed, w.served
      FROM (%s) w JOIN public.collections c ON c.id = w.id
      WHERE octet_length(c.key) <= 1000', written);
  ELSE
    written := format('SELECT w.id::text AS id, %L AS feed, w.served FROM (%s) w',
      TG_ARGV[0], written);
  END IF;
  FOR r IN EXECUTE written USING clock_timestamp() LOOP
    PERFORM pg_notify('odeon_feed', CASE WHEN r.served
      THEN json_build_object('scope', TG_ARGV[1], 'id', r.id, 'collection', r.feed, 'xid', x)
      ELSE json_build_object('scope', TG_ARGV[1], 'id', r.id, 'collection', r.feed, 'xid', x,
        'quiet', true)
      END::text);
  END LOOP;
  RETURN NULL;
END
$$;

-- Replacing a trigger takes a SHARE ROW EXCLUSIVE lock on its table, held until this migration
-- commits: the tables stay readable, and writes to them wait. The statements change no row, so the
-- locks last for milliseconds once they are granted. A transaction that writes several of these
-- tables while the locks are being taken can deadlock with this one, and Postgres ends one of the
-- two. The migration then changed nothing and can be run again.
DO $$
DECLARE
  f record;
BEGIN
  FOR f IN SELECT * FROM (VALUES
    ('lineup_entries', 'participants', 'edition', 'edition_id'),
    ('activity_entries', 'activities', 'edition', 'edition_id'),
    ('place_entries', 'places', 'edition', 'edition_id'),
    ('partner_entries', 'partners', 'edition', 'edition_id'),
    ('promo_entries', 'promos', 'edition', 'edition_id'),
    ('sessions', 'sessions', 'edition', 'edition_id'),
    ('faqs', 'faqs', 'event', 'event_id'),
    ('articles', 'articles', 'event', 'event_id'),
    ('collection_items', 'collection_items', 'event', 'event_id'),
    ('forms', 'forms', 'event', 'event_id'),
    ('maps', 'maps', 'edition', 'edition_id'),
    ('map_features', 'map-features', 'edition', 'edition_id'),
    ('ticket_types', 'ticket-types', 'edition', 'edition_id')
  ) AS v (tbl, feed, scope, col)
  LOOP
    EXECUTE format(
      'CREATE OR REPLACE TRIGGER %I AFTER INSERT ON public.%I REFERENCING NEW TABLE AS changed '
      'FOR EACH STATEMENT EXECUTE FUNCTION odeon_notify_feed(%L, %L, %L, ''status'')',
      f.tbl || '_notify_insert', f.tbl, f.feed, f.scope, f.col);
    EXECUTE format(
      'CREATE OR REPLACE TRIGGER %I AFTER UPDATE ON public.%I '
      'REFERENCING OLD TABLE AS before NEW TABLE AS changed '
      'FOR EACH STATEMENT EXECUTE FUNCTION odeon_notify_feed(%L, %L, %L, ''status'')',
      f.tbl || '_notify_update', f.tbl, f.feed, f.scope, f.col);
    EXECUTE format(
      'CREATE OR REPLACE TRIGGER %I AFTER DELETE ON public.%I REFERENCING OLD TABLE AS changed '
      'FOR EACH STATEMENT EXECUTE FUNCTION odeon_notify_feed(%L, %L, %L, ''status'')',
      f.tbl || '_notify_delete', f.tbl, f.feed, f.scope, f.col);
  END LOOP;
END
$$;

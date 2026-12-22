-- The buyer's address as orders are compared by it: orders.email in lowercase, computed by
-- Postgres on every write, null when the address is null (an anonymized order). A column and not
-- an index on lower(email): the server reads under row-level security, where Postgres searches an
-- index only through leakproof functions, and lower() is not one. An organization's export leaves
-- the column out and the import computes it again.
-- Adding it rewrites the table, and the index is built in the same transaction: orders can be
-- neither read nor written until the migration commits, for a time that grows with its rows.
ALTER TABLE orders ADD COLUMN email_key text GENERATED ALWAYS AS (lower(email)) STORED;
CREATE INDEX orders_event_email_key_idx ON orders (event_id, email_key) WHERE email_key IS NOT NULL;

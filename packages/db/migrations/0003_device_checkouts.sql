-- The claim codes of the checkouts app installs opened, each as its SHA-256 with the install that
-- opened it. An app tells the server its code when it opens the checkout
-- (POST /v1/devices/{id}/claims); the order the checkout then holds with that code is tied to the
-- install at once (orders.claimed_by_device, device_orders), so its tickets are the install's as
-- soon as it is paid, whatever becomes of the browser or the app. A code is one install's: the
-- first to name it keeps it. A row goes with its install, and after seven days
-- (the job tickets.cleanup_email_codes).
CREATE TABLE device_checkouts (
  org_id text NOT NULL,
  device_id uuid NOT NULL,
  claim_hash text NOT NULL CHECK (claim_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, claim_hash),
  FOREIGN KEY (org_id, device_id) REFERENCES devices (org_id, id) ON DELETE CASCADE
);
CREATE INDEX device_checkouts_device_idx ON device_checkouts (device_id);

ALTER TABLE device_checkouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE device_checkouts FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON device_checkouts
  USING (org_id = current_setting('odeon.org_id', true))
  WITH CHECK (org_id = current_setting('odeon.org_id', true));

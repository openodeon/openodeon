-- A promotion: a build that compiles nothing and sends for store review a build the store already
-- has. `promotes` names that build, of the same organization, whose version and build number the
-- promotion carries; null on a build that compiles. Builds that exist compile, and keep it null.
ALTER TABLE builds
  ADD COLUMN promotes uuid,
  ADD CONSTRAINT builds_promotes_fkey FOREIGN KEY (org_id, promotes) REFERENCES builds (org_id, id);
CREATE INDEX builds_promotes_idx ON builds (promotes) WHERE promotes IS NOT NULL;

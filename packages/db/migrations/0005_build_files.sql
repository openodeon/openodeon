-- A third target of a build, `file`: signed and uploaded nowhere. The server keeps its store file
-- (the .aab or the .ipa) for a person to download, which is how the first upload of a new Play
-- app is made. Builds that exist keep their target. A rollout still builds for a store only.
ALTER TABLE builds
  DROP CONSTRAINT builds_target_check,
  ADD CONSTRAINT builds_target_check CHECK (target IN ('internal', 'store', 'file'));

-- Where the file driver keeps an artifact's file, for the one the server keeps; null for every
-- other, whose file stays on the build machine or in the store.
ALTER TABLE build_artifacts ADD COLUMN storage_key text;

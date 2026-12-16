-- A fourth kind of store credential: the Apple distribution certificate an event's iOS builds
-- are signed with, and its private key. The build agent makes one on the first real build and
-- stores it, so the builds that follow sign with the same one on a machine that keeps no
-- keychain; a person may store their own instead. Rows that exist keep their kind.
ALTER TABLE app_store_credentials
  DROP CONSTRAINT app_store_credentials_kind_check,
  ADD CONSTRAINT app_store_credentials_kind_check
    CHECK (kind IN ('asc_api_key', 'android_upload_key', 'play_service_account', 'apple_dist_cert'));

-- The builds that wait for a machine and seem to have none coming, as their platforms, one row
-- per build, the one that waited longest first: requested between p_min_seconds and p_max_seconds ago, or held by an agent whose
-- lease ran out less than p_max_seconds ago. What the job builds.wake starts a machine for,
-- across organizations, as odeon_build_queue reads the queue. Past the upper bound nothing asks
-- any more: machines that keep failing before they claim are not started for ever.
CREATE FUNCTION odeon_builds_waiting(p_min_seconds integer, p_max_seconds integer)
RETURNS TABLE (platform text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM set_config('odeon.build_lookup', 'on', true);
  RETURN QUERY SELECT b.platform FROM public.builds b
    JOIN public.organizations o ON o.id = b.org_id AND o.suspended_at IS NULL
    LEFT JOIN public.build_rollouts r ON r.id = b.rollout_id
    WHERE r.stopped_at IS NULL
      AND ((b.state = 'requested'
          AND b.requested_at BETWEEN now() - make_interval(secs => p_max_seconds)
                                 AND now() - make_interval(secs => p_min_seconds))
        OR (b.state IN ('claimed', 'building')
          AND b.lease_until BETWEEN now() - make_interval(secs => p_max_seconds) AND now()))
    ORDER BY CASE WHEN b.state = 'requested' THEN b.requested_at ELSE b.lease_until END, b.id;
  PERFORM set_config('odeon.build_lookup', '', true);
END
$$;
REVOKE EXECUTE ON FUNCTION odeon_builds_waiting(integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION odeon_builds_waiting(integer, integer) TO odeon_app;

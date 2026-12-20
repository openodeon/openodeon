-- The apps of the install with their rollout ring, for the operator's rollouts page: every event
-- that has an app identity, of every organization, with the names to show it by. Read by an
-- instance admin only (`GET /v1/instance/apps`).
CREATE FUNCTION odeon_instance_apps() RETURNS TABLE (
  org_id text, org_name text, event_id uuid, event_name jsonb, default_locale text, ring text,
  ios_bundle_id text, android_application_id text
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM set_config('odeon.build_lookup', 'on', true);
  PERFORM set_config('odeon.public_lookup', 'on', true);
  RETURN QUERY SELECT a.org_id, o.name, a.event_id, e.name, e.default_locale, a.ring,
      a.ios_bundle_id, a.android_application_id
    FROM public.app_identities a
    JOIN public.events e ON e.org_id = a.org_id AND e.id = a.event_id AND e.deleted_at IS NULL
    JOIN public.organizations o ON o.id = a.org_id
    ORDER BY o.name, a.org_id, a.event_id;
  PERFORM set_config('odeon.build_lookup', '', true);
  PERFORM set_config('odeon.public_lookup', '', true);
END
$$;
REVOKE EXECUTE ON FUNCTION odeon_instance_apps() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION odeon_instance_apps() TO odeon_app;

/**
 * Whether the signed-in person is an instance admin (`instance_admins`), as `GET /v1/me`
 * says. The routes of `/v1/instance` answer 403 to anyone else, so the admin asks them only for an
 * instance admin.
 */
import { useOrg } from "./session.tsx";

export function useInstanceAdmin(): boolean {
  return useOrg().me.instanceAdmin;
}

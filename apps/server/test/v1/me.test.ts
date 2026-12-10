/**
 * `GET /v1/me`: the caller's user, active organization, role and permissions, and the
 * admin language a user keeps on their account (Better Auth's update-user).
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { sourceOffer } from "../../src/source.ts";
import { json, sliceServer, type SliceServer } from "./helpers.ts";

let s: SliceServer;
beforeAll(async () => {
  s = await sliceServer("me-org");
});
afterAll(() => s?.close());

interface Me {
  user: { id: string; email: string; adminLocale: string | null };
  organization: { id: string; slug: string };
  role: string;
  scopes: string[] | null;
  permissions: string[];
  roles: { role: string; permissions: string[] }[];
  instance: { mapTiles: boolean; mail: boolean; source: { release: string; url: string } };
  instanceAdmin: boolean;
}

it("names the user, the organization, the role and its permissions", async () => {
  const me = await json<Me>(await s.request("/v1/me", { cookie: s.cookie }));
  expect(me.user.email).toBe("me-org@example.test");
  expect(me.user.adminLocale).toBeNull();
  expect(me.organization).toMatchObject({ id: s.orgId, slug: "me-org" });
  expect(me.role).toBe("owner");
  expect(me.scopes).toBeNull();
  expect(me.permissions).toContain("audit:read");
  // No tile source here: maps have no streets. No contact address for products either, and no
  // PostHog project to record sessions in.
  expect(me.instance).toEqual({
    mapTiles: false,
    mail: false,
    products: { contactUrl: null },
    replay: null,
    source: sourceOffer(),
  });
  expect(me.roles.find((r) => r.role === "translator")?.permissions).toEqual([
    "content:read",
    "translations:write",
  ]);

  const cookie = await s.memberWithRole("translator@me.test", s.orgId, "translator");
  const t = await json<Me>(await s.request("/v1/me", { cookie }));
  expect(t.role).toBe("translator");
  expect(t.permissions).toEqual(["content:read", "translations:write"]);
  // The organization's owner runs the install here; a member they added does not.
  expect(me.instanceAdmin).toBe(true);
  expect(t.instanceAdmin).toBe(false);
  expect((await s.request("/v1/me")).status).toBe(401);
});

it("keeps the admin language on the user", async () => {
  const set = await s.request("/api/auth/update-user", {
    method: "POST",
    cookie: s.cookie,
    json: { adminLocale: "fr" },
  });
  expect(set.status, await set.clone().text()).toBe(200);
  const me = await json<Me>(await s.request("/v1/me", { cookie: s.cookie }));
  expect(me.user.adminLocale).toBe("fr");
  const session = await json<{ user: { adminLocale?: string } }>(
    await s.request("/api/auth/get-session", { cookie: s.cookie }),
  );
  expect(session.user.adminLocale).toBe("fr");
  const bad = await s.request("/api/auth/update-user", {
    method: "POST",
    cookie: s.cookie,
    json: { adminLocale: "not a tag!" },
  });
  expect(bad.status).toBe(400);
});

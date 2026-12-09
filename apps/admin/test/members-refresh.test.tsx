/**
 * A member change on the members screen reaches every screen that names members: they read the
 * one full-organization query, which the change makes stale.
 */
import { useQuery } from "@tanstack/react-query";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { fullOrganizationQuery } from "../src/auth/queries.ts";
import { useOrg } from "../src/auth/session.tsx";
import { MembersPage } from "../src/routes/members.tsx";
import { org, renderInApp } from "./render.tsx";

const member = (id: string, email: string, role: string) => ({
  id,
  organizationId: org.id,
  userId: `u-${id}`,
  role,
  createdAt: "2027-01-01T00:00:00Z",
  user: { id: `u-${id}`, email, name: email },
});

/** What the audit log and the versions' lists do: the members only, kept fresh for a minute. */
function MemberRoles() {
  const { org: active } = useOrg();
  const q = useQuery({
    ...fullOrganizationQuery(active.id),
    staleTime: 60_000,
    select: (o) => o.members,
  });
  return (
    <ul data-testid="member-roles">
      {(q.data ?? []).map((m) => (
        <li key={m.id}>{`${m.user.email} is ${m.role}`}</li>
      ))}
    </ul>
  );
}

describe("a member change", () => {
  it("refreshes the full organization that other screens read", async () => {
    let role = "editor";
    let reads = 0;
    globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      let body: unknown = {};
      if (path.endsWith("/organization/get-full-organization")) {
        reads++;
        body = {
          ...org,
          members: [member("m1", "a@b.test", "owner"), member("m2", "c@d.test", role)],
          invitations: [],
        };
      } else if (path.endsWith("/organization/update-member-role")) {
        role = (JSON.parse(String(init?.body)) as { role: string }).role;
      }
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    renderInApp(
      <>
        <MembersPage />
        <MemberRoles />
      </>,
    );
    expect(await screen.findByText("c@d.test is editor")).toBeTruthy();
    // The screen and the list share one query: one read serves both.
    expect(reads).toBe(1);
    await userEvent.selectOptions(screen.getByLabelText("Role of c@d.test"), "admin");
    expect(await screen.findByText("c@d.test is admin")).toBeTruthy();
    expect(reads).toBe(2);
  });
});

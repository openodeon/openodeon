/**
 * The members screen with support access: a membership the operator gave its staff shows
 * as support access with its end, no role to change, and a way for an owner to end it.
 */
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MembersPage } from "../src/routes/members.tsx";
import { mockFetch, org, renderInApp } from "./render.tsx";

const member = (id: string, email: string, role: string, extra: object = {}) => ({
  id,
  organizationId: org.id,
  userId: `u-${id}`,
  role,
  createdAt: "2027-01-01T00:00:00Z",
  user: { id: `u-${id}`, email, name: email },
  ...extra,
});

describe("MembersPage", () => {
  it("shows support access with its end, and lets an owner end it", async () => {
    mockFetch({
      "/api/auth/organization/get-full-organization": {
        ...org,
        members: [
          member("m1", "a@b.test", "owner"),
          member("m2", "staff@provider.test", "support", {
            supportExpiresAt: "2027-01-01T12:00:00Z",
          }),
        ],
        invitations: [],
      },
    });
    renderInApp(<MembersPage />);
    const row = (await screen.findByText("staff@provider.test")).closest("tr")!;
    expect(row.textContent).toContain("Support access");
    expect(row.textContent).toContain("Support access until");
    // No role to pick for it, and the button ends the access.
    expect(row.querySelector("select")).toBeNull();
    expect(row.textContent).toContain("End access");
  });
});

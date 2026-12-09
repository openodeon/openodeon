/**
 * The organization's mail identity and the agents page per organization: owners
 * and admins set the name and reply address of mail sent on the organization's behalf; others read
 * them. The agents page says when the install has MCP on but this organization does not.
 */
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MailPage } from "../src/routes/mail.tsx";
import { McpPage } from "../src/routes/mcp.tsx";
import { mockFetch, renderInApp } from "./render.tsx";

describe("MailPage", () => {
  it("lets an owner set the sender name and reply address", async () => {
    const calls = mockFetch({ "/v1/mail-identity": { fromName: null, replyTo: null } });
    renderInApp(<MailPage />);
    const name = await screen.findByLabelText("Sender name");
    fireEvent.change(name, { target: { value: " Acme Festival " } });
    fireEvent.change(screen.getByLabelText("Reply address"), {
      target: { value: "hello@acme.example" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.some((c) => c.init?.method === "PUT")).toBe(true));
    const put = calls.find((c) => c.init?.method === "PUT")!;
    expect(JSON.parse(String(put.init!.body))).toEqual({
      fromName: "Acme Festival",
      replyTo: "hello@acme.example",
    });
  });

  it("shows it read-only to an editor", async () => {
    mockFetch({ "/v1/mail-identity": { fromName: "Acme", replyTo: null } });
    renderInApp(<MailPage />, { role: "editor" });
    const name = (await screen.findByLabelText("Sender name")) as HTMLInputElement;
    expect(name.value).toBe("Acme");
    expect(name.disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.getByText("Only owners and admins change these.")).toBeTruthy();
  });
});

describe("McpPage per organization", () => {
  it("says the organization is off while the install is on", async () => {
    mockFetch({
      "/v1/instance/mcp": {
        enabled: true,
        scopes: null,
        scopesSupported: ["content:read"],
        version: "0.0.0",
        organization: { enabled: false, scopes: null },
      },
    });
    renderInApp(<McpPage />);
    expect((await screen.findByTestId("mcp-state")).textContent).toBe("Not enabled");
    expect(screen.getByText(/not for your organization/)).toBeTruthy();
    expect(screen.queryByText(/odeon mcp enable/)).toBeNull();
  });
});

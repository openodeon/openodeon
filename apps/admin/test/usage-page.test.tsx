/**
 * The organization's usage and limits: each limit with what counts against it, read-only,
 * and the contact message near and at a limit. Without limits it only shows usage.
 */
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { limitState, UsagePage } from "../src/routes/usage.tsx";
import { mockFetch, renderInApp } from "./render.tsx";

const usage = (limits: Record<string, number | null>, used: Record<string, number>) => ({
  limits: {
    custom_domains: null,
    storage_bytes: null,
    events: null,
    members: null,
    live_streams: null,
    ...limits,
  },
  usage: {
    custom_domains: 0,
    storage_bytes: 0,
    events: 0,
    members: 0,
    live_streams: 0,
    ...used,
  },
  nextEditions: [],
});

describe("UsagePage", () => {
  it("shows each limit with its usage, and says whom to contact at a limit", async () => {
    mockFetch({
      "/v1/usage": usage(
        { events: 3, members: 10, storage_bytes: 1024 * 1024 * 1024 },
        { events: 3, members: 8, storage_bytes: 100 * 1024 * 1024, custom_domains: 1 },
      ),
    });
    renderInApp(<UsagePage />);
    const events = await screen.findByTestId("usage-events");
    expect(events.dataset.state).toBe("reached");
    expect(events.textContent).toContain("3 of 3");
    expect(events.textContent).toContain("Limit reached");
    expect(screen.getByTestId("usage-members").dataset.state).toBe("near");
    expect(screen.getByTestId("usage-members").textContent).toContain("Close to the limit");
    const storage = screen.getByTestId("usage-storage_bytes");
    expect(storage.dataset.state).toBe("ok");
    expect(storage.textContent).toContain("100 MB of 1 GB");
    expect(screen.getByTestId("usage-custom_domains").textContent).toContain("1 · no limit");
    // A bar only for a limit that is set.
    expect(screen.getAllByRole("progressbar")).toHaveLength(3);
    expect(screen.getByRole("status").textContent).toContain("Contact us to raise the limit.");
    // Nothing to change here.
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("links to the install's contact address at a limit, when it names one", async () => {
    mockFetch({ "/v1/usage": usage({ events: 3 }, { events: 3 }) });
    renderInApp(<UsagePage />, { contactUrl: "https://example.test/plans?ref=admin" });
    const link = (await screen.findByTestId("usage-contact")) as HTMLAnchorElement;
    expect(link.textContent).toBe("Ask for a higher limit");
    expect(link.href).toBe("https://example.test/plans?ref=admin&org=test");
  });

  it("names no link when the install has no contact address", async () => {
    mockFetch({ "/v1/usage": usage({ events: 3 }, { events: 3 }) });
    renderInApp(<UsagePage />);
    await screen.findByTestId("usage-events");
    expect(screen.queryByTestId("usage-contact")).toBeNull();
  });

  it("shows only usage, with no message, when the organization has no limit", async () => {
    mockFetch({ "/v1/usage": usage({}, { events: 12, members: 40 }) });
    renderInApp(<UsagePage />);
    expect((await screen.findByTestId("usage-events")).textContent).toContain("12 · no limit");
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.queryByText(/Contact us/)).toBeNull();
  });

  it("is reached at the limit, near from four fifths", () => {
    expect(limitState(5, null)).toBe("none");
    expect(limitState(7, 10)).toBe("ok");
    expect(limitState(8, 10)).toBe("near");
    expect(limitState(10, 10)).toBe("reached");
    expect(limitState(0, 0)).toBe("reached");
  });
});

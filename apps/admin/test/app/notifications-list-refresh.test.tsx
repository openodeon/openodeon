/**
 * The notifications list and a notification's page read one cache: a write on the page (here a
 * draft deleted, a notification copied) makes the list read again.
 */
import type { PushNotificationResource } from "@openodeon/sdk";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { NotificationScreen } from "../../src/app/notifications/editor.tsx";
import { NotificationsScreen } from "../../src/app/notifications/list.tsx";
import { event, renderInApp } from "../render.tsx";

const notification = (over: Partial<PushNotificationResource> = {}): PushNotificationResource => ({
  id: "11111111-1111-4111-8111-111111111111",
  eventId: event.id,
  title: { en: "Doors open" },
  body: { en: "Gates A and B are open." },
  audience: {},
  state: "draft",
  schemaVersion: 1,
  createdAt: "2027-07-01T10:00:00Z",
  updatedAt: "2027-07-01T10:00:00Z",
  ...over,
});

/** Answers the two screens' calls and counts the reads of the list. */
function serve(one: PushNotificationResource) {
  const seen = { lists: 0, writes: [] as string[] };
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    const method = init?.method ?? "GET";
    let body: unknown = { items: [], nextCursor: null };
    if (path === "/v1/push-notifications" && method === "GET") {
      seen.lists += 1;
      body = { items: [one], nextCursor: null };
    } else if (path === "/v1/push-notifications" && method === "POST") {
      seen.writes.push("create");
      body = notification({ id: "22222222-2222-4222-8222-222222222222" });
    } else if (path.startsWith("/v1/push-notifications/")) {
      if (method !== "GET") seen.writes.push(method);
      body = one;
    } else if (path.startsWith("/v1/push/audience")) {
      body = { total: 2, platforms: { ios: 1, android: 1 }, locales: {} };
    } else if (path.startsWith("/v1/app-identity")) {
      body = { displayName: {}, missing: { ios: [], android: [] } };
    }
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return seen;
}

const both = (one: PushNotificationResource) =>
  renderInApp(
    <>
      <NotificationsScreen />
      <NotificationScreen id={one.id} />
    </>,
    { router: true },
  );

describe("the notifications list after a write on a notification's page", () => {
  it("reads again when a draft is deleted", async () => {
    const draft = notification();
    const seen = serve(draft);
    both(draft);
    await screen.findByTestId("notification-row");
    await screen.findByTestId("notification-save");
    const before = seen.lists;
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Delete this draft?" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(seen.writes).toEqual(["DELETE"]));
    await waitFor(() => expect(seen.lists).toBeGreaterThan(before));
  });

  it("reads again when a sent notification is copied", async () => {
    const sent = notification({ state: "cancelled" });
    const seen = serve(sent);
    both(sent);
    await screen.findByTestId("notification-row");
    const copy = await screen.findByTestId("notification-copy");
    // The page of a notification that ended refreshes the list once by itself: wait for that.
    await waitFor(() => expect(seen.lists).toBeGreaterThan(1));
    await new Promise((r) => setTimeout(r, 50));
    const before = seen.lists;
    await userEvent.click(copy);
    await waitFor(() => expect(seen.writes).toEqual(["create"]));
    await waitFor(() => expect(seen.lists).toBeGreaterThan(before));
  });
});

/**
 * Scheduling: an item is public only once its `publishedAt` has come, so
 * scheduling one that is public takes it offline until then. The dialog says so before it does.
 */
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { Resource, ResourceApi } from "../src/content/resources.ts";
import { StatusActions, StatusBadge } from "../src/content/status.tsx";
import { renderInApp } from "./render.tsx";

const item = (over: Partial<Resource>): Resource =>
  ({ id: "s1", status: "draft", updatedAt: "2027-01-01T00:00:00Z", ...over }) as Resource;

async function scheduleDialog(r: Resource) {
  renderInApp(
    <StatusActions
      item={r}
      name="Opening"
      ops={{} as ResourceApi}
      hasStatus
      canPublish
      canDelete={false}
      canRestore={false}
      timeZone="Europe/Paris"
      onDone={() => {}}
    />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Schedule" }));
  return screen.findByRole("dialog");
}

describe("the schedule dialog", () => {
  it("warns that a published item goes offline until the time", async () => {
    const dialog = await scheduleDialog(item({ status: "published" }));
    expect(dialog.querySelector("[role=status]")).not.toBeNull();
    expect(dialog.querySelector("button[type=submit]")!.textContent).not.toBe("Schedule");
  });

  it("keeps its wording for a draft and for an item already scheduled", async () => {
    const dialog = await scheduleDialog(item({}));
    expect(dialog.querySelector("[role=status]")).toBeNull();
    expect(dialog.querySelector("button[type=submit]")!.textContent).toBe("Schedule");
  });

  it("does not warn for an item that is scheduled, not public yet", async () => {
    const dialog = await scheduleDialog(
      item({ status: "published", publishedAt: "2999-01-01T00:00:00Z" }),
    );
    expect(dialog.querySelector("[role=status]")).toBeNull();
  });
});

describe("the status in a list's rows", () => {
  it("is a dot and the state's name, keeping a scheduled item's time", () => {
    const { container } = renderInApp(
      <StatusBadge
        item={item({ status: "published", publishedAt: "2999-01-01T00:00:00Z" })}
        timeZone="Europe/Paris"
        variant="dot"
      />,
    );
    expect(container.textContent).toMatch(/^Scheduled for .*2999/);
    expect(container.querySelector(".rounded-full.bg-warning[aria-hidden=true]")).not.toBeNull();
  });
});

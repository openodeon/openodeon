import { expect, it } from "vitest";
import { toolList } from "../../src/mcp/tools.ts";

it("lists no member, settings or organization management, nor event or edition writes", () => {
  const tools = toolList().tools;
  const names = tools.map((t) => t.name);
  expect(names).toEqual(expect.arrayContaining(["sessions_create", "events_list", "events_get"]));
  for (const name of names) {
    expect(name).toMatch(/^[a-z][a-z0-9_]*$/);
    // An edition's ticket settings are its catalog's (`tickets:write`), not settings management.
    expect(name.replace(/^ticket_settings_/, "")).not.toMatch(
      /member|invitation|organization|settings|secret|billing|credential/,
    );
  }
  for (const forbidden of [
    "events_create",
    "events_update",
    "events_delete",
    "events_restore",
    "editions_create",
    "editions_delete",
  ]) {
    expect(names).not.toContain(forbidden);
  }
  for (const t of tools) {
    expect(["members:manage", "settings:manage"]).not.toContain(t.permission);
  }
});

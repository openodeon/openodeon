/**
 * Where the audit log's entries lead: a page of the admin, or nowhere. A type without
 * a page is plain text, not a link to "This item has no page in the admin."
 */
import type { AuditLogEntry } from "@openodeon/sdk";
import { describe, expect, it } from "vitest";
import { auditLink } from "../src/audit/audit.tsx";

const entry = (type: string, id: string | null, summary: Record<string, unknown> = {}) =>
  ({ entity: { type, id, label: "x", exists: true, deleted: false }, summary }) as AuditLogEntry;

describe("an audit log entry's link", () => {
  it("opens content through /go", () => {
    expect(auditLink("demo", entry("session", "s1"))).toBe("/o/demo/go/session/s1");
    expect(auditLink("demo", entry("map_feature", "f1"))).toBe("/o/demo/go/map_feature/f1");
    expect(auditLink("demo", entry("push_notification", "n1"))).toBe(
      "/o/demo/go/push_notification/n1",
    );
  });

  it("opens the members page for a member, an invitation or a user", () => {
    for (const type of ["member", "invitation", "user"]) {
      expect(auditLink("demo", entry(type, "m1"))).toBe("/o/demo/members");
    }
  });

  it("opens the app or the website of the event the entry names", () => {
    expect(auditLink("demo", entry("app", "a1", { eventId: "e1" }))).toBe("/o/demo/go/app/e1");
    expect(auditLink("demo", entry("site", "s1", { eventId: "e1" }))).toBe("/o/demo/go/site/e1");
    expect(auditLink("demo", entry("app", "a1"))).toBeNull();
  });

  it("is none for a type without a page, or an entry without an id", () => {
    expect(auditLink("demo", entry("file", "f1"))).toBeNull();
    expect(auditLink("demo", entry("organization", "o1"))).toBeNull();
    expect(auditLink("demo", entry("toString", "x"))).toBeNull();
    expect(auditLink("demo", entry("session", null))).toBeNull();
  });
});

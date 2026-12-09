import { schema } from "@openodeon/db";
import { fieldMeta, FormSubmission, Participant } from "@openodeon/schema";
import { getTableColumns } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import type { z } from "zod";
import {
  checkPrivacy,
  defineResource,
  IMPORT_TARGETS,
  isTokenScope,
  PERMISSIONS,
  privateTargets,
  readPermission,
  resourceDefs,
  resourceOperations,
  writePermission,
  type ResourceSpec,
} from "../src/index.ts";
import { markdownColumns, mediaColumns } from "../src/media/references.ts";
import { TRANSLATED } from "../src/translation/view.ts";

const privateDefs = resourceDefs.filter((d) => d.private);
const e = (x: unknown) => x as ResourceSpec["entity"];

/** The permissions that open each private resource. */
const OPENED_BY: Record<string, [read: string, write: string]> = {
  "form-settings": ["forms:read", "forms:write"],
  "form-submissions": ["forms:read", "forms:write"],
  codes: ["codes:write", "codes:write"],
  "checkin-lists": ["checkin:scan", "tickets:write"],
};

// The rules a private resource follows, checked on every definition, so a new private
// resource is covered without a change here.
describe("private resources", () => {
  it("are the private half of forms, ticketing's codes and check-in lists, and nothing else", () => {
    expect(privateDefs.map((d) => d.name)).toEqual(Object.keys(OPENED_BY));
    expect([...privateTargets(resourceDefs)]).toEqual([
      "form_settings",
      "form_submission",
      "code",
      "checkin_list",
    ]);
  });

  it("need their read permission to read and their write permission to write, on every operation", () => {
    for (const def of privateDefs) {
      const [read, write] = OPENED_BY[def.name]!;
      expect(readPermission(def), def.name).toBe(read);
      expect(writePermission(def), def.name).toBe(write);
      // Never a permission every role holds, or one that writes content.
      expect(read.startsWith("content:") || write.startsWith("content:"), def.name).toBe(false);
      const info = resourceOperations().find((r) => r.name === def.name)!;
      expect(info.private, def.name).toBe(true);
      for (const op of info.operations) {
        // Removing for good is started with `trash:purge`; the service then asks for the
        // resource's write permission as well.
        const expected =
          op.name === "list" || op.name === "get"
            ? read
            : op.name === "purge"
              ? "trash:purge"
              : write;
        expect(op.permission, `${def.name}.${op.name}`).toBe(expected);
        // No narrower way in: a translator has none.
        expect(op.alsoAllowed, `${def.name}.${op.name}`).toEqual([]);
      }
    }
    for (const def of resourceDefs.filter((d) => !d.private)) {
      expect(readPermission(def), def.name).toBe("content:read");
      expect(resourceOperations().find((r) => r.name === def.name)!.private).toBe(false);
    }
  });

  it("have no feed, no feed columns, no status and no translatable field", () => {
    for (const def of privateDefs) {
      const cols = Object.keys(getTableColumns(def.table));
      expect(def.feed, def.name).toBeUndefined();
      expect(def.feedTable, def.name).toBe(false);
      expect(cols, def.name).not.toContain("seq");
      expect(cols, def.name).not.toContain("xid");
      expect(def.hasStatus, def.name).toBe(false);
      expect(def.translatable, def.name).toEqual([]);
      expect(resourceOperations().find((r) => r.name === def.name)!.feed).toBeNull();
    }
    // The form itself is content, served in the forms feed.
    expect(resourceDefs.find((d) => d.name === "forms")).toMatchObject({
      feed: { name: "forms", scope: "event" },
      feedTable: true,
      hasStatus: true,
    });
  });

  it("stay out of everything that reads content across resources", () => {
    const names = new Set(privateDefs.map((d) => d.name));
    // Media usage, which every content reader sees.
    expect(mediaColumns().some((c) => names.has(c.resource))).toBe(false);
    expect(markdownColumns().some((c) => names.has(c.resource))).toBe(false);
    // The translation view.
    expect(TRANSLATED.some((d) => names.has(d.name))).toBe(false);
    // Imports: their files, previews and results are read with content permissions.
    expect(IMPORT_TARGETS.some((t) => names.has(t))).toBe(false);
  });

  it("are never referenced by a public entity", () => {
    const priv = privateTargets(resourceDefs);
    for (const def of resourceDefs.filter((d) => !d.private)) {
      expect(
        def.refs.filter((r) => priv.has(r.target)),
        def.name,
      ).toEqual([]);
      const shape = def.entity.schema.shape as unknown as Record<string, z.ZodType>;
      for (const [name, s] of Object.entries(shape)) {
        const ref = fieldMeta(s)?.ref;
        expect(ref && priv.has(ref), `${def.name}.${name}`).toBeFalsy();
      }
    }
    expect(() => checkPrivacy(resourceDefs)).not.toThrow();
  });

  // An API client may hold them; an MCP caller is refused whatever it holds.
  it("let a token hold the forms permissions", () => {
    const forms = PERMISSIONS.filter((p) => p.startsWith("forms:"));
    expect(forms).toEqual(["forms:read", "forms:write"]);
    for (const p of forms) expect(isTokenScope(p), p).toBe(true);
  });

  // A 100 % code is a free ticket: a person writes codes, never a token.
  it("never let a token hold the codes permission", () => {
    expect(isTokenScope("codes:write")).toBe(false);
  });
});

describe("defineResource refuses a private resource that could leak", () => {
  const submissions = {
    name: "submissions-x",
    entityType: "submission_x",
    entity: e(FormSubmission),
    table: schema.formSubmissions,
    scope: "event",
    parent: { kind: "event", field: "eventId", inDoc: false },
    private: true,
    read: "forms:read",
    write: "forms:write",
  } satisfies ResourceSpec;

  it("accepts the definition as it is", () => {
    const own = defineResource(submissions);
    expect(readPermission(own)).toBe("forms:read");
    expect(writePermission(own)).toBe("forms:write");
  });

  it("with a feed", () => {
    expect(() => defineResource({ ...submissions, feed: { name: "forms" } })).toThrow(
      /cannot have a feed/,
    );
  });

  it("with a content permission, which every role or every editor holds", () => {
    expect(() => defineResource({ ...submissions, write: "content:write" })).toThrow(
      /cannot be opened by content:write/,
    );
    expect(() => defineResource({ ...submissions, read: "content:read" })).toThrow(
      /cannot be opened by content:read/,
    );
  });

  it("without its own permissions: nothing opens a private resource by default", () => {
    const { read: _read, ...unread } = submissions;
    expect(() => defineResource(unread)).toThrow(/names its read and write permissions/);
    const { write: _write, ...unwritten } = submissions;
    expect(() => defineResource(unwritten)).toThrow(/names its read and write permissions/);
    // Only a private resource names how it is read: content is read with content:read.
    const { private: _private, ...open } = submissions;
    expect(() => defineResource(open)).toThrow(/only a private/);
  });

  it("on a table with feed columns, with translatable fields or with media", () => {
    const participant = {
      name: "participants-x",
      entityType: "participant_x",
      entity: e(Participant),
      table: schema.participants,
      scope: "event",
      parent: { kind: "event", field: "eventId", inDoc: false },
      private: true,
    } satisfies ResourceSpec;
    expect(() => defineResource(participant)).toThrow(/feed columns/);
  });

  it("when a public entity references it", () => {
    // Sessions name places: were places private, the definitions would not load.
    const sessions = resourceDefs.find((d) => d.name === "sessions")!;
    const places = resourceDefs.find((d) => d.name === "places")!;
    expect(() => checkPrivacy([sessions, { ...places, private: true }])).toThrow(
      /placeId references the private place/,
    );
  });
});

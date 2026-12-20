import { schema } from "@openodeon/db";
import { FormSubmission } from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import {
  defineResource,
  IMPORT_TARGETS,
  isTokenScope,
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

  it("with a feed", () => {
    expect(() => defineResource({ ...submissions, feed: { name: "forms" } })).toThrow(
      /cannot have a feed/,
    );
  });
});

/**
 * Compile-time checks: `pnpm typecheck` fails when a `@ts-expect-error` line compiles, so each one
 * proves that a mistake is caught. The calls never run.
 */
import { expect, expectTypeOf, it } from "vitest";
import {
  createClient,
  paginate,
  syncFeed,
  type SessionPage,
  type SessionResource,
} from "../src/index.ts";

const c = createClient({ baseUrl: "https://odeon.example.org" });

function compileOnly() {
  // A wrong field in a body.
  // @ts-expect-error `titel` is not a field of SessionCreate
  void c.sessions.create({ editionId: "e", label: { en: "x" }, titel: { en: "x" } });
  // A wrong enum value.
  // @ts-expect-error `gone` is not an availability
  void c.sessions.create({ editionId: "e", availability: "gone" });
  // A required field missing.
  // @ts-expect-error `editionId` is required
  void c.sessions.create({ label: { en: "x" } });
  // A wrong query parameter, and a wrong type for one.
  // @ts-expect-error `editon` is not a parameter of the list
  void c.sessions.list({ editon: "e" });
  // @ts-expect-error `limit` is a number
  void c.sessions.list({ limit: "10" });
  // A missing path parameter.
  // @ts-expect-error `get` takes the id
  void c.sessions.get();
  // If-Match only where the operation declares it.
  // @ts-expect-error `get` has no If-Match
  void c.sessions.get("id", { ifMatch: "x" });
  // A feed needs its edition.
  // @ts-expect-error `edition` is required
  void c.feeds.sessions({ locale: "fr" });
  // An operation that does not exist.
  // @ts-expect-error there is no `sessions.archive`
  void c.sessions.archive("id");
  // Pagination needs a list method.
  // @ts-expect-error `get` is not a list
  void paginate(c.sessions.get);
  // A feed sync gets the feed's parameters.
  // @ts-expect-error `edition` is required
  void syncFeed(c.feeds.sessions, { locale: "fr" });
}

it("infers results from the document", () => {
  expectTypeOf(c.sessions.get).returns.resolves.toEqualTypeOf<SessionResource>();
  expectTypeOf(c.sessions.list).returns.resolves.toEqualTypeOf<SessionPage>();
  expectTypeOf(c.sessions.delete).returns.resolves.toEqualTypeOf<void>();
  expectTypeOf(paginate(c.sessions.list)).toEqualTypeOf<
    AsyncGenerator<SessionResource, void, undefined>
  >();
  // A feed read may be answered with 304.
  expectTypeOf(c.feeds.sessions).returns.resolves.toExtend<undefined | { cursor: string }>();
  expect(typeof compileOnly).toBe("function");
});

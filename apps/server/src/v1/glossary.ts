/**
 * Glossary routes: the organization's terms to keep or translate a fixed way. They are the
 * `glossary` operations of @openodeon/core, registered by `operationRoutes`.
 *
 *   GET    /v1/glossary            list, by term (`cursor`, `limit`)
 *   POST   /v1/glossary            create
 *   GET    /v1/glossary/{id}       get
 *   PATCH  /v1/glossary/{id}       update
 *   DELETE /v1/glossary/{id}       delete
 *   POST   /v1/glossary/match      the terms found in a text, as rules for a locale
 */
import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Container } from "../container.ts";
import type { V1Env } from "./env.ts";
import { inOrder, limitBodies, operationRoutes } from "./operations.ts";
import { operationsOf } from "./translations.ts";

export function glossaryRoutes(app: OpenAPIHono<V1Env>, deps: Pick<Container, "translation">) {
  limitBodies(app, "/glossary");
  operationRoutes(
    app,
    // The routes without a path parameter first.
    inOrder(operationsOf("glossary"), [
      "glossary.list",
      "glossary.create",
      "glossary.match",
      "glossary.get",
      "glossary.update",
      "glossary.delete",
    ]),
    deps,
  );
}

/**
 * Interface string override routes: an event's own text for `site` and `app` messages,
 * per locale, checked against the catalogs of @openodeon/i18n. They are the `stringOverrides`
 * operations of @openodeon/core, registered by `operationRoutes`. The event is a query value, as
 * on every event-scoped route; the rest of an override's key is the path.
 *
 *   GET    /v1/string-overrides?event=                                 list (`catalog`, `locale`)
 *   GET    /v1/string-overrides/messages?catalog=                      the catalog's messages
 *   GET    /v1/string-overrides/{catalog}/{locale}/{messageId}?event=
 *   PUT    /v1/string-overrides/{catalog}/{locale}/{messageId}?event=  { value }
 *   DELETE /v1/string-overrides/{catalog}/{locale}/{messageId}?event=
 */
import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Container } from "../container.ts";
import type { V1Env } from "./env.ts";
import { limitBodies, operationRoutes } from "./operations.ts";
import { operationsOf } from "./translations.ts";

export function stringOverrideRoutes(
  app: OpenAPIHono<V1Env>,
  deps: Pick<Container, "translation">,
) {
  limitBodies(app, "/string-overrides");
  operationRoutes(app, operationsOf("stringOverrides"), deps);
}

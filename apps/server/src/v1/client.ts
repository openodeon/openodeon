import { CLIENT_HEADER, parseClientHeader, PROTOCOL } from "@openodeon/schema";
import { createMiddleware } from "hono/factory";
import type { V1Env } from "./env.ts";

export const PROTO_HEADER = "X-Odeon-Proto";

/**
 * Reads `X-Odeon-Client` (leniently: a missing or malformed header is a web client), records it in
 * the request context, and answers in the one protocol, echoed in `X-Odeon-Proto`.
 */
export function clientProtocol() {
  return createMiddleware<V1Env>(async (c, next) => {
    c.set("client", parseClientHeader(c.req.header(CLIENT_HEADER)));
    c.set("proto", PROTOCOL.current);
    c.header(PROTO_HEADER, String(PROTOCOL.current));
    await next();
  });
}

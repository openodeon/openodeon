/**
 * Push operations as the resource catalog lists them, beside the generic
 * operations of `push-notifications`: reading an audience's size and a notification's results per
 * install. MCP gets a tool for each. Sending, scheduling, cancelling, test sends and credentials
 * are not here on purpose: no tool may do them, so they are plain routes. The server writes the
 * routes of these two as well, among the other push routes.
 */
import { defineOperations, type Operation } from "../operation.ts";
import { audienceQuerySchema, audienceSizeSchema } from "./audience.ts";
import { deliveryPageSchema, deliveryQuerySchema, type PushService } from "./notifications.ts";

export type PushOperation = Operation<{ push: PushService }>;

let cached: PushOperation[] | null = null;

export function pushOperations(): PushOperation[] {
  cached ??= defineOperations("push", [
    {
      name: "push.getAudience",
      permission: "content:read",
      input: audienceQuerySchema,
      output: audienceSizeSchema,
      http: { method: "post", path: "/push/audience", status: 200, custom: true },
      run: ({ push }, ctx, a) => push.audience(ctx, a),
    },
    {
      name: "push.listDeliveries",
      permission: "content:read",
      input: deliveryQuerySchema,
      output: deliveryPageSchema,
      http: {
        method: "get",
        path: "/push-notifications/{id}/deliveries",
        status: 200,
        custom: true,
      },
      run: ({ push }, ctx, a) => push.deliveries(ctx, a),
    },
  ]);
  return cached;
}

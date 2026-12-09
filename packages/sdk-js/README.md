# @openodeon/sdk

TypeScript client for the openodeon `/v1` API. MIT licensed.

Every operation of the API's OpenAPI document (`apps/server/openapi/v1.json`) is a typed method, grouped by the first segment of its path. ESM, no dependencies, runs in Node 24 and browsers.

```ts
import { createClient, OdeonApiError, paginate, syncFeed } from "@openodeon/sdk";

const odeon = createClient({
  baseUrl: "https://odeon.example.org", // /v1 is appended
  headers: { cookie }, // Node: the session cookie; in a browser use credentials: "include"
});

const session = await odeon.sessions.create({ editionId, kind: "talk", title: { en: "Opening" } });
await odeon.sessions.update(session.id, { title: { fr: "Ouverture" } }, { ifMatch: session.updatedAt });
await odeon.sessions.publish(session.id);

for await (const s of paginate(odeon.sessions.list, { edition: editionId })) console.log(s.id);

try {
  await odeon.sessions.update(session.id, { kind: "slot" }, { ifMatch: session.updatedAt });
} catch (e) {
  if (e instanceof OdeonApiError && e.code === "version_mismatch") {
    // read again, then retry
  }
}

// Public feeds need no sign-in. Keep `state` between syncs; an unchanged feed is answered with 304.
const sync = syncFeed(odeon.feeds.sessions, { edition: editionId, locale: "fr" }, state);
for await (const page of sync) apply(page.upserts, page.tombstones);
state = sync.state;
```

## Calls

Arguments, in order: path parameters, the body when the operation has one, an object of query and declared header parameters (`ifMatch` is `If-Match`), then `RequestOptions` (`signal`, `headers`, `ifNoneMatch`, `onResponse`).

| Operation | Method |
|---|---|
| `GET /v1/sessions` | `sessions.list(params?)` |
| `POST /v1/sessions` | `sessions.create(body)` |
| `GET /v1/sessions/{id}` | `sessions.get(id)` |
| `PATCH /v1/sessions/{id}` | `sessions.update(id, patch, { ifMatch? })` |
| `DELETE /v1/sessions/{id}` | `sessions.delete(id, { ifMatch? })` |
| `POST /v1/sessions/{id}/publish` | `sessions.publish(id, { ifMatch? })` |
| `GET /v1/feeds/sessions` | `feeds.sessions({ edition, locale?, since?, limit?, ifNoneMatch? })` |
| `GET /v1/feeds/collections/{key}` | `feeds.collection(key, { edition, ... })` |

A failed request throws `OdeonApiError` with `status`, `code` (the body's `error.code`), `details` and `requestId`.

Every request sends `X-Odeon-Client: sdk-js/<version> (proto <n>)`, the sync protocol the generated types describe. `token` sends `Authorization: Bearer <token>`: an OAuth access token issued for `<base>/v1` (ask for `resource=<base>/v1`), accepted while the operator has enabled MCP and API clients. Without one, pass the session cookie.

## Development

The types and the operation table in `src/generated/` are generated from the committed OpenAPI document and committed:

```sh
pnpm openapi        # after changing the API
pnpm sdk:generate   # regenerate the SDK
pnpm sdk:check      # fails when src/generated is stale
```

`pnpm --filter @openodeon/sdk test` runs the runtime against a mock fetch, and the integration test against the server app in process (Postgres through testcontainers, so Docker).

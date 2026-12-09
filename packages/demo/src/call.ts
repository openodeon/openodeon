/* oxlint-disable no-console -- CLI output */
/**
 * Calls the management API of a running demo install, signed in as one of its people:
 *
 *   pnpm demo:api GET /v1/events
 *   pnpm demo:api PATCH '/v1/app-controls?event=<id>' '{"maintenance":true}'
 *   pnpm demo:api --port 51234 GET /v1/events     # the install on that port (a `--scratch` one)
 *   pnpm demo:api --as editor GET /v1/events      # as editor@demo.test (default: owner)
 *   pnpm demo:api go-link [<event id>]            # prints a link that opens the draft in openodeon Go
 *
 * The body is the JSON of the third argument, or of stdin with `-`. The answer's body goes to
 * stdout; a status of 400 or more also goes to stderr and the command exits 1.
 *
 * It signs in by itself (`session.ts`).
 */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { installOn, session, type Install } from "./session.ts";

/** chanclachella, which every demo install has unless `--festival` left it out. */
const DEFAULT_EVENT = "5adb5d25-9de6-45f9-992c-8ec6772c2dd5";

const { values, positionals } = parseArgs({
  options: {
    port: { type: "string", default: process.env.ODEON_DEMO_PORT || "3000" },
    as: { type: "string", default: "owner" },
  },
  allowPositionals: true,
});
const usage = (): never => {
  console.error(
    "usage: pnpm demo:api [--port <port>] [--as <role>] <METHOD> <path> [<json>|-]\n       pnpm demo:api [--port <port>] go-link [<event id>]",
  );
  process.exit(2);
};
if (positionals.length === 0) usage();

let install: Install;
try {
  install = installOn(values.port);
} catch (e) {
  console.error(`demo:api: ${(e as Error).message}`);
  process.exit(1);
}
const { api } = await session(install, values.as, "demo-api/1.0 (proto 1)");

let [method, path, body] = positionals as [string, string | undefined, string | undefined];
const goLink = method === "go-link";
if (goLink) {
  [method, path, body] = ["POST", `/v1/app/preview-links?event=${path ?? DEFAULT_EVENT}`, "{}"];
}
if (!path?.startsWith("/")) usage();
if (body === "-") body = readFileSync(0, "utf8");
const res = await api.request(
  method.toUpperCase(),
  path!,
  body === undefined ? {} : { json: JSON.parse(body) },
);
const text = await res.text();
// Of a preview link only its address, ready for `run.sh --go`.
console.log(goLink && res.ok ? (JSON.parse(text) as { url: string }).url : text);
if (!res.ok) {
  console.error(`demo:api: ${method.toUpperCase()} ${path} answered ${res.status}`);
  process.exit(1);
}

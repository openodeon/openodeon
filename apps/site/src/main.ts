import { serve } from "@hono/node-server";
import { createSite } from "./app.ts";
import { readConfig } from "./config.ts";

const log = (name: string, fields: Record<string, unknown> = {}) =>
  process.stdout.write(
    `${JSON.stringify({ time: new Date().toISOString(), event: name, ...fields })}\n`,
  );

const read = readConfig(process.env);
if ("invalid" in read) {
  log("site.config_invalid", { invalid: read.invalid });
  process.exit(2);
}
const { port, ...config } = read.config;

const site = createSite({ ...config, log });
const server = serve({ fetch: site.fetch, port }, (info) => {
  log("site.listening", { port: info.port, api: config.apiUrl, fallback: config.event ?? null });
  void site.warm();
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    log("site.stopping", { signal });
    site.close();
    server.close(() => process.exit(0));
    // Live streams of visitors' proxies may hold connections open.
    setTimeout(() => process.exit(0), 5_000).unref();
  });
}

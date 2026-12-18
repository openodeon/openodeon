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
/**
 * Seconds an idle connection stays open: longer than the two minutes the proxy in front (Caddy)
 * reuses its connections for, so no request arrives on a connection being closed. A response that
 * sends nothing for that long is cut too; the live streams carry the server's heartbeat every 25
 * seconds.
 */
const KEEP_ALIVE_S = 150;

const server = Bun.serve({
  port,
  idleTimeout: KEEP_ALIVE_S,
  // Errors are the app's to answer, in production and out of it.
  development: false,
  // The address of the connection (`client-address.ts`), read as the request arrives: the
  // listener forgets it once the client has gone.
  fetch: (req, server) => {
    const address = server.requestIP(req)?.address;
    return site.fetch(req, { address: () => address });
  },
});
log("site.listening", { port: server.port, api: config.apiUrl, fallback: config.event ?? null });
void site.warm();

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    log("site.stopping", { signal });
    site.close();
    // Idle connections close at once, the others once their request is answered.
    void server.stop().then(() => process.exit(0));
    // Live streams of visitors' proxies may hold connections open.
    setTimeout(() => process.exit(0), 5_000).unref();
  });
}

/**
 * `pnpm demo --scratch`: an install of its own beside the first, for trying a change the running
 * demo's database does not have (a schema change) without touching that demo. It has its own
 * directory (`.demo-scratch/<id>/`), container, volume and ports, and all of it is removed when the
 * command stops.
 */
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { join } from "node:path";

const repo = join(import.meta.dirname, "..", "..", "..");
/** The directories of the scratch installs, one each; `installs()` of `call.ts` looks here. */
export const SCRATCH_ROOT = join(repo, ".demo-scratch");

/** A port nothing listens on, as the system hands one out. */
const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const s = createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });

/** The environment `stack.ts` reads, naming an install nothing else uses. */
export async function scratchEnv(): Promise<Record<string, string>> {
  const id = randomBytes(3).toString("hex");
  return {
    ODEON_DEMO_DIR: join(SCRATCH_ROOT, id),
    ODEON_DEMO_CONTAINER: `openodeon-demo-pg-${id}`,
    ODEON_DEMO_VOLUME: `openodeon-demo-pgdata-${id}`,
    ODEON_DEMO_PG_PORT: String(await freePort()),
    ODEON_DEMO_PORT: String(await freePort()),
    // The websites take this port and the ones after it, one per event.
    ODEON_DEMO_SITE_PORT: String(await freePort()),
  };
}

// A PgBouncer in transaction mode in front of the run's Postgres, as a managed database's pooler
// is: the server's pools go through it in the tests of pools.ts.
import { GenericContainer, Wait, type StartedTestContainer } from "testcontainers";
import { useDockerContext } from "../../../packages/db/test/global-setup.ts";

// PgBouncer publishes no image: edoburu's build of 1.26.1.
export const PGBOUNCER_IMAGE =
  "edoburu/pgbouncer@sha256:8638aa563607256d3c7440437534195f1066a92b68015d89ae9d6b935b444a6d";

export interface PgBouncer {
  /** `url` (a direct address of the run's Postgres) through the pooler, as `user`. */
  url(url: string, user: string, password: string): string;
  stop(): Promise<void>;
}

export interface PgBouncerOptions {
  /** Any address of the Postgres to stand in front of. */
  postgresUrl: string;
  /** The roles that may connect through it, with their passwords. */
  users: { user: string; password: string }[];
  /** Postgres connections it holds at most for one role and database. */
  poolSize: number;
}

export async function startPgBouncer(o: PgBouncerOptions): Promise<PgBouncer> {
  useDockerContext();
  const pg = new URL(o.postgresUrl);
  // The run's Postgres is published on the host: reach it from the container through the host.
  const local = ["localhost", "127.0.0.1", "::1"].includes(pg.hostname);
  const host = local ? "host.docker.internal" : pg.hostname;
  const ini = `[databases]
* = host=${host} port=${pg.port || "5432"}

[pgbouncer]
listen_addr = 0.0.0.0
listen_port = 6432
unix_socket_dir =
auth_type = scram-sha-256
auth_file = /etc/pgbouncer/userlist.txt
pool_mode = transaction
default_pool_size = ${o.poolSize}
max_client_conn = 500
max_prepared_statements = 200
ignore_startup_parameters = extra_float_digits
`;
  const userlist = o.users.map((u) => `"${u.user}" "${u.password}"\n`).join("");
  const c: StartedTestContainer = await new GenericContainer(PGBOUNCER_IMAGE)
    .withCopyContentToContainer([
      { content: ini, target: "/etc/pgbouncer/pgbouncer.ini", mode: 0o644 },
      { content: userlist, target: "/etc/pgbouncer/userlist.txt", mode: 0o644 },
    ])
    .withExtraHosts([{ host: "host.docker.internal", ipAddress: "host-gateway" }])
    .withExposedPorts(6432)
    .withWaitStrategy(Wait.forLogMessage(/process up/))
    .start();
  return {
    url(url, user, password) {
      const u = new URL(url);
      u.hostname = c.getHost();
      u.port = String(c.getMappedPort(6432));
      u.username = user;
      u.password = password;
      return u.toString();
    },
    stop: async () => {
      await c.stop();
    },
  };
}

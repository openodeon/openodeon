// Starts one postgres:17 container for the run (needs Docker). Each test file creates its own
// database in it. Set ODEON_TEST_PG_URL to a superuser URL to use an existing server instead.
import { execFileSync } from "node:child_process";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    pgUrl: string;
  }
}

let container: StartedPostgreSqlContainer | undefined;

/** testcontainers does not read Docker contexts (OrbStack, Colima): point it at the active one. */
export function useDockerContext() {
  if (process.env.DOCKER_HOST) return;
  const host = execFileSync(
    "docker",
    ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"],
    {
      encoding: "utf8",
    },
  ).trim();
  if (host && host !== "unix:///var/run/docker.sock") {
    process.env.DOCKER_HOST = host;
    process.env.TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE ??= "/var/run/docker.sock";
  }
}

export async function setup(project: TestProject) {
  useDockerContext();
  let url = process.env.ODEON_TEST_PG_URL;
  if (!url) {
    // Every test file applies the baseline in one transaction, several at once: together they
    // take more locks than the default lock table holds ("out of shared memory").
    container = await new PostgreSqlContainer("postgres:17")
      .withCommand(["postgres", "-c", "fsync=off", "-c", "max_locks_per_transaction=1024"])
      .start();
    url = container.getConnectionUri();
  }
  project.provide("pgUrl", url);
}

export async function teardown() {
  await container?.stop();
}

// Starts postgres:17 and MinIO for the run (needs Docker). Each test file creates its own database.
// Set ODEON_TEST_PG_URL (a superuser URL) to use an existing Postgres instead of a container.
import { AwsClient } from "aws4fetch";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { GenericContainer, Wait, type StartedTestContainer } from "testcontainers";
import type { TestProject } from "vitest/node";
import { useDockerContext } from "../../../packages/db/test/global-setup.ts";

export interface S3TestConfig {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

declare module "vitest" {
  export interface ProvidedContext {
    pgUrl: string;
    s3: S3TestConfig;
  }
}

// MinIO publishes no image and its repository is archived: coollabs' build of its last release.
export const MINIO_IMAGE =
  "ghcr.io/coollabsio/minio@sha256:69b55a1c1c5dc285ce04db96689f5b2102317fc77a50680a1874ca6efd1c87f9";

const started: StartedTestContainer[] = [];

export async function setup(project: TestProject) {
  useDockerContext();
  const [pgUrl, s3] = await Promise.all([startPostgres(), startMinio()]);
  project.provide("pgUrl", pgUrl);
  project.provide("s3", s3);
}

async function startPostgres(): Promise<string> {
  if (process.env.ODEON_TEST_PG_URL) return process.env.ODEON_TEST_PG_URL;
  // Every test file applies the baseline in one transaction, several at once: together they
  // take more locks than the default lock table holds ("out of shared memory").
  const c = await new PostgreSqlContainer("postgres:17")
    .withCommand(["postgres", "-c", "fsync=off", "-c", "max_locks_per_transaction=1024"])
    .start();
  started.push(c);
  return c.getConnectionUri();
}

async function startMinio(): Promise<S3TestConfig> {
  const creds = { accessKeyId: "odeon-test", secretAccessKey: "odeon-test-secret" };
  const c = await new GenericContainer(MINIO_IMAGE)
    .withCommand(["server", "/tmp/data"])
    .withEnvironment({
      MINIO_ROOT_USER: creds.accessKeyId,
      MINIO_ROOT_PASSWORD: creds.secretAccessKey,
    })
    .withExposedPorts(9000)
    .withWaitStrategy(Wait.forHttp("/minio/health/ready", 9000))
    .start();
  started.push(c);
  const endpoint = `http://${c.getHost()}:${c.getMappedPort(9000)}`;
  const bucket = "odeon-test";
  const client = new AwsClient({ ...creds, region: "us-east-1", service: "s3" });
  const res = await client.fetch(`${endpoint}/${bucket}`, { method: "PUT" });
  if (!res.ok) throw new Error(`create bucket: ${res.status} ${await res.text()}`);
  return { endpoint, bucket, ...creds };
}

export async function teardown() {
  await Promise.all(started.map((c) => c.stop()));
}

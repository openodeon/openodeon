// A MinIO for the tests of the S3 storage driver (needs Docker), started by the file that uses it.
import { AwsClient } from "aws4fetch";
import { GenericContainer, Wait } from "testcontainers";
import { useDockerContext } from "../../../packages/db/test/global-setup.ts";
import type { Config } from "../src/config.ts";

// MinIO publishes no image and its repository is archived: coollabs' build of its last release.
const MINIO_IMAGE =
  "ghcr.io/coollabsio/minio@sha256:69b55a1c1c5dc285ce04db96689f5b2102317fc77a50680a1874ca6efd1c87f9";

export interface Minio {
  /** The files configuration of the S3 driver on this MinIO's bucket. */
  files(maxBytes?: number): Config["files"];
  stop(): Promise<void>;
}

export async function startMinio(): Promise<Minio> {
  useDockerContext();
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
  const endpoint = `http://${c.getHost()}:${c.getMappedPort(9000)}`;
  const bucket = "odeon-test";
  const client = new AwsClient({ ...creds, region: "us-east-1", service: "s3" });
  const res = await client.fetch(`${endpoint}/${bucket}`, { method: "PUT" });
  if (!res.ok) throw new Error(`create bucket: ${res.status} ${await res.text()}`);
  return {
    files: (maxBytes = 1024 * 1024) => ({
      driver: "s3",
      maxBytes,
      region: "us-east-1",
      forcePathStyle: true,
      endpoint,
      bucket,
      ...creds,
    }),
    stop: async () => {
      await c.stop();
    },
  };
}

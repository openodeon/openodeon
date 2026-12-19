/**
 * The server's build agent protocol (apps/server/src/v1/build-agent.ts). Every call carries
 * the agent token; calls about a job also carry the job token the claim answered.
 */
import { openAsBlob } from "node:fs";
import type { BuildPlatform } from "@openodeon/schema";

export interface Claim {
  buildId: string;
  platform: BuildPlatform;
  manifestSha256: string;
  manifest: unknown;
  jobToken: string;
  leaseSeconds: number;
  attempt: number;
  /** The `seq` this attempt's first log line takes. */
  logFrom?: number;
}

export interface Credential {
  kind: string;
  values: Record<string, string>;
}

export type FinalState = "built" | "uploaded" | "failed";

export interface Artifact {
  name: string;
  kind: "ipa" | "app" | "aab" | "apk" | "dsym" | "mapping";
  sha256: string;
  size: number;
}

/** The server answered with an error code; `code` is what the agent acts on. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string) {
    super(`server answered ${status} ${code}`);
    this.status = status;
    this.code = code;
  }
}

export interface AgentApi {
  claim(platforms: BuildPlatform[]): Promise<Claim | null>;
  file(job: Claim, sha256: string): Promise<Uint8Array>;
  credentials(job: Claim): Promise<Credential[]>;
  /** Stores the distribution certificate the build made, with its key, as the event's. */
  storeDistCert(job: Claim, cert: { privateKey: string; certificate: string }): Promise<void>;
  /** Stores the upload keystore the build made as the event's. */
  storeUploadKey(
    job: Claim,
    key: { keystore: string; storePassword: string; keyAlias: string; keyPassword: string },
  ): Promise<void>;
  logs(job: Claim, from: number, lines: string[]): Promise<void>;
  heartbeat(job: Claim): Promise<void>;
  status(job: Claim, state: "building" | FinalState, error?: string): Promise<void>;
  artifacts(job: Claim, artifacts: Artifact[]): Promise<void>;
  /** Sends the file at `path` as the reported artifact `name`'s, for the server to keep. */
  artifactFile(job: Claim, name: string, path: string): Promise<void>;
}

/** Plain HTTP is refused except to this machine, so tokens and credentials never cross a network in clear. */
export function checkServerUrl(url: string, insecure: boolean): URL {
  const u = new URL(url);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && (local || insecure))) {
    throw new Error(
      `refusing ${u.protocol}//${u.host}: use https, or --insecure on a trusted network`,
    );
  }
  return u;
}

export function httpApi(baseUrl: string, token: string, fetchFn: typeof fetch = fetch): AgentApi {
  const base = baseUrl.replace(/\/+$/, "");
  async function call(path: string, init: RequestInit & { job?: Claim; json?: unknown } = {}) {
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${token}`);
    headers.set("user-agent", "odeon-build-agent");
    if (init.job) headers.set("x-odeon-job-token", init.job.jobToken);
    let body = init.body;
    if (init.json !== undefined) {
      headers.set("content-type", "application/json");
      body = JSON.stringify(init.json);
    }
    const res = await fetchFn(`${base}/v1/build-agent${path}`, { ...init, headers, body });
    if (!res.ok) {
      let code = "http_error";
      try {
        code = ((await res.json()) as { error?: { code?: string } }).error?.code ?? code;
      } catch {
        // not JSON
      }
      throw new ApiError(res.status, code);
    }
    return res;
  }
  const job = (j: Claim, path: string) => `/jobs/${j.buildId}${path}`;
  return {
    async claim(platforms) {
      const res = await call("/claim", { method: "POST", json: { platforms } });
      return res.status === 204 ? null : ((await res.json()) as Claim);
    },
    async file(j, sha256) {
      const res = await call(job(j, `/files/${sha256}`), { job: j });
      return new Uint8Array(await res.arrayBuffer());
    },
    async credentials(j) {
      const res = await call(job(j, "/credentials"), { job: j });
      return ((await res.json()) as { credentials: Credential[] }).credentials;
    },
    async storeDistCert(j, cert) {
      await call(job(j, "/credentials/apple_dist_cert"), { method: "PUT", job: j, json: cert });
    },
    async storeUploadKey(j, key) {
      await call(job(j, "/credentials/android_upload_key"), { method: "PUT", job: j, json: key });
    },
    async logs(j, from, lines) {
      await call(job(j, "/logs"), { method: "POST", job: j, json: { from, lines } });
    },
    async heartbeat(j) {
      await call(job(j, "/heartbeat"), { method: "POST", job: j });
    },
    async status(j, state, error) {
      await call(job(j, "/status"), {
        method: "POST",
        job: j,
        json: error ? { state, error } : { state },
      });
    },
    async artifacts(j, artifacts) {
      await call(job(j, "/artifacts"), { method: "POST", job: j, json: { artifacts } });
    },
    async artifactFile(j, name, path) {
      await call(job(j, `/artifacts/${encodeURIComponent(name)}/file`), {
        method: "PUT",
        job: j,
        headers: { "content-type": "application/octet-stream" },
        // Read from the disk as it is sent, never held whole.
        body: await openAsBlob(path),
      });
    },
  };
}

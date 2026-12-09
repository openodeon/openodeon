// Small programs the CLI runs inside the install's own containers, piped in on stdin (`node -`),
// so they use the code and the Node of the image the install runs. They print one JSON line.
// Plain JavaScript: Node does not strip types from stdin input.

/**
 * Migration status as the image's code sees it. Runs in the `migrate` service (owner URL in
 * ODEON_MIGRATE_DATABASE_URL). Read-only.
 */
export const MIGRATION_STATUS_JS = `
const { status, readMigrations } = await import("/app/packages/db/src/runner.ts");
const files = readMigrations();
const s = await status(process.env.ODEON_MIGRATE_DATABASE_URL);
const id = (m) => m.version + "_" + m.name;
// graphile-worker's schema.
const w = await import("/app/packages/db/src/worker-schema.ts");
const workerSchema = await w.workerSchemaStatus(process.env.ODEON_MIGRATE_DATABASE_URL);
process.stdout.write(JSON.stringify({
  codeHead: Math.max(0, ...files.map((f) => f.version)),
  checksums: Object.fromEntries(files.map((f) => [String(f.version), f.sha256])),
  applied: s.applied.map((a) => ({ version: a.version, name: a.name, release: a.release })),
  pending: s.pending.map(id),
  changed: s.changed.map(id),
  unknown: s.unknown.map(id),
  upToDate: s.upToDate,
  workerSchema,
}) + "\\n");
`;

/**
 * The objects in the file store a restore must find again: key, size, sha256. Runs in the
 * \`server\` service, which has the files volume and the S3 settings. For S3 it lists the bucket
 * and reads every object to hash it. Left out: organization export archives (\`exports/\`), which
 * the server deletes a week after it made them, rendered media variants (\`media-variants/\`),
 * which the server renders again, and an object deleted between the listing and its
 * read (an organization that was deleted, a map tile file no map names any more).
 */
export const OBJECTS_JS = `
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, relative } from "node:path";
import { Readable } from "node:stream";

const hash = (stream) => new Promise((resolve, reject) => {
  const h = createHash("sha256");
  let size = 0;
  stream.on("data", (d) => { h.update(d); size += d.length; });
  stream.on("end", () => resolve({ size, sha256: h.digest("hex") }));
  stream.on("error", reject);
});
const driver = process.env.ODEON_FILES_DRIVER || "local";
const objects = [];
if (driver === "local") {
  const root = process.env.ODEON_FILES_DIR || "/data/files";
  for (const e of await readdir(root, { recursive: true, withFileTypes: true })) {
    // .tmp: the disk driver's in-progress writes, renamed into place when complete.
    if (!e.isFile() || e.name.endsWith(".tmp")) continue;
    const p = join(e.parentPath, e.name);
    const key = relative(root, p);
    if (key.startsWith("exports/") || key.startsWith("media-variants/")) continue;
    try {
      objects.push({ key, ...(await hash(createReadStream(p))) });
    } catch (err) {
      if (err.code !== "ENOENT") throw err;
    }
  }
} else {
  const require = createRequire("/app/apps/server/package.json");
  const { AwsClient } = require("aws4fetch");
  const env = process.env;
  const client = new AwsClient({
    accessKeyId: env.ODEON_S3_ACCESS_KEY_ID, secretAccessKey: env.ODEON_S3_SECRET_ACCESS_KEY,
    region: env.ODEON_S3_REGION || "us-east-1", service: "s3",
  });
  const pathStyle = (env.ODEON_S3_FORCE_PATH_STYLE || "true") === "true";
  const urlOf = (path) => {
    const u = new URL(pathStyle ? "/" + env.ODEON_S3_BUCKET + path : path, env.ODEON_S3_ENDPOINT);
    if (!pathStyle) u.hostname = env.ODEON_S3_BUCKET + "." + u.hostname;
    return u;
  };
  const unxml = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&amp;/g, "&");
  let token = null;
  do {
    const u = urlOf("/");
    u.searchParams.set("list-type", "2");
    if (token) u.searchParams.set("continuation-token", token);
    const res = await client.fetch(u);
    if (!res.ok) throw new Error("s3 list: " + res.status + " " + (await res.text()).slice(0, 200));
    const xml = await res.text();
    for (const c of xml.match(/<Contents>[\\s\\S]*?<\\/Contents>/g) ?? []) {
      const key = unxml(/<Key>([\\s\\S]*?)<\\/Key>/.exec(c)[1]);
      if (key.startsWith("exports/") || key.startsWith("media-variants/")) continue;
      const obj = await client.fetch(urlOf("/" + key.split("/").map(encodeURIComponent).join("/")));
      if (obj.status === 404) continue;
      if (!obj.ok || !obj.body) throw new Error("s3 get " + key + ": " + obj.status);
      objects.push({ key, ...(await hash(Readable.fromWeb(obj.body))) });
    }
    token = /<IsTruncated>true<\\/IsTruncated>/.test(xml)
      ? unxml(/<NextContinuationToken>([\\s\\S]*?)<\\/NextContinuationToken>/.exec(xml)[1])
      : null;
  } while (token);
}
objects.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
process.stdout.write(JSON.stringify({ objectsVersion: 1, driver, objects }) + "\\n");
`;

/** GET /readyz on the server, from inside its container. Prints the status and body. */
export const READYZ_JS = `
const port = process.env.ODEON_PORT || "3000";
try {
  const r = await fetch("http://127.0.0.1:" + port + "/readyz", { signal: AbortSignal.timeout(5000) });
  process.stdout.write(JSON.stringify({ status: r.status, body: await r.text() }) + "\\n");
} catch (err) {
  process.stdout.write(JSON.stringify({ status: 0, body: String(err) }) + "\\n");
}
`;

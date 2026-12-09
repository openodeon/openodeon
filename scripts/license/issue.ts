// Writes a commercial license token for an install (`ODEON_LICENSE`), signed with openodeon's
// license key. Only openodeon holds that key; the public half is in
// packages/core/src/license/token.ts (`LICENSE_KEYS`).
//
//   node scripts/license/issue.ts --key <private key .pem> --kid 2026 \
//     --licensee "Agency Example SARL" [--expires 2027-12-31] [--features white_label]
//
// Prints the token. `--expires` is the last day the license holds (it ends at the next midnight,
// UTC); without it the license has no end.
import { createPrivateKey, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import {
  checkLicense,
  LICENSE_FEATURES,
  LICENSE_KEYS,
  LICENSE_PREFIX,
  type LicenseFeature,
} from "../../packages/core/src/license/token.ts";

const { values } = parseArgs({
  options: {
    key: { type: "string" },
    kid: { type: "string" },
    licensee: { type: "string" },
    expires: { type: "string" },
    features: { type: "string", default: LICENSE_FEATURES.join(",") },
  },
});

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(2);
}

if (!values.key || !values.kid || !values.licensee) {
  fail("usage: issue.ts --key <pem> --kid <key name> --licensee <name> [--expires YYYY-MM-DD]");
}
if (!LICENSE_KEYS.some((k) => k.kid === values.kid)) {
  fail(`--kid ${values.kid} is not in LICENSE_KEYS: no server would accept the license`);
}
const features = values.features.split(",").map((s) => s.trim());
const unknown = features.filter((f) => !(LICENSE_FEATURES as readonly string[]).includes(f));
if (unknown.length) fail(`unknown feature ${unknown.join(", ")}`);

let expiresAt: string | null = null;
if (values.expires !== undefined) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(values.expires)) fail("--expires takes YYYY-MM-DD");
  const end = new Date(`${values.expires}T00:00:00Z`);
  if (Number.isNaN(end.getTime())) fail("--expires takes YYYY-MM-DD");
  end.setUTCDate(end.getUTCDate() + 1);
  expiresAt = end.toISOString();
}

const payload = Buffer.from(
  JSON.stringify({
    v: 1,
    kid: values.kid,
    licensee: values.licensee,
    features: features as LicenseFeature[],
    issuedAt: new Date().toISOString(),
    expiresAt,
  }),
  "utf8",
).toString("base64url");
const signature = sign(
  null,
  Buffer.from(payload, "utf8"),
  createPrivateKey(readFileSync(values.key)),
).toString("base64url");
const token = `${LICENSE_PREFIX}${payload}.${signature}`;

const check = checkLicense(token, new Date());
if (!check.ok)
  fail(`the token does not verify (${check.reason}): is --key the key named ${values.kid}?`);
process.stdout.write(`${token}\n`);

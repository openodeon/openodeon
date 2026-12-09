import { randomBytes } from "node:crypto";

/**
 * The install's `.env`, as Docker Compose reads it: `KEY=VALUE` lines, `#` comments. Values are
 * taken literally (our files never quote them). Kept as text so rewriting a value keeps comments.
 */
export function parseEnv(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of text.split("\n")) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2]!.trim();
    if (v.length >= 2 && (v[0] === '"' || v[0] === "'") && v.endsWith(v[0])) v = v.slice(1, -1);
    out.set(m[1]!, v);
  }
  return out;
}

/** Sets values in `.env` text: replaces `KEY=` lines (or a commented `# KEY=` line), else appends. */
export function setEnvValues(text: string, values: Record<string, string>): string {
  const lines = text.split("\n");
  for (const [key, value] of Object.entries(values)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) throw new Error(`bad variable name: ${key}`);
    if (/[\n\r]/.test(value)) throw new Error(`${key}: value must be one line`);
    const set = new RegExp(`^\\s*${key}\\s*=`);
    const commented = new RegExp(`^\\s*#\\s*${key}\\s*=`);
    let i = lines.findIndex((l) => set.test(l));
    if (i < 0) i = lines.findIndex((l) => commented.test(l));
    if (i >= 0) lines[i] = `${key}=${value}`;
    else {
      if (lines.at(-1) === "") lines.pop();
      lines.push(`${key}=${value}`, "");
    }
  }
  return lines.join("\n");
}

/** The secrets `.env.example` leaves empty. Hex, so they are safe inside connection URLs. */
export const SECRET_KEYS = [
  "ODEON_PG_OWNER_PASSWORD",
  "ODEON_APP_DB_PASSWORD",
  "ODEON_AUTH_SECRET",
  "ODEON_SECRETS_KEY",
] as const;

/**
 * A new `.env` from `.env.example`: each secret gets 32 random bytes as hex, then `overrides`
 * (from `odeon init --env KEY=VALUE`) are applied. An override may also set a secret.
 */
export function generateEnv(
  example: string,
  overrides: Record<string, string> = {},
  random: (bytes: number) => string = (n) => randomBytes(n).toString("hex"),
): string {
  const secrets = Object.fromEntries(SECRET_KEYS.map((k) => [k, random(32)]));
  const header =
    "# Written by `odeon init`. Holds secrets: keep it private and out of version control.\n";
  return header + setEnvValues(setEnvValues(example, secrets), overrides);
}

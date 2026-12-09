/**
 * Sync protocol version and the `X-Odeon-Client` header.
 *
 * The protocol version covers the layout snapshot and feed formats. There is one version, 1: the
 * server answers every client in it.
 *
 * Header: `X-Odeon-Client: ios/1.4.2 (build 57; proto 1; caps <capsHash>; shell 0.3.0)`. Parsing is
 * lenient: it never throws, unknown parts are ignored, and a malformed part leaves its field unset.
 */
export const PROTOCOL = { current: 1 } as const;

export type Proto = typeof PROTOCOL.current;

export const CLIENT_HEADER = "X-Odeon-Client";

export interface ClientInfo {
  /** `ios`, `android`, `web`, ... */
  platform?: string;
  appVersion?: string;
  build?: number;
  proto?: number;
  capsHash?: string;
  /**
   * The openodeon release the binary's shell was built from. An app's own version and build
   * number are its organization's; this one is the same across every app built from a release.
   */
  shellVersion?: string;
}

const TOKEN = /^[A-Za-z0-9._+-]+$/;
const HASH = /^[0-9a-f]{64}$/;

export function formatClientHeader(
  info: Required<Omit<ClientInfo, "shellVersion">> & Pick<ClientInfo, "shellVersion">,
): string {
  if (!TOKEN.test(info.platform) || !TOKEN.test(info.appVersion))
    throw new Error("invalid platform or version");
  if (!Number.isSafeInteger(info.build) || info.build < 0) throw new Error("invalid build");
  if (!Number.isSafeInteger(info.proto) || info.proto < 1) throw new Error("invalid proto");
  if (!HASH.test(info.capsHash)) throw new Error("invalid capsHash");
  if (info.shellVersion !== undefined && !TOKEN.test(info.shellVersion))
    throw new Error("invalid shellVersion");
  const shell = info.shellVersion === undefined ? "" : `; shell ${info.shellVersion}`;
  return `${info.platform}/${info.appVersion} (build ${info.build}; proto ${info.proto}; caps ${info.capsHash}${shell})`;
}

function nonNegativeInt(s: string): number | undefined {
  if (!/^[0-9]{1,15}$/.test(s)) return undefined;
  return Number(s);
}

export function parseClientHeader(value: unknown): ClientInfo {
  const out: ClientInfo = {};
  if (typeof value !== "string") return out;
  const m = /^\s*([^\s/()]+)\/([^\s()]+)\s*(?:\(([^)]*)\))?/.exec(value);
  if (!m) return out;
  if (TOKEN.test(m[1]!)) out.platform = m[1]!.toLowerCase();
  if (TOKEN.test(m[2]!)) out.appVersion = m[2]!;
  for (const part of (m[3] ?? "").split(";")) {
    const [key, val, ...extra] = part.trim().split(/\s+/);
    if (!key || val === undefined || extra.length) continue;
    switch (key) {
      case "build":
        out.build ??= nonNegativeInt(val);
        break;
      case "proto": {
        const p = nonNegativeInt(val);
        if (p !== undefined && p >= 1) out.proto ??= p;
        break;
      }
      case "caps":
        if (HASH.test(val)) out.capsHash ??= val;
        break;
      case "shell":
        if (TOKEN.test(val)) out.shellVersion ??= val;
        break;
      default:
        break;
    }
  }
  return out;
}

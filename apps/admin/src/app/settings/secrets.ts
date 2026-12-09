/**
 * Shape checks of the secrets an organizer pastes or uploads, run in the browser
 * before anything is sent: the server checks the keys themselves, these catch the wrong file. Each
 * answers an error code, or what it could read.
 */

/** Apple's ids of keys and teams: ten capital letters and digits. */
export const APPLE_ID = /^[A-Z0-9]{10}$/;
/** A bundle id or an Android application id: reverse DNS, at least two parts. */
export const APP_ID = /^[A-Za-z][A-Za-z0-9_-]*(\.[A-Za-z0-9_-]+)+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type SecretError =
  | "empty"
  | "not_pem"
  | "not_private_key"
  | "not_json"
  | "not_service_account"
  | "service_account_fields"
  | "not_keystore";

/** An Apple `.p8` key: a PEM private key, as App Store Connect and the developer site give it. */
export function checkP8(text: string): SecretError | null {
  const s = text.trim();
  if (!s) return "empty";
  const m = /^-----BEGIN ([A-Z ]+)-----\s+([A-Za-z0-9+/=\s]+?)\s+-----END \1-----$/.exec(s);
  if (!m) return "not_pem";
  if (m[1] !== "PRIVATE KEY" && m[1] !== "EC PRIVATE KEY") return "not_private_key";
  return null;
}

/** The key id Apple puts in a key's file name (`AuthKey_ABC123DEFG.p8`). */
export function keyIdFromFileName(name: string): string | null {
  const m = /AuthKey_([A-Z0-9]{10})\.p8$/i.exec(name);
  return m ? m[1]!.toUpperCase() : null;
}

export interface ServiceAccount {
  projectId: string;
  clientEmail: string;
}

/** A Google service account key file: what Firebase and the Play Console hand out. */
export function readServiceAccount(text: string): ServiceAccount | SecretError {
  const s = text.trim();
  if (!s) return "empty";
  let v: unknown;
  try {
    v = JSON.parse(s);
  } catch {
    return "not_json";
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return "not_json";
  const o = v as Record<string, unknown>;
  if (o.type !== "service_account") return "not_service_account";
  const ok =
    typeof o.project_id === "string" &&
    o.project_id !== "" &&
    typeof o.client_email === "string" &&
    o.client_email.includes("@") &&
    typeof o.private_key === "string" &&
    o.private_key.includes("PRIVATE KEY");
  if (!ok) return "service_account_fields";
  return { projectId: o.project_id as string, clientEmail: o.client_email as string };
}

export const isSecretError = (v: unknown): v is SecretError => typeof v === "string";

/**
 * Whether bytes look like a keystore: a Java KeyStore (`FEEDFEED`), a JCEKS one (`CECECECE`), or a
 * PKCS #12 file, which starts with an ASN.1 sequence.
 */
export function checkKeystore(bytes: Uint8Array): SecretError | null {
  if (bytes.length < 4) return "empty";
  const head = Array.from(bytes.subarray(0, 4), (b) => b.toString(16).padStart(2, "0")).join("");
  if (head === "feedfeed" || head === "cececece" || bytes[0] === 0x30) return null;
  return "not_keystore";
}

/** Bytes as base64, the way the API takes a keystore. */
export function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

/** The SHA-256 of bytes in hex, as the server names a keystore. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export const isUuid = (s: string) => UUID.test(s.trim());

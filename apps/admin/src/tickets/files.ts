/**
 * What the orders' and codes' screens hand to the browser: a file the API answers (CSV), saved
 * under a name, and the random key that makes a write happen once however often it is sent.
 */

/** Saves the body of an API answer as a file named `name`. */
export async function saveResponse(res: Response, name: string): Promise<void> {
  const blob = await res.blob();
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

/**
 * A random key of 22 base64url characters (128 bits): a refund's or a staff order's `requestKey`,
 * made once per dialog or form opened, so a second click or a retry sends the same one and the
 * server does the write once.
 */
export function newRequestKey(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...b))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

/** The address of an API document the admin opens in a tab of its own, under the member's session. */
export function apiDocument(path: string, params: Record<string, string | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) q.set(k, v);
  return `/v1${path}?${q.toString()}`;
}

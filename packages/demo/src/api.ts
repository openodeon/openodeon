/**
 * The seeder's client of the demo install: signs the owner in with an email code read from the
 * server log (the install has no SMTP) and calls the management API with the session cookie.
 */
export class Api {
  cookie = "";
  readonly base: string;
  /** ODEON_BASE_URL of the install: auth checks the Origin header against it. */
  readonly origin: string;
  /** What the install's audit log names as the client. */
  readonly client: string;

  constructor(base: string, origin: string, client = "demo/1.0 (proto 1)") {
    this.base = base;
    this.origin = origin;
    this.client = client;
  }

  async request(
    method: string,
    path: string,
    o: {
      json?: unknown;
      body?: FormData | string | Uint8Array;
      headers?: Record<string, string>;
    } = {},
  ): Promise<Response> {
    const headers = new Headers(o.headers);
    headers.set("origin", this.origin);
    headers.set("x-odeon-client", this.client);
    if (this.cookie) headers.set("cookie", this.cookie);
    let body = o.body;
    if (o.json !== undefined) {
      headers.set("content-type", "application/json");
      body = JSON.stringify(o.json);
    }
    // The cast is for a package that checks this file against the browser's types (the admin's
    // scripts), where a `Uint8Array` over any buffer is not a body.
    return fetch(this.base + path, { method, headers, body: body as RequestInit["body"] });
  }

  async json<T = unknown>(method: string, path: string, json?: unknown): Promise<T> {
    const res = await this.request(method, path, json === undefined ? {} : { json });
    const text = await res.text();
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text.slice(0, 500)}`);
    return (text ? JSON.parse(text) : null) as T;
  }

  /** Email-code sign-in; `readOtp` returns the newest code the server logged for the address. */
  async signIn(email: string, orgSlug: string, readOtp: () => Promise<string>): Promise<void> {
    await this.json("POST", "/api/auth/email-otp/send-verification-otp", {
      email,
      type: "sign-in",
    });
    const otp = await readOtp();
    const res = await this.request("POST", "/api/auth/sign-in/email-otp", {
      json: { email, otp },
    });
    if (!res.ok) throw new Error(`sign-in: ${res.status} ${await res.text()}`);
    this.cookie = res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    await this.json("POST", "/api/auth/organization/set-active", { organizationSlug: orgSlug });
  }
}

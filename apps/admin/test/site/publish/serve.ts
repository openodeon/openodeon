import type { SiteDiff } from "@openodeon/sdk";

/**
 * A fake `/v1` for the publish and forms screens: each request goes to the first route whose
 * method and path match, which answers a body (200), a status with an error code, or a Response.
 * `calls` records every request with its parsed JSON body.
 */
export type Answer = unknown | { status: number; code: string; details?: Record<string, unknown> };
type Handler = (req: {
  url: URL;
  body: unknown;
  method: string;
  headers: Headers;
}) => Answer | Promise<Answer>;

export interface Served {
  calls: { method: string; path: string; search: URLSearchParams; body: unknown }[];
  /** Answers with a fixed body or error. */
  on(method: string, path: string | RegExp, answer: Answer): void;
  /** Answers from the request. */
  handle(method: string, path: string | RegExp, handler: Handler): void;
}

const isError = (a: unknown): a is { status: number; code: string; details?: object } =>
  typeof a === "object" && a !== null && "status" in a && "code" in a;

export function serve(): Served {
  const routes: { method: string; path: string | RegExp; handler: Handler }[] = [];
  const calls: Served["calls"] = [];
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method, path: url.pathname, search: url.searchParams, body });
    const route = [...routes]
      .reverse()
      .find(
        (r) =>
          r.method === method &&
          (typeof r.path === "string" ? url.pathname === r.path : r.path.test(url.pathname)),
      );
    const answer = route
      ? await route.handler({ url, body, method, headers: new Headers(init?.headers) })
      : { items: [], nextCursor: null };
    if (answer instanceof Response) return answer;
    if (isError(answer))
      return new Response(JSON.stringify({ error: { code: answer.code, ...answer.details } }), {
        status: answer.status,
        headers: { "content-type": "application/json" },
      });
    return new Response(answer === undefined ? null : JSON.stringify(answer), {
      status: answer === undefined ? 204 : 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return {
    calls,
    on(method, path, answer) {
      routes.push({ method, path, handler: () => answer });
    },
    handle(method, path, handler) {
      routes.push({ method, path, handler });
    },
  };
}

/** A `site.diff` answer: nothing changed but what `over` says. */
export function diff(over: Partial<SiteDiff> = {}): SiteDiff {
  return {
    from: 1,
    to: null,
    hash: "h",
    unchanged: false,
    nextVersion: 2,
    pages: { added: [], removed: [], changed: [] },
    site: [],
    slugs: [],
    strings: [],
    blockers: [],
    warnings: {
      links: [],
      forms: [],
      contrast: [],
      scheduled: [],
      translations: [],
      privacy: false,
    },
    ...over,
  };
}

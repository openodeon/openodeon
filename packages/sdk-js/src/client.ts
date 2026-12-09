import { isErrorBody, OdeonApiError } from "./errors.ts";
import type { Api } from "./generated/api.ts";
import {
  BASE_PATH,
  OPERATIONS,
  PROTO,
  SDK_VERSION,
  type OperationSpec,
} from "./generated/operations.ts";
import type { ClientConfig, RequestOptions } from "./types.ts";

/** The `X-Odeon-Client` value the SDK sends (CONTRACT.md): platform `sdk-js`, its protocol. */
export const CLIENT_HEADER_VALUE = `sdk-js/${SDK_VERSION} (proto ${PROTO})`;

export type Client = Api;

/**
 * A client for the `/v1` API. Each operation of the OpenAPI document is a method, grouped by the
 * first segment of its path: `client.sessions.list({ edition })`, `client.sessions.update(id, patch,
 * { ifMatch })`, `client.feeds.sessions({ edition, since })`. Arguments, in order: path parameters,
 * the body when there is one, query and declared header parameters, then `RequestOptions`.
 */
export function createClient(config: ClientConfig): Client {
  const base = config.baseUrl.replace(/\/+$/, "") + BASE_PATH;
  const client: Record<string, Record<string, (...args: unknown[]) => Promise<unknown>>> = {};
  for (const [group, ops] of Object.entries(OPERATIONS)) {
    const methods: Record<string, (...args: unknown[]) => Promise<unknown>> = {};
    for (const [name, spec] of Object.entries(ops))
      methods[name] = (...args: unknown[]) => call(config, base, spec, args);
    client[group] = methods;
  }
  return client as unknown as Client;
}

const PATH_PARAM = /\{([^}]+)\}/g;

async function call(
  config: ClientConfig,
  base: string,
  spec: OperationSpec,
  args: unknown[],
): Promise<unknown> {
  let i = 0;
  const path = spec.p.replace(PATH_PARAM, (_, name: string) => {
    const v = args[i++];
    if (typeof v !== "string" && typeof v !== "number")
      throw new TypeError(`${spec.m} ${spec.p}: path parameter ${name} is missing`);
    return encodeURIComponent(String(v));
  });
  const body = spec.b ? args[i++] : undefined;
  const params = (spec.q ? (args[i++] ?? {}) : {}) as Record<string, unknown>;
  const options = (args[i++] ?? {}) as RequestOptions;

  const headers = new Headers({
    accept: "application/json",
    "x-odeon-client": CLIENT_HEADER_VALUE,
  });
  if (config.token) headers.set("authorization", `Bearer ${config.token}`);
  for (const [k, v] of Object.entries(config.headers ?? {})) headers.set(k, v);
  for (const [k, v] of Object.entries(options.headers ?? {})) headers.set(k, v);

  const query = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    const header = spec.h?.[k];
    if (header) headers.set(header, String(v));
    else if (Array.isArray(v)) for (const x of v) query.append(k, String(x));
    else query.append(k, String(v));
  }
  if (options.ifNoneMatch) headers.set("if-none-match", options.ifNoneMatch);

  const init: RequestInit = { method: spec.m, headers };
  if (options.signal) init.signal = options.signal;
  if (config.credentials) init.credentials = config.credentials;
  if (body !== undefined) {
    if (spec.b === "json") {
      headers.set("content-type", "application/json");
      init.body = JSON.stringify(body);
    } else {
      // multipart/form-data gets its boundary from fetch.
      if (spec.b !== "multipart/form-data" && !headers.has("content-type"))
        headers.set("content-type", spec.b!);
      init.body = body as RequestInit["body"];
    }
  }

  const qs = query.toString();
  const url = base + path + (qs ? `?${qs}` : "");
  const fetchFn = config.fetch ?? globalThis.fetch;
  const res = await fetchFn(url, init);
  options.onResponse?.(res);

  if (res.status === 304) return undefined;
  if (res.status >= 400) {
    let parsed: unknown;
    try {
      parsed = await res.json();
    } catch {
      parsed = undefined;
    }
    throw new OdeonApiError({
      status: res.status,
      body: isErrorBody(parsed) ? parsed : undefined,
      requestId: res.headers.get("x-request-id") ?? undefined,
      method: spec.m,
      url,
    });
  }
  if (spec.r === "raw") return res;
  if (spec.r === "none" || res.status === 204) {
    await res.body?.cancel();
    return undefined;
  }
  return res.json();
}

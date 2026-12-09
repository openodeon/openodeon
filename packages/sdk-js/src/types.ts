/** What every generated method accepts last. */
export interface RequestOptions {
  /** Aborts the request. */
  signal?: AbortSignal;
  /** Extra headers for this request; they win over the client's. */
  headers?: Record<string, string>;
  /**
   * An entity tag from an earlier response, sent as `If-None-Match`. Operations that declare a 304
   * response then resolve to `undefined` when nothing changed.
   */
  ifNoneMatch?: string;
  /** Called with the response before its body is read, e.g. to keep its `ETag`. */
  onResponse?: (response: Response) => void;
}

export interface ClientConfig {
  /** The instance's URL, e.g. `https://odeon.example.org`. The API's `/v1` is appended. */
  baseUrl: string;
  /** Defaults to the global `fetch`. */
  fetch?: (input: string, init: RequestInit) => Promise<Response>;
  /** Sent as `Authorization: Bearer <token>`. */
  token?: string;
  /** Sent with every request, e.g. a session `cookie` in Node. */
  headers?: Record<string, string>;
  /**
   * The fetch `credentials` mode. In a browser on another origin, `"include"` sends the session
   * cookie.
   */
  credentials?: RequestInit["credentials"];
}

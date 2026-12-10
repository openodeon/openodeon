/**
 * The site's requests to the API server: the host lookup, the snapshot pointer and
 * snapshots by name, feeds, the live stream, the draft of a preview, forms, the checkout's catalog,
 * the website's hits, media and map tile files. The site has no database access and holds no secret: everything it knows comes through
 * here.
 *
 * Every request names the site as a web client of the current protocol with the renderer's
 * capability set, the way the apps do.
 */
import { SUPPORTED_BLOCKS, type FormSource, type TicketCatalog } from "@openodeon/renderer-web";
import { capsHash, CLIENT_HEADER, PROTOCOL, type LayoutSnapshot } from "@openodeon/schema";
import pkg from "../package.json" with { type: "json" };

const CAPS = [...SUPPORTED_BLOCKS];
const CLIENT = `web/${pkg.version} (proto ${PROTOCOL.current}; caps ${capsHash(CAPS)})`;

/** Records asked for per feed page. */
const FEED_PAGE = 500;

/** How long a read may take before the site gives up and serves what it holds. */
const TIMEOUT_MS = 10_000;

/** The event a request is for: by id (from the host lookup or a token), or the fallback's slug. */
export type EventRef = { eventId: string } | { slug: string };

export const eventKey = (ref: EventRef): string =>
  "eventId" in ref ? `id:${ref.eventId}` : `slug:${ref.slug}`;

export interface SiteHost {
  eventId: string;
  /** The event's primary name, else its platform hostname, else the name asked for. */
  canonicalHost: string;
  /** Page requests on this name answer 301 to the same path on `canonicalHost`. */
  redirect: boolean;
  /** `canonicalHost` is the event's primary name, one of the organizer's own. */
  customDomain: boolean;
  /** The event has an app: the name answers `/app`, and `/` leads there without a site. */
  app: boolean;
  /** The event has the `tickets` product: `/` leads to `/tickets` without a site and an app. */
  tickets: boolean;
  /** Whether the event's pages say "Built with openodeon": false for a white-labeled one. */
  attribution: boolean;
  /** The event's organization is suspended: the name serves the neutral 503 page. */
  suspended?: true;
  /**
   * Where the event's pages load resized images from, when the install serves media on a host of
   * its own: `<that host>/v1/media-files`. Absent: `/_/media` on the page's own host.
   */
  imagesUrl?: string;
}

export interface FeedPage {
  collection: string;
  cursor: string;
  /** The feed holds records after this page. */
  more: boolean;
  upserts: { id: string; [key: string]: unknown }[];
  tombstones: { id: string }[];
}

/** A response of the server that is not a success. `status` 0: the server did not answer. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string | undefined;
  /** Seconds, from `Retry-After`. */
  readonly retryAfter: number | undefined;
  /** The error object of the body, for codes that carry details (`fields`). */
  readonly details: Record<string, unknown>;
  constructor(
    status: number,
    path: string,
    details: Record<string, unknown> = {},
    retryAfter?: number,
  ) {
    const code = typeof details.code === "string" ? details.code : undefined;
    super(`${path}: ${status === 0 ? "no answer" : status}${code ? ` ${code}` : ""}`);
    this.status = status;
    this.code = code;
    this.details = details;
    this.retryAfter = retryAfter;
  }

  /** The server did not answer, or failed: what the site holds is still the best it has. */
  get unavailable(): boolean {
    return (this.status === 0 || this.status >= 500) && !this.suspended;
  }

  /**
   * The organization is suspended: an answer, not a failure. What the site holds of it
   * is not served any more.
   */
  get suspended(): boolean {
    return this.status === 503 && this.code === "organization_suspended";
  }
}

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

function retryAfterOf(res: Response): number | undefined {
  const seconds = Number(res.headers.get("retry-after"));
  return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
}

async function failure(res: Response, path: string): Promise<ApiError> {
  const body = (await res.json().catch(() => null)) as { error?: Record<string, unknown> } | null;
  return new ApiError(res.status, path, body?.error ?? {}, retryAfterOf(res));
}

/** The path of a feed: a custom collection `collection:<key>` is spelled as two segments. */
function feedPath(collection: string): string {
  return collection.startsWith("collection:")
    ? `/v1/feeds/collections/${encodeURIComponent(collection.slice("collection:".length))}`
    : `/v1/feeds/${encodeURIComponent(collection)}`;
}

export function apiClient(apiUrl: string, fetchFn: Fetch = fetch) {
  const base = apiUrl.replace(/\/+$/, "");
  const headers = { [CLIENT_HEADER]: CLIENT, accept: "application/json" };

  /** A request that either answers or throws an `ApiError` with status 0. */
  const send = async (path: string, init: RequestInit): Promise<Response> => {
    try {
      return await fetchFn(`${base}${path}`, init);
    } catch {
      throw new ApiError(0, path.split("?")[0]!);
    }
  };

  /** A JSON answer, with the text it was read from. */
  const read = async <T>(
    path: string,
    params: Record<string, string | undefined>,
  ): Promise<{ value: T; text: string }> => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined) q.set(k, v);
    const res = await send(`${path}${q.size ? `?${q}` : ""}`, {
      headers,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw await failure(res, path);
    try {
      const text = await res.text();
      return { value: JSON.parse(text) as T, text };
    } catch {
      throw new ApiError(0, path);
    }
  };
  const get = async <T>(path: string, params: Record<string, string | undefined>): Promise<T> =>
    (await read<T>(path, params)).value;

  return {
    /** The event a hostname serves, or null when no event answers at it. */
    async host(name: string): Promise<SiteHost | null> {
      try {
        return await get<SiteHost>("/v1/site/host", { name });
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) return null;
        // Kept like any answer, so a suspension shows within the host cache's time.
        if (err instanceof ApiError && err.suspended) {
          return {
            eventId: "",
            canonicalHost: name,
            redirect: false,
            customDomain: false,
            app: false,
            tickets: false,
            attribution: true,
            suspended: true,
          };
        }
        throw err;
      }
    },
    /**
     * The name of the event's current snapshot of a surface in a locale (the default one when
     * absent): its live web snapshot, or its app snapshot, which the form's own page reads for the
     * app's theme when the event has no site.
     */
    pointer: (event: EventRef, locale: string | undefined, surface: "web" | "app" = "web") =>
      get<{ name: string }>("/v1/snapshots/current", {
        ...("eventId" in event ? { event: event.eventId } : { slug: event.slug }),
        locale,
        caps: CAPS.join(","),
        surface,
      }),
    snapshot: (name: string) =>
      get<LayoutSnapshot>(`/v1/snapshots/${encodeURIComponent(name)}`, {}),
    /** A map's style as the server answers it, whatever the status. */
    mapStyle: (name: string) =>
      send(`/v1/map-styles/${encodeURIComponent(name)}`, {
        headers,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      }),
    /** A feed page, and its text as served: what the collection merges. */
    async feed(collection: string, edition: string, locale: string, since: string | undefined) {
      const { value: page, text } = await read<FeedPage>(feedPath(collection), {
        edition,
        locale,
        since,
        limit: String(FEED_PAGE),
      });
      return { page, text };
    },
    /** The live stream of an edition. The caller reads the body and aborts `signal`. */
    async live(edition: string, signal: AbortSignal): Promise<Response> {
      const path = "/v1/live";
      const res = await send(`${path}?edition=${encodeURIComponent(edition)}`, {
        headers: { ...headers, accept: "text/event-stream" },
        signal,
      });
      if (!res.ok || !res.body) throw await failure(res, path);
      return res;
    },
    /** The draft a preview token opens, as a web snapshot. */
    draft: (token: string, locale: string | undefined) =>
      get<LayoutSnapshot>("/v1/site/draft", { token, locale }),
    /**
     * The checkout's catalog of an edition in a locale (`GET /v1/events/{id}/checkout`), with the
     * text it was read from; with the edition's test key, the test checkout's.
     */
    async checkout(eventId: string, edition: string, locale: string, testKey?: string) {
      const { value, text } = await read<TicketCatalog>(
        `/v1/events/${encodeURIComponent(eventId)}/checkout`,
        { edition, locale, ...(testKey !== undefined ? { testKey } : {}) },
      );
      return { catalog: value, text };
    },
    formChallenge: (formId: string) =>
      get<{ challenge: string; bits: number }>(
        `/v1/forms/${encodeURIComponent(formId)}/challenge`,
        {},
      ),
    /** Sends a visitor's answers. Resolves when stored, throws an `ApiError` otherwise. */
    async submitForm(
      formId: string,
      body: {
        data: Record<string, string | string[]>;
        consent?: boolean;
        pow?: string;
        locale?: string;
        source: FormSource;
      },
      visitor: { forwardedFor?: string; userAgent?: string },
    ): Promise<void> {
      const path = `/v1/forms/${encodeURIComponent(formId)}/submissions`;
      const res = await send(path, {
        method: "POST",
        headers: {
          ...headers,
          "content-type": "application/json",
          ...(visitor.forwardedFor ? { "x-forwarded-for": visitor.forwardedFor } : {}),
          ...(visitor.userAgent ? { "user-agent": visitor.userAgent } : {}),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) throw await failure(res, path);
    },
    /** Passes a hit of the website to the server. Throws an `ApiError` unless counted. */
    async hit(
      eventId: string,
      body: Record<string, unknown>,
      visitor: { forwardedFor?: string; userAgent?: string },
    ): Promise<void> {
      const path = "/v1/hits";
      const res = await send(`${path}?event=${encodeURIComponent(eventId)}`, {
        method: "POST",
        headers: {
          ...headers,
          "content-type": "application/json",
          ...(visitor.forwardedFor ? { "x-forwarded-for": visitor.forwardedFor } : {}),
          ...(visitor.userAgent ? { "user-agent": visitor.userAgent } : {}),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) throw await failure(res, path);
    },
    /** A map's tile file as the server answers it, whatever the status. `path` starts with `/`. */
    mapTiles: (path: string, requestHeaders: Record<string, string>, method = "GET") =>
      send(`/v1/map-tiles${path}`, {
        method: method === "HEAD" ? "HEAD" : "GET",
        headers: { [CLIENT_HEADER]: CLIENT, ...requestHeaders },
        signal: AbortSignal.timeout(60_000),
      }),
    /** A media file as the server answers it, whatever the status. `path` starts with `/`. */
    media: (path: string, requestHeaders: Record<string, string>) =>
      send(`/v1/media-files${path}`, {
        headers: { [CLIENT_HEADER]: CLIENT, ...requestHeaders },
        redirect: "manual",
        signal: AbortSignal.timeout(60_000),
      }),
  };
}

export type ApiClient = ReturnType<typeof apiClient>;

export { CLIENT_HEADER_VALUE, createClient, type Client } from "./client.ts";
export { OdeonApiError, type ErrorBody } from "./errors.ts";
export { syncFeed, type FeedPage, type FeedState, type FeedSync } from "./feed.ts";
export { paginate, pages, type Page } from "./pagination.ts";
export type { ClientConfig, RequestOptions } from "./types.ts";
export { PROTO, SDK_VERSION } from "./generated/operations.ts";
export type * from "./generated/api.ts";

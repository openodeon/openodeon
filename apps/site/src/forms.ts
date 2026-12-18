/**
 * The site's half of website forms. The browser never calls the server: a form posts
 * to the site, same origin, which is what `form-action 'self'` allows.
 *
 *   GET  /_/forms/{id}/challenge   the server's proof-of-work challenge, passed through
 *   POST /_/forms/{id}             form data, answered with a redirect back to the page
 *
 * The same two under `/form/{eventId}` serve the form's own page on a host that names no event
 * (`pages.ts`), and under `/_/preview/{token}` a preview. The page that posted says which it was in
 * `_source`, passed on as the submission's `source`.
 *
 * The form's own page carries `source=app` and `theme=` in `_next` when an app shows it in a web
 * view, so they come back with the outcome. The app knows the form was sent when it sees
 * `sent={key}` in the address.
 *
 * A post whose honeypot is filled is dropped by redirecting as if it had worked. Everything else
 * goes to the server as JSON, with the visitor's address added to `X-Forwarded-For` the way a
 * proxy does. A `multiselect` posts one input per chosen option under the same name: they go to
 * the server as a list, and a line break of an answer as one `\n` (a form posts `\r\n`). Every
 * outcome is a `303` back to `_next`: with `?sent={key}` on success, with `?error={key}` and
 * `reason=` or `fields=` on failure. Nothing the visitor typed goes in the URL.
 *
 * No post is answered with an address of another origin: the policy's `form-action 'self'` covers
 * the redirects of a post, and browsers that enforce it there would leave the visitor on the form.
 * The sent page of a form with a `redirectUrl` sends the visitor on itself (the renderer writes a
 * `<meta http-equiv="refresh">` into its head, and a link), except in an app's web view.
 */
import { sameOriginPath, type FormSource } from "@openodeon/renderer-web";
import {
  encodeFieldErrors,
  FORM_CHECKBOX_ON,
  FORM_CONSENT_KEY,
  FORM_ERROR_CODES,
  type FormErrorCode,
} from "@openodeon/schema";
import { ApiError, type ApiClient } from "./api.ts";

/** The handler's own inputs. A form field's key never starts with `_`. */
export const NEXT_FIELD = "_next";
export const HONEYPOT_FIELD = "_hp";
export const POW_FIELD = "_pow";
/** The locale of the page the form was on, forwarded to the server. */
export const LOCALE_FIELD = "_locale";
/**
 * Which page posted: `web` for a form inside a page, `link` for the form's own page and `app` for
 * that page in an app's web view. The poster declares it, so it proves nothing; any other value
 * is passed on as `web`.
 */
export const SOURCE_FIELD = "_source";

/** A post larger than this is refused unread. The server takes 64 KB of JSON. */
export const FORM_BODY_MAX = 128 * 1024;

/**
 * Redirect target of a form post. Only a path on this site is accepted (`sameOriginPath`), with
 * no `:` before its query. Under `base` (a preview) the path must stay under it. On the live site
 * it may not be an internal path. Anything else becomes the home of `base`.
 */
export function safeNext(raw: unknown, base = ""): string {
  const home = `${base}/`;
  if (typeof raw !== "string" || sameOriginPath(raw) === null) return home;
  // A ":" in the path before any query would let "/http:" style inputs be read as a scheme.
  const pathOnly = raw.split(/[?#]/)[0] ?? "";
  if (pathOnly.includes(":")) return home;
  if (base) return pathOnly === base || pathOnly.startsWith(`${base}/`) ? raw : home;
  if (pathOnly === "/_" || pathOnly.startsWith("/_/")) return home;
  return raw;
}

/** `path` without the parameters a form outcome sets, so one outcome never piles on another. */
function withoutOutcome(path: string): string {
  const hashAt = path.indexOf("#");
  const noHash = hashAt === -1 ? path : path.slice(0, hashAt);
  const q = noHash.indexOf("?");
  if (q === -1) return path;
  const params = new URLSearchParams(noHash.slice(q + 1));
  for (const name of ["sent", "error", "reason", "fields"]) params.delete(name);
  const rest = params.toString();
  return `${noHash.slice(0, q)}${rest ? `?${rest}` : ""}${hashAt === -1 ? "" : path.slice(hashAt)}`;
}

/**
 * `path` with `key=value` appended to its query, ahead of any fragment:
 * `/info?x=1#top` to `/info?x=1&sent=newsletter#top`. `value` is URL-encoded.
 */
export function appendParam(path: string, key: string, value: string): string {
  const hashAt = path.indexOf("#");
  const base = hashAt === -1 ? path : path.slice(0, hashAt);
  const hash = hashAt === -1 ? "" : path.slice(hashAt);
  return `${base}${base.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(value)}${hash}`;
}

/** `path` with its fragment replaced by `#id`. */
export function withFragment(path: string, id: string): string {
  const hashAt = path.indexOf("#");
  return `${hashAt === -1 ? path : path.slice(0, hashAt)}#${encodeURIComponent(id)}`;
}

export type FormOutcome =
  | { state: "sent" }
  | { state: "error"; reason: "verify" | "rate" | "closed" | "server" }
  | { state: "error"; fields: string };

/**
 * Where a form post lands: `next` with the outcome in its query and the form in its fragment
 * (`#form-{key}`), or the error summary (`#form-{key}-error`) so the browser focuses it.
 */
export function outcomeLocation(next: string, formKey: string, outcome: FormOutcome): string {
  let target = appendParam(withoutOutcome(next), outcome.state, formKey);
  if (outcome.state === "error") {
    target =
      "reason" in outcome
        ? appendParam(target, "reason", outcome.reason)
        : appendParam(target, "fields", outcome.fields);
  }
  return withFragment(
    target,
    outcome.state === "error" ? `form-${formKey}-error` : `form-${formKey}`,
  );
}

/**
 * The server's field errors as the renderer reads them back (`key:code,key:code`): only keys a
 * field can have and codes the renderer knows. No typed value.
 */
export function fieldErrorsOf(fields: unknown): string {
  const errors: { key: string; code: FormErrorCode }[] = [];
  for (const f of Array.isArray(fields) ? fields : []) {
    const { key, code } = (f ?? {}) as { key?: unknown; code?: unknown };
    if (typeof key !== "string" || !/^[a-z_][a-z0-9_]*$/.test(key)) continue;
    if (!(FORM_ERROR_CODES as readonly unknown[]).includes(code)) continue;
    errors.push({ key, code: code as FormErrorCode });
  }
  return encodeFieldErrors(errors);
}

/** The submission's `source` from the form's `_source`: `link`, `app` or `web`, nothing else. */
export function sourceOf(form: FormData): FormSource {
  const source = form.get(SOURCE_FIELD);
  return source === "link" || source === "app" ? source : "web";
}

/**
 * What the server is sent: every field of the form's own, as typed, and the page that posted.
 * The keys in `lists` (the form's `multiselect` fields) hold every value posted under them.
 */
export function submissionOf(
  form: FormData,
  lists: readonly string[] = [],
): {
  data: Record<string, string | string[]>;
  consent: boolean;
  pow?: string;
  source: FormSource;
} {
  const data: Record<string, string | string[]> = {};
  for (const [key, raw] of form.entries()) {
    // Files are not values a field can hold.
    if (key.startsWith("_") || typeof raw !== "string") continue;
    // As the control held it, where a line break is one character.
    const value = raw.replace(/\r\n?/g, "\n");
    if (lists.includes(key)) {
      const list = Object.hasOwn(data, key) ? (data[key] as string[]) : [];
      list.push(value);
      data[key] = list;
      // The first value of any other key wins.
    } else if (!Object.hasOwn(data, key)) data[key] = value;
  }
  const pow = form.get(POW_FIELD);
  return {
    data,
    consent: form.get(FORM_CONSENT_KEY) === FORM_CHECKBOX_ON,
    ...(typeof pow === "string" && pow ? { pow } : {}),
    source: sourceOf(form),
  };
}

/**
 * Sends a submission and says how it went. The form is known to be public on this site; `lists`
 * names its `multiselect` fields.
 */
export async function submit(
  api: ApiClient,
  formId: string,
  form: FormData,
  visitor: { locale: string; forwardedFor?: string; userAgent?: string },
  log: (event: string, fields: Record<string, unknown>) => void,
  lists: readonly string[] = [],
): Promise<FormOutcome | "not_found"> {
  try {
    await api.submitForm(formId, { ...submissionOf(form, lists), locale: visitor.locale }, visitor);
    return { state: "sent" };
  } catch (err) {
    if (!(err instanceof ApiError)) throw err;
    if (err.code === "form_not_found") return "not_found";
    if (err.code === "rate_limited" || err.status === 429)
      return { state: "error", reason: "rate" };
    if (err.code === "challenge_invalid") return { state: "error", reason: "verify" };
    if (err.code === "form_closed") return { state: "error", reason: "closed" };
    if (err.code === "invalid_submission") {
      const fields = fieldErrorsOf(err.details.fields);
      if (fields) return { state: "error", fields };
    }
    log("site.form_failed", { form: formId, status: err.status, code: err.code });
    return { state: "error", reason: "server" };
  }
}

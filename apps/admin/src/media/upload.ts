/**
 * Uploads to the media library through the SDK (`media.upload`), with upload progress: the SDK
 * takes any `fetch`, and this one runs on XMLHttpRequest, the only browser API that reports how
 * much of a request body was sent.
 */
import { createClient, type MediaResource } from "@openodeon/sdk";
import { ADMIN_CLIENT_HEADER } from "../api/client.ts";

/** Types the library takes; the server sniffs the bytes anyway. */
export const MEDIA_ACCEPT =
  "image/jpeg,image/png,image/webp,image/avif,image/gif,image/svg+xml,application/pdf,video/mp4,video/webm,font/ttf,font/otf,.ttf,.otf";

function parseHeaders(raw: string): Headers {
  const h = new Headers();
  for (const line of raw.trim().split(/[\r\n]+/)) {
    const i = line.indexOf(":");
    if (i > 0) h.append(line.slice(0, i).trim(), line.slice(i + 1).trim());
  }
  return h;
}

/** A `fetch` on XMLHttpRequest that reports the upload's progress (0 to 1). */
export function progressFetch(onProgress: (fraction: number) => void): typeof fetch {
  return (input, init = {}) =>
    new Promise<Response>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open(init.method ?? "GET", String(input instanceof Request ? input.url : input));
      xhr.withCredentials = init.credentials === "include";
      new Headers(init.headers).forEach((v, k) => xhr.setRequestHeader(k, v));
      xhr.responseType = "blob";
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
      xhr.onload = () =>
        resolve(
          new Response(xhr.status === 204 ? null : (xhr.response as Blob), {
            status: xhr.status,
            headers: parseHeaders(xhr.getAllResponseHeaders()),
          }),
        );
      xhr.onerror = () => reject(new TypeError("network"));
      xhr.onabort = () => reject(new DOMException("aborted", "AbortError"));
      init.signal?.addEventListener("abort", () => xhr.abort());
      xhr.send((init.body ?? null) as XMLHttpRequestBodyInit | null);
    });
}

/** Uploads one file, with optional alt text and credit per locale. */
export function uploadMedia(
  file: File,
  texts: { alt?: Record<string, string>; credit?: Record<string, string> },
  onProgress: (fraction: number) => void,
): Promise<MediaResource> {
  const client = createClient({
    baseUrl: window.location.origin,
    credentials: "include",
    headers: { "x-odeon-client": ADMIN_CLIENT_HEADER },
    fetch: progressFetch(onProgress),
  });
  const body = new FormData();
  body.append("file", file, file.name);
  if (texts.alt && Object.keys(texts.alt).length) body.append("alt", JSON.stringify(texts.alt));
  if (texts.credit && Object.keys(texts.credit).length)
    body.append("credit", JSON.stringify(texts.credit));
  return client.media.upload(body);
}

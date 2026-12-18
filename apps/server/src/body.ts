/**
 * A response body Bun sends in one piece.
 *
 * Bun 1.4.5 writes a response that was made after the request's own turn of the loop (by any
 * handler that waited for something) in pieces of about 1 KiB once its headers and body pass 16
 * KiB: fifteen `sendto` calls for a 17 KB feed where a smaller response takes two, and a quarter
 * of the requests a second (measured on Linux, one CPU: 34,000 against 131,000). A direct stream
 * is written whole. Its response carries no Content-Length and is sent chunked.
 *
 * For the bodies of the reads every app makes (feeds, snapshots). A response made in the
 * request's own turn, or a small one, gains nothing from it.
 */
export function whole(
  body: string | Uint8Array<ArrayBuffer>,
): string | Uint8Array<ArrayBuffer> | ReadableStream {
  const bytes = typeof body === "string" ? Buffer.byteLength(body) : body.length;
  if (bytes < DIRECT_FROM) return body;
  return new ReadableStream({
    type: "direct",
    pull(controller) {
      void controller.write(body);
      void controller.close();
    },
  });
}

/** Bodies from this size are streamed: below Bun's 16 KiB by more than any response's headers. */
const DIRECT_FROM = 12 * 1024;

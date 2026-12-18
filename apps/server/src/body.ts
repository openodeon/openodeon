/**
 * A response body Bun sends in one piece.
 *
 * Bun 1.4.5 does not gather the writes of a response that was made after the request's own turn
 * of the loop (by any handler that waited for something) once its body reaches 15,360 bytes:
 * each piece of the headers is a `sendto` call of its own, fifteen calls for a 17 KB feed where
 * a smaller response takes two, and a quarter of the requests a second (measured on Linux, one
 * CPU: 34,000 against 131,000; oven-sh/bun#50918). A direct stream is written whole. Its response
 * carries no Content-Length and is sent chunked.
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

/** Bodies from this size are streamed: the size from which Bun stops gathering their writes. */
const DIRECT_FROM = 15_360;

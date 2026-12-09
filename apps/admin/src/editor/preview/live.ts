/**
 * The public live channel while a preview is on screen: `GET /v1/live?edition=`. A `feed`
 * event catches that collection up, `resync` every one, and `layout` (a publish, rollback or
 * unpublish) tells the header to read the published state again. The channel carries nothing
 * about drafts.
 */
export interface LiveHandlers {
  feed(collection: string): void;
  resync(): void;
  layout(): void;
}

/** Opens the channel; the returned function closes it. Without `EventSource`, does nothing. */
export function followLive(edition: string, on: LiveHandlers): () => void {
  if (typeof EventSource === "undefined") return () => {};
  const source = new EventSource(`/v1/live?edition=${encodeURIComponent(edition)}`);
  source.addEventListener("feed", (e) => {
    try {
      const { collection } = JSON.parse((e as MessageEvent<string>).data) as {
        collection?: string;
      };
      if (collection) on.feed(collection);
    } catch {
      // Not ours.
    }
  });
  source.addEventListener("resync", () => on.resync());
  source.addEventListener("layout", () => on.layout());
  return () => source.close();
}

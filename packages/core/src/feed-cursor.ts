/**
 * A feed's cursor: one decimal integer, `epoch * 10^39 + xid * 10^19 + seq` (seq is a bigint,
 * below 10^19; an xid8 is below 10^20), so cursors compare by length and then bytewise as the sync
 * crate expects. Clients treat it as opaque: the response states its `epoch`, and `full` when it
 * reads from the start, so no client parses the decimal form.
 */

const SHIFT = 10n ** 19n;
const EPOCH_SHIFT = 10n ** 39n;
const CURSOR = /^(0|[1-9][0-9]{0,59})$/;

export interface FeedPosition {
  /**
   * The feed epoch: the greater of `feed.epoch` in instance_settings, bumped by
   * `odeon_feed_rebase()`, and the organization's `feed_epoch`, set by `odeon org import`.
   */
  epoch: bigint;
  xid: bigint;
  seq: bigint;
}

export function encodeCursor(p: FeedPosition): string {
  return (p.epoch * EPOCH_SHIFT + p.xid * SHIFT + p.seq).toString();
}

/** The position a cursor stands for, or null when it isn't one this server issued. */
export function decodeCursor(cursor: string): FeedPosition | null {
  if (!CURSOR.test(cursor)) return null;
  const n = BigInt(cursor);
  return { epoch: n / EPOCH_SHIFT, xid: (n % EPOCH_SHIFT) / SHIFT, seq: n % SHIFT };
}

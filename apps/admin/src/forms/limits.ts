const utf8 = new TextEncoder();

export function byteLength(text: string): number {
  return utf8.encode(text).length;
}

/** Above this share of the limit, the counter shows. */
export const SHOW_COUNTER_AT = 0.5;

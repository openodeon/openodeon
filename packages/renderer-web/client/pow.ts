/**
 * The proof of work of a form post: find `n` such that the SHA-256 of `{challenge}:{n}`
 * starts with `bits` zero bits. The answer posted is `{challenge}:{n}`.
 *
 * SHA-256 is written out here. `crypto.subtle` is asynchronous, far slower over tens of thousands
 * of short messages, and absent outside a secure context. A Web Worker would need a second script
 * file under `script-src 'self'`. So the search runs on the main thread in slices of a few
 * milliseconds and yields between them: the page stays responsive.
 */
const K = new Int32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
const INITIAL = [
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
];

const W = new Int32Array(64);

/** Folds the 64-byte block at `offset` into `state`. */
function compress(state: Int32Array, bytes: Uint8Array, offset: number): void {
  for (let i = 0; i < 16; i++) {
    const j = offset + i * 4;
    W[i] = (bytes[j]! << 24) | (bytes[j + 1]! << 16) | (bytes[j + 2]! << 8) | bytes[j + 3]!;
  }
  for (let i = 16; i < 64; i++) {
    const a = W[i - 15]!;
    const b = W[i - 2]!;
    const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
    const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
    W[i] = (W[i - 16]! + s0 + W[i - 7]! + s1) | 0;
  }
  let a = state[0]!;
  let b = state[1]!;
  let c = state[2]!;
  let d = state[3]!;
  let e = state[4]!;
  let f = state[5]!;
  let g = state[6]!;
  let h = state[7]!;
  for (let i = 0; i < 64; i++) {
    const s1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
    const t1 = (h + s1 + ((e & f) ^ (~e & g)) + K[i]! + W[i]!) | 0;
    const s0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
    const t2 = (s0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
    h = g;
    g = f;
    f = e;
    e = (d + t1) | 0;
    d = c;
    c = b;
    b = a;
    a = (t1 + t2) | 0;
  }
  state[0] = (state[0]! + a) | 0;
  state[1] = (state[1]! + b) | 0;
  state[2] = (state[2]! + c) | 0;
  state[3] = (state[3]! + d) | 0;
  state[4] = (state[4]! + e) | 0;
  state[5] = (state[5]! + f) | 0;
  state[6] = (state[6]! + g) | 0;
  state[7] = (state[7]! + h) | 0;
}

/**
 * Hashes `prefix` followed by a changing tail. The whole blocks of the prefix are folded once;
 * each call then hashes only what follows them.
 */
function hasher(prefix: Uint8Array) {
  const whole = prefix.length - (prefix.length % 64);
  const mid = new Int32Array(INITIAL);
  for (let o = 0; o < whole; o += 64) compress(mid, prefix, o);
  const rest = prefix.subarray(whole);
  // The rest of the prefix, a tail of at most 16 bytes, the 0x80 byte and the length: three blocks at most.
  const block = new Uint8Array(192);
  const state = new Int32Array(8);
  return (tail: Uint8Array): Int32Array => {
    const used = rest.length + tail.length;
    const size = (used + 9 + 63) & ~63;
    block.fill(0, 0, size);
    block.set(rest);
    block.set(tail, rest.length);
    block[used] = 0x80;
    const bits = (whole + used) * 8;
    block[size - 4] = bits >>> 24;
    block[size - 3] = bits >>> 16;
    block[size - 2] = bits >>> 8;
    block[size - 1] = bits;
    state.set(mid);
    for (let o = 0; o < size; o += 64) compress(state, block, o);
    return state;
  };
}

const encoder = new TextEncoder();

/** The SHA-256 of a text as lowercase hex. */
export function sha256Hex(text: string): string {
  const state = hasher(encoder.encode(text))(new Uint8Array(0));
  return Array.from(state, (w) => (w >>> 0).toString(16).padStart(8, "0")).join("");
}

/** Whether a digest, as its 32-bit words, starts with `bits` zero bits. */
function leadingZeroBits(state: Int32Array, bits: number): boolean {
  let i = 0;
  for (; bits >= 32; bits -= 32, i++) if (state[i] !== 0) return false;
  return bits === 0 || state[i]! >>> (32 - bits) === 0;
}

/** The server reads `n` as at most nine digits. */
export const MAX_TRIES = 2 ** 28;
const SLICE_MS = 10;

export interface SolveOptions {
  /** Stop looking past this many candidates. */
  maxTries?: number;
  /** Awaited between slices. The default lets the browser handle input and paint. */
  pause?: () => Promise<void>;
}

/**
 * `{challenge}:{n}` for the first `n` whose hash meets `bits`, or null past the limit. At the
 * default 16 bits that is about 65,000 hashes, a few tens of milliseconds.
 */
export async function solveChallenge(
  challenge: string,
  bits: number,
  options: SolveOptions = {},
): Promise<string | null> {
  if (!Number.isInteger(bits) || bits < 0 || bits > 64) return null;
  const hash = hasher(encoder.encode(`${challenge}:`));
  const pause = options.pause ?? (() => new Promise<void>((r) => setTimeout(r, 0)));
  const limit = options.maxTries ?? MAX_TRIES;
  let since = performance.now();
  for (let n = 0; n < limit; n++) {
    if (leadingZeroBits(hash(encoder.encode(String(n))), bits)) return `${challenge}:${n}`;
    if ((n & 1023) === 1023 && performance.now() - since > SLICE_MS) {
      await pause();
      since = performance.now();
    }
  }
  return null;
}

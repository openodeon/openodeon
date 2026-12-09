/**
 * A minimal tar (POSIX ustar with pax extended headers) for the organization export archive
 *. Writing streams each entry into one file; reading indexes the entries of a file by
 * offset, so a part can be read or hashed without extracting the archive. Only regular files: no
 * directories, links or devices. A name longer than ustar's 100 bytes, or a size of 8 GiB or
 * more, goes in a pax header (`path`, `size`), which every tar since 2001 reads.
 */
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { open, type FileHandle } from "node:fs/promises";
import { Readable } from "node:stream";

const BLOCK = 512;
const MAX_OCTAL_SIZE = 0o77777777777; // 11 octal digits

function octal(n: number, width: number): string {
  return n.toString(8).padStart(width - 1, "0") + "\0";
}

function header(name: string, size: number, type: "0" | "x", mtime: number): Buffer {
  const b = Buffer.alloc(BLOCK);
  b.write(name, 0, 100, "utf8");
  b.write(octal(0o644, 8), 100, "ascii");
  b.write(octal(0, 8), 108, "ascii");
  b.write(octal(0, 8), 116, "ascii");
  b.write(octal(Math.min(size, MAX_OCTAL_SIZE), 12), 124, "ascii");
  b.write(octal(mtime, 12), 136, "ascii");
  b.write("        ", 148, "ascii");
  b.write(type, 156, "ascii");
  b.write("ustar\0", 257, "ascii");
  b.write("00", 263, "ascii");
  let sum = 0;
  for (const byte of b) sum += byte;
  b.write(octal(sum, 7) + " ", 148, "ascii");
  return b;
}

function paxRecord(key: string, value: string): string {
  // "<len> <key>=<value>\n", where <len> counts itself.
  const body = ` ${key}=${value}\n`;
  let len = Buffer.byteLength(body) + 1;
  while (String(len).length + Buffer.byteLength(body) !== len) len++;
  return `${len}${body}`;
}

const pad = (size: number) => (BLOCK - (size % BLOCK)) % BLOCK;

/** Writes a tar file entry by entry. `sha256` and `size` describe the whole archive as written. */
export class TarWriter {
  private readonly fh: FileHandle;
  private readonly mtime: number;
  private constructor(fh: FileHandle, mtime: number) {
    this.fh = fh;
    this.mtime = mtime;
  }
  private pos = 0;
  private readonly hash = createHash("sha256");

  static async create(path: string, mtime = Math.floor(Date.now() / 1000)): Promise<TarWriter> {
    return new TarWriter(await open(path, "w", 0o600), mtime);
  }

  private async write(buf: Buffer): Promise<void> {
    if (buf.length === 0) return;
    await this.fh.write(buf, 0, buf.length, this.pos);
    this.hash.update(buf);
    this.pos += buf.length;
  }

  private async entryHeader(name: string, size: number): Promise<void> {
    if (!name || name.startsWith("/") || name.split("/").includes("..")) {
      throw new Error(`bad tar entry name: ${name}`);
    }
    const records: string[] = [];
    if (Buffer.byteLength(name) > 100) records.push(paxRecord("path", name));
    if (size > MAX_OCTAL_SIZE) records.push(paxRecord("size", String(size)));
    if (records.length > 0) {
      const pax = Buffer.from(records.join(""), "utf8");
      await this.write(header("PaxHeader", pax.length, "x", this.mtime));
      await this.write(pax);
      await this.write(Buffer.alloc(pad(pax.length)));
    }
    const short =
      Buffer.byteLength(name) > 100 ? Buffer.from(name).subarray(0, 100).toString() : name;
    await this.write(header(short, size, "0", this.mtime));
  }

  /** Adds an entry from bytes in memory. */
  async addBuffer(name: string, body: Buffer): Promise<void> {
    await this.entryHeader(name, body.length);
    await this.write(body);
    await this.write(Buffer.alloc(pad(body.length)));
  }

  /** Adds an entry from a file on disk, streamed. Its size must not change while it is read. */
  async addFile(name: string, path: string, size: number): Promise<void> {
    await this.entryHeader(name, size);
    let n = 0;
    for await (const chunk of createReadStream(path)) {
      const b = chunk as Buffer;
      n += b.length;
      await this.write(b);
    }
    if (n !== size) throw new Error(`tar: ${name} changed size while it was written`);
    await this.write(Buffer.alloc(pad(size)));
  }

  /** Ends the archive (two empty blocks) and closes the file. */
  async finish(): Promise<{ size: number; sha256: string }> {
    await this.write(Buffer.alloc(BLOCK * 2));
    await this.fh.close();
    return { size: this.pos, sha256: this.hash.digest("hex") };
  }

  async abort(): Promise<void> {
    await this.fh.close().catch(() => {});
  }
}

export interface TarEntry {
  name: string;
  /** Byte offset of the entry's data in the archive. */
  offset: number;
  size: number;
}

function parseOctal(b: Buffer, start: number, len: number): number {
  const s = b
    .subarray(start, start + len)
    .toString("ascii")
    .replace(/\0.*$/s, "")
    .trim();
  if (s === "") return 0;
  if (!/^[0-7]+$/.test(s)) throw new Error("tar: bad number field");
  return parseInt(s, 8);
}

function parsePax(body: Buffer): Record<string, string> {
  const out: Record<string, string> = {};
  let i = 0;
  while (i < body.length) {
    const sp = body.indexOf(0x20, i);
    if (sp < 0) break;
    const len = Number(body.subarray(i, sp).toString("ascii"));
    if (!Number.isInteger(len) || len <= 0 || i + len > body.length) {
      throw new Error("tar: bad pax header");
    }
    const rec = body.subarray(sp + 1, i + len - 1).toString("utf8");
    const eq = rec.indexOf("=");
    if (eq > 0) out[rec.slice(0, eq)] = rec.slice(eq + 1);
    i += len;
  }
  return out;
}

/**
 * The regular-file entries of a tar file, in order. Refuses anything else (links, devices,
 * directories with data), names that leave the archive's root, a checksum that does not add up,
 * and a name given twice.
 */
export async function readTarIndex(path: string): Promise<TarEntry[]> {
  const fh = await open(path, "r");
  try {
    const { size: total } = await fh.stat();
    const entries: TarEntry[] = [];
    const seen = new Set<string>();
    const head = Buffer.alloc(BLOCK);
    let pos = 0;
    let pax: Record<string, string> = {};
    while (pos + BLOCK <= total) {
      await fh.read(head, 0, BLOCK, pos);
      if (head.every((b) => b === 0)) break;
      const stored = parseOctal(head, 148, 8);
      let sum = 0;
      for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 0x20 : head[i]!;
      if (sum !== stored) throw new Error("tar: bad header checksum");
      const type = String.fromCharCode(head[156] || 0x30);
      let size = parseOctal(head, 124, 12);
      const prefix = head.subarray(345, 500).toString("utf8").replace(/\0.*$/s, "");
      let name = head.subarray(0, 100).toString("utf8").replace(/\0.*$/s, "");
      if (prefix) name = `${prefix}/${name}`;
      const data = pos + BLOCK;
      if (type === "x") {
        const body = Buffer.alloc(size);
        await fh.read(body, 0, size, data);
        pax = parsePax(body);
        pos = data + size + pad(size);
        continue;
      }
      if (type === "g") {
        pos = data + size + pad(size);
        continue;
      }
      if (pax.path) name = pax.path;
      if (pax.size) size = Number(pax.size);
      pax = {};
      if (type === "5") {
        pos = data + size + pad(size);
        continue;
      }
      if (type !== "0") throw new Error(`tar: entry ${name} is not a regular file`);
      if (!name || name.startsWith("/") || name.split("/").includes("..")) {
        throw new Error(`tar: entry name leaves the archive: ${name}`);
      }
      if (seen.has(name)) throw new Error(`tar: entry ${name} appears twice`);
      if (data + size > total) throw new Error(`tar: entry ${name} is cut short`);
      seen.add(name);
      entries.push({ name, offset: data, size });
      pos = data + size + pad(size);
    }
    return entries;
  } finally {
    await fh.close();
  }
}

/** The bytes of one entry, read whole. For the small parts (JSON). */
export async function readTarEntry(path: string, e: TarEntry): Promise<Buffer> {
  const fh = await open(path, "r");
  try {
    const out = Buffer.alloc(e.size);
    if (e.size > 0) await fh.read(out, 0, e.size, e.offset);
    return out;
  } finally {
    await fh.close();
  }
}

/** A stream of one entry's bytes. */
export function tarEntryStream(path: string, e: TarEntry): NodeJS.ReadableStream {
  if (e.size === 0) return Readable.from([]);
  return createReadStream(path, { start: e.offset, end: e.offset + e.size - 1 });
}

/** The sha256 of one entry, streamed. */
export async function hashTarEntry(path: string, e: TarEntry): Promise<string> {
  const h = createHash("sha256");
  for await (const chunk of tarEntryStream(path, e)) h.update(chunk as Buffer);
  return h.digest("hex");
}

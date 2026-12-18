import { chmod, copyFile, mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import type { Storage } from "./index.ts";

/** Files on local disk under `root`, one file per key. In Compose the root is a named volume. */
export function diskStorage(root: string): Storage {
  const base = resolve(root);
  const pathOf = (key: string) => {
    const p = resolve(base, key);
    if (!p.startsWith(base + sep)) throw new Error("storage key escapes the root");
    return p;
  };
  return {
    async put(key, body) {
      const p = pathOf(key);
      await mkdir(dirname(p), { recursive: true });
      // Write then rename, so a reader never sees a half-written file.
      const tmp = `${p}.${process.pid}.tmp`;
      await writeFile(tmp, body);
      await rename(tmp, p);
    },
    async putFile(key, path) {
      const p = pathOf(key);
      await mkdir(dirname(p), { recursive: true });
      const tmp = `${p}.${process.pid}.tmp`;
      await copyFile(path, tmp);
      // As `put` leaves a file, whatever mode the source had (an export's archive is private
      // while it is written, in the process's temporary directory).
      await chmod(tmp, 0o644);
      await rename(tmp, p);
    },
    async head(key) {
      try {
        return { size: (await stat(pathOf(key))).size };
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw err;
      }
    },
    async get(key, range) {
      const p = pathOf(key);
      try {
        const s = await stat(p);
        return {
          // The file as Bun reads it: `range` is inclusive, a slice ends before its end.
          body: (range ? Bun.file(p).slice(range.start, range.end + 1) : Bun.file(p)).stream(),
          size: range ? range.end - range.start + 1 : s.size,
        };
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw err;
      }
    },
    async delete(key) {
      await rm(pathOf(key), { force: true });
    },
    async list(prefix) {
      if (!prefix.endsWith("/")) throw new Error("list: the prefix must end with /");
      const dir = pathOf(prefix.slice(0, -1));
      let entries;
      try {
        entries = await readdir(dir, { recursive: true, withFileTypes: true });
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
        throw err;
      }
      const out: { key: string; size: number }[] = [];
      for (const e of entries) {
        // .tmp: a write in progress, renamed into place when complete.
        if (!e.isFile() || e.name.endsWith(".tmp")) continue;
        const p = join(e.parentPath, e.name);
        out.push({ key: relative(base, p).split(sep).join("/"), size: (await stat(p)).size });
      }
      return out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    },
  };
}

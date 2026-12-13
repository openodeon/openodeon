/**
 * The photographs of a data set as files of the package (`assets/<event slug>/`): where each one
 * is, and, run as a command, the files themselves. `node src/pictures.ts` fetches from Unsplash
 * every photograph of `pictures` that has no file yet, cut to its shape around the faces, removes
 * the files no data set names, and writes each festival's `CREDITS.md`. Run it after adding or
 * changing a photograph, and commit what it wrote. It also makes the loop of a festival whose
 * home opens on a video (`Dataset.hero.video`): footage fetched from Pexels and cut with ffmpeg.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { Dataset, DFontFile, DPicture, DVideo } from "./types.ts";

const ASSETS = join(import.meta.dirname, "../assets");

/**
 * The file of the photograph of `key` in the festival `slug`: named after both, so a changed
 * photograph is another file.
 */
export function pictureFile(slug: string, key: string, picture: DPicture): string {
  const token = /photo-(\d+)/.exec(picture.photo)?.[1] ?? picture.page.slice(-11);
  return join(ASSETS, slug, `${key.replace(":", "-")}.${token}.webp`);
}

/**
 * The file of a festival's loop, the silent video of its home's opening: named after the footage
 * it is cut from, so other footage is another file.
 */
export function loopFile(slug: string, video: DVideo): string {
  const token = createHash("sha256").update(video.file).digest("hex").slice(0, 10);
  return join(ASSETS, slug, `loop.${token}.mp4`);
}

/** A festival's own font file, which is committed with its licence's text beside it. */
export function fontFile(slug: string, font: DFontFile): string {
  return join(ASSETS, slug, font.file);
}

/** Seconds of the fade from the end of a loop to its start. */
const LOOP_FADE = 1;

/**
 * Makes a loop of footage with ffmpeg: 1280 × 720, H.264 without sound, its last second faded
 * into its first, so the file plays round without a cut.
 */
async function makeLoop(video: DVideo, out: string) {
  const res = await fetch(video.file, {
    headers: { "user-agent": "Mozilla/5.0" },
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) throw new Error(`${video.file}: ${res.status}`);
  const source = `${out}.source`;
  writeFileSync(source, new Uint8Array(await res.arrayBuffer()));
  try {
    const probe = spawnSync(
      "ffprobe",
      ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", source],
      { encoding: "utf8" },
    );
    if (probe.error) throw new Error(`a loop needs ffmpeg: ${probe.error.message}`);
    const length = Number(probe.stdout);
    if (!(length > 3 * LOOP_FADE)) throw new Error(`${video.file}: too short for a loop`);
    const shape = "scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720,fps=25";
    // The footage from its first second on, its end faded into that first second: the last frame
    // is the one before the first.
    const filter =
      `[0:v]${shape},split[a][b];` +
      `[a]trim=start=${LOOP_FADE},setpts=PTS-STARTPTS[main];` +
      `[b]trim=end=${LOOP_FADE},setpts=PTS-STARTPTS[head];` +
      `[main][head]xfade=transition=fade:duration=${LOOP_FADE}:offset=${length - 2 * LOOP_FADE},format=yuv420p[out]`;
    const run = spawnSync(
      "ffmpeg",
      [
        "-y",
        "-loglevel",
        "error",
        "-i",
        source,
        "-filter_complex",
        filter,
        "-map",
        "[out]",
        "-an",
        "-c:v",
        "libx264",
        "-preset",
        "slow",
        "-crf",
        "27",
        "-movflags",
        "+faststart",
        "-brand",
        "mp42",
        out,
      ],
      { encoding: "utf8" },
    );
    if (run.status !== 0) throw new Error(`ffmpeg: ${run.stderr}`);
  } finally {
    rmSync(source, { force: true });
  }
}

/** The width and height a photograph is cut to, by what it is of. */
function shape(key: string): [number, number] {
  if (key.startsWith("place:")) return [1200, 900];
  if (/^(participant|activity):/.test(key) || key === "cover") return [1000, 1000];
  return [1400, 735];
}

async function main() {
  const { default: sharp } = await import("sharp");
  const { DATASETS } = await import("./datasets/index.ts");
  for (const dataset of Object.values(DATASETS)) {
    const d: Dataset = dataset();
    const pictures = Object.entries(d.pictures ?? {});
    if (!pictures.length) continue;
    const dir = join(ASSETS, d.event.slug);
    mkdirSync(dir, { recursive: true });
    const wanted = new Set<string>(["CREDITS.md"]);
    let fetched = 0;
    for (const [key, p] of pictures) {
      const file = pictureFile(d.event.slug, key, p);
      wanted.add(file.slice(dir.length + 1));
      if (existsSync(file)) continue;
      const [width, height] = shape(key);
      const url = `https://images.unsplash.com/${p.photo}?w=${width}&h=${height}&fit=crop&crop=faces&q=90&fm=jpg`;
      const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
      if (!res.ok) throw new Error(`${key}: ${url}: ${res.status}`);
      const bytes = await sharp(new Uint8Array(await res.arrayBuffer()))
        .resize(width, height, { fit: "cover" })
        .webp({ quality: 76 })
        .toBuffer();
      writeFileSync(file, bytes);
      fetched++;
    }
    const video = d.hero.video;
    let loopName: string | undefined;
    if (video) {
      const file = loopFile(d.event.slug, video);
      loopName = file.slice(dir.length + 1);
      wanted.add(loopName);
      if (!existsSync(file)) {
        await makeLoop(video, file);
        fetched++;
      }
    }
    // A font file is not fetched: it is committed, with the text of its licence.
    const fonts = Object.values(d.look.fontFiles ?? {});
    for (const font of fonts) {
      for (const name of [font.file, font.licence]) {
        if (!existsSync(join(dir, name))) throw new Error(`${d.event.slug}: no ${name}`);
        wanted.add(name);
      }
    }
    let removed = 0;
    for (const name of readdirSync(dir)) {
      if (wanted.has(name)) continue;
      rmSync(join(dir, name));
      removed++;
    }
    const rows = pictures
      .map(([key, p]) => {
        const name = pictureFile(d.event.slug, key, p).slice(dir.length + 1);
        return `| \`${name}\` | ${p.by} | https://unsplash.com/photos/${p.page} |`;
      })
      .sort();
    writeFileSync(
      join(dir, "CREDITS.md"),
      `# Photographs of ${d.event.slug}\n\n` +
        `Each file is a photograph published on Unsplash under the Unsplash License (https://unsplash.com/license), cut and resized. They are not under this repository's licence. This file is written by \`src/pictures.ts\`.\n\n` +
        `| File | Photographer | Source |\n|---|---|---|\n${rows.join("\n")}\n` +
        (loopName
          ? `\n\`${loopName}\` is footage published on Pexels under the Pexels License (https://www.pexels.com/license/), cut, resized and without its sound: https://www.pexels.com/video/${video!.page}/\n`
          : "") +
        fonts
          .map(
            (f) =>
              `\n\`${f.file}\` is the font ${f.name}, under the SIL Open Font License 1.1, whose text is \`${f.licence}\`: ${f.source}\n`,
          )
          .join(""),
    );
    process.stdout.write(
      `${d.event.slug}: ${pictures.length} photographs, ${fetched} fetched, ${removed} removed\n`,
    );
  }
}

if (import.meta.main) await main();

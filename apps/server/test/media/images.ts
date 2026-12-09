// Small test images, made with sharp.
import sharp, { type Sharp } from "sharp";

const make = async (img: Sharp): Promise<Uint8Array> => new Uint8Array(await img.toBuffer());

/** A two-colour image (left half red, right half blue), so crops and resizes are visible. */
export function canvas(width: number, height: number) {
  const left = sharp({
    create: { width: Math.ceil(width / 2), height, channels: 3, background: "#ff0000" },
  })
    .png()
    .toBuffer();
  return left.then((l) =>
    sharp({
      create: { width, height, channels: 3, background: "#0000ff" },
    }).composite([{ input: l, left: 0, top: 0 }]),
  );
}

export const png = async (w = 800, h = 600) => make((await canvas(w, h)).png());
export const jpeg = async (w = 800, h = 600) => make((await canvas(w, h)).jpeg());
export const webp = async (w = 800, h = 600) => make((await canvas(w, h)).webp());
export const avif = async (w = 64, h = 48) => make((await canvas(w, h)).avif());
export const gif = async (w = 80, h = 60) => make((await canvas(w, h)).gif());

/** A JPEG stored 40x20 with EXIF orientation 6: displayed 20x40. */
export const rotatedJpeg = async () =>
  make((await canvas(400, 200)).jpeg().withMetadata({ orientation: 6 }));

export const svg = (w = 200, h = 100) =>
  new TextEncoder().encode(
    `<?xml version="1.0" encoding="UTF-8"?>\n<!-- logo -->\n<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#00ff00"/><script>alert(1)</script></svg>`,
  );

export const pdf = () =>
  new TextEncoder().encode(
    "%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n",
  );

const box = (type: string, body: Uint8Array) => {
  const out = new Uint8Array(8 + body.length);
  new DataView(out.buffer).setUint32(0, out.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(body, 8);
  return out;
};

/**
 * The head of an ISO BMFF file with `brand` as its major brand, then `size` bytes of payload.
 * Enough for the sniffer and for byte ranges: nothing here decodes video.
 */
export const isoFile = (brand: string, size = 64) => {
  const ftyp = box("ftyp", new TextEncoder().encode(`${brand}\0\0\0\0isomavc1`));
  const out = new Uint8Array(ftyp.length + size);
  out.set(ftyp);
  for (let i = 0; i < size; i++) out[ftyp.length + i] = i % 251;
  return out;
};
export const mp4 = (size?: number) => isoFile("isom", size);

/** The head of an EBML file of a document type: `webm`, or `matroska`. */
export const ebml = (docType: string) =>
  new Uint8Array([
    0x1a,
    0x45,
    0xdf,
    0xa3,
    0x9f,
    0x42,
    0x86,
    0x81,
    0x01,
    0x42,
    0xf7,
    0x81,
    0x01,
    0x42,
    0xf2,
    0x81,
    0x04,
    0x42,
    0xf3,
    0x81,
    0x08,
    0x42,
    0x82,
    0x80 | docType.length,
    ...new TextEncoder().encode(docType),
    0x42,
    0x87,
    0x81,
    0x04,
  ]);

export async function info(bytes: Uint8Array | ArrayBuffer) {
  const m = await sharp(new Uint8Array(bytes)).metadata();
  return { format: m.format, width: m.width, height: m.height, compression: m.compression };
}

/**
 * A tile source's attribution as a map stores it: plain text. Protomaps' metadata
 * writes HTML (`<a href="https://www.openstreetmap.org/copyright">&copy; OpenStreetMap</a>`);
 * every client draws `tiles.attribution` as text, so the `map.tiles` job stores it without tags,
 * entities decoded and spaces collapsed: `© OpenStreetMap`. Empty means none.
 */

const NAMED: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  copy: "©",
  reg: "®",
  trade: "™",
  middot: "·",
  ndash: "–",
  mdash: "—",
};

export function plainAttribution(html: string): string {
  return html
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (whole, name: string) => {
      if (name[0] === "#") {
        const code =
          name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : Number(name.slice(1));
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
      }
      return NAMED[name.toLowerCase()] ?? whole;
    })
    .replace(/\s+/g, " ")
    .trim();
}

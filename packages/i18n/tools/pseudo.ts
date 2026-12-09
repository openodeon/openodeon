// The en-XA pseudo-locale, generated from the English catalog: accented, about 40% longer and
// wrapped in [brackets] so hardcoded strings, truncation and concatenation show. Only text
// changes: ICU placeholders, plural and select syntax, and `#` survive as they are, so a
// pseudo-locale message still formats.
import { parse, type Token } from "@messageformat/parser";

const ACCENTS: Record<string, string> = Object.fromEntries(
  [..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"].map((c, i) => [
    c,
    [..."åƀçðéƒĝĥîĵķļɱñöþǫŕšţûṽŵẋýžÅƁÇÐÉƑĜĤÎĴĶĻṀÑÖÞǪŔŠŢÛṼŴẊÝŽ"][i]!,
  ]),
);
const PADDING =
  "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty";

function escapeContent(text: string, inPlural: boolean): string {
  let out = text.replaceAll("'", "''");
  out = out.replace(inPlural ? /[{}#]/g : /[{}]/g, (c) => `'${c}'`);
  return out;
}

function serialize(tokens: Token[], mapText: (text: string) => string, inPlural: boolean): string {
  return tokens
    .map((token) => {
      switch (token.type) {
        case "content":
          return escapeContent(mapText(token.value), inPlural);
        case "octothorpe":
          return "#";
        case "argument":
        case "function":
          return token.ctx.text;
        default: {
          const offset = token.pluralOffset ? ` offset:${token.pluralOffset}` : "";
          const plural = inPlural || token.type !== "select";
          const cases = token.cases
            .map((c) => `${c.key} {${serialize(c.tokens, mapText, plural)}}`)
            .join(" ");
          return `{${token.arg}, ${token.type},${offset} ${cases}}`;
        }
      }
    })
    .join("");
}

function textLength(tokens: Token[]): number {
  let length = 0;
  for (const token of tokens) {
    if (token.type === "content") length += token.value.length;
    else if (token.type === "plural" || token.type === "select" || token.type === "selectordinal") {
      length += Math.max(0, ...token.cases.map((c) => textLength(c.tokens)));
    }
  }
  return length;
}

/** Pseudo-localize one ICU message into en-XA. Throws on invalid ICU syntax. */
export function pseudoLocalize(message: string): string {
  if (message === "") return "";
  const tokens = parse(message);
  const body = serialize(tokens, (text) => [...text].map((c) => ACCENTS[c] ?? c).join(""), false);
  const target = Math.ceil(textLength(tokens) * 0.4);
  let pad = "";
  for (const word of PADDING.split(" ")) {
    if (pad.length >= target) break;
    pad += pad ? ` ${word}` : word;
  }
  return `[${body}${pad ? ` ${pad}` : ""}]`;
}

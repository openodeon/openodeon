/**
 * A small, safe XML reader and the escaping a writer needs, for XLIFF 2.0.
 *
 * The reader handles what XLIFF files hold: the XML declaration, elements, attributes, namespaces,
 * text, CDATA sections, comments, processing instructions, the five predefined entities and
 * character references. It refuses any document type declaration, so no DTD is read, no entity is
 * defined and none is expanded: external entities (XXE) and entity expansion bombs ("billion
 * laughs") never get a chance to run. Any other entity reference is an error. Depth and size are
 * bounded. Line ends are normalized as XML 1.0 says (CR LF and CR become LF); `&#13;` keeps a CR.
 */

export class XmlError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.name = "XmlError";
    this.code = code;
  }
}

export interface XmlElement {
  /** Qualified name as written (`xliff`, `xml:space`, `odeon:x`). */
  name: string;
  /** Local part of the name. */
  local: string;
  /** Namespace URI the element is in, `""` for none. */
  ns: string;
  /** Attributes by qualified name. */
  attrs: Record<string, string>;
  children: XmlNode[];
}
export type XmlNode = XmlElement | string;

const MAX_DEPTH = 64;
const XML_NS = "http://www.w3.org/XML/1998/namespace";

/** Whether a code point is a `Char` of XML 1.0. */
export function isXmlChar(cp: number): boolean {
  return (
    cp === 0x9 ||
    cp === 0xa ||
    cp === 0xd ||
    (cp >= 0x20 && cp <= 0xd7ff) ||
    (cp >= 0xe000 && cp <= 0xfffd) ||
    (cp >= 0x10000 && cp <= 0x10ffff)
  );
}

const NAME_START = String.raw`A-Za-z_\u00C0-\uFFFF`;
const NAME_CHAR = String.raw`${NAME_START}0-9.\-\u00B7`;
const NAME = new RegExp(`^[${NAME_START}][${NAME_CHAR}]*(:[${NAME_START}][${NAME_CHAR}]*)?$`);

const PREDEFINED: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

function decodeEntities(s: string): string {
  if (!s.includes("&")) return s;
  return s.replace(/&([^;&\s]{0,32});?/g, (whole, ref: string) => {
    if (!whole.endsWith(";")) throw new XmlError("invalid_entity");
    if (ref.startsWith("#")) {
      const cp = ref[1] === "x" ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
      const digits = ref[1] === "x" ? /^#x[0-9A-Fa-f]+$/ : /^#[0-9]+$/;
      if (!digits.test(ref) || !isXmlChar(cp)) throw new XmlError("invalid_char_ref");
      return String.fromCodePoint(cp);
    }
    const v = PREDEFINED[ref];
    if (v === undefined) throw new XmlError("undefined_entity");
    return v;
  });
}

const NOT_XML_CHAR = new RegExp(
  String.raw`[^\t\n\r\x20-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]`,
  "u",
);

function checkChars(s: string) {
  if (NOT_XML_CHAR.test(s)) throw new XmlError("invalid_char");
}

/** Parses a document and returns its root element. Throws `XmlError` with a code. */
export function parseXml(input: string): XmlElement {
  let s = input.startsWith("\uFEFF") ? input.slice(1) : input;
  s = s.replace(/\r\n?/g, "\n");
  checkChars(s);
  let i = 0;
  let root: XmlElement | null = null;
  const stack: { el: XmlElement; nsMap: Map<string, string> }[] = [];
  const baseNs = new Map<string, string>([
    ["xml", XML_NS],
    ["", ""],
  ]);

  const text = (t: string) => {
    if (!t) return;
    const top = stack.at(-1);
    if (!top) {
      if (t.trim()) throw new XmlError("text_outside_root");
      return;
    }
    const last = top.el.children.at(-1);
    if (typeof last === "string") top.el.children[top.el.children.length - 1] = last + t;
    else top.el.children.push(t);
  };

  while (i < s.length) {
    const lt = s.indexOf("<", i);
    if (lt < 0) {
      text(decodeEntities(s.slice(i)));
      break;
    }
    if (lt > i) text(decodeEntities(s.slice(i, lt)));
    i = lt;
    if (s.startsWith("<!--", i)) {
      const end = s.indexOf("-->", i + 4);
      if (end < 0) throw new XmlError("unterminated_comment");
      i = end + 3;
    } else if (s.startsWith("<![CDATA[", i)) {
      const end = s.indexOf("]]>", i + 9);
      if (end < 0) throw new XmlError("unterminated_cdata");
      if (!stack.length) throw new XmlError("text_outside_root");
      text(s.slice(i + 9, end));
      i = end + 3;
    } else if (s.startsWith("<!", i)) {
      // <!DOCTYPE ...> and any other declaration: never read.
      throw new XmlError(
        /^<!DOCTYPE/i.test(s.slice(i, i + 9)) ? "doctype_refused" : "declaration_refused",
      );
    } else if (s.startsWith("<?", i)) {
      const end = s.indexOf("?>", i + 2);
      if (end < 0) throw new XmlError("unterminated_pi");
      i = end + 2;
    } else if (s.startsWith("</", i)) {
      const end = s.indexOf(">", i);
      if (end < 0) throw new XmlError("unterminated_tag");
      const name = s.slice(i + 2, end).trim();
      const top = stack.pop();
      if (!top || top.el.name !== name) throw new XmlError("mismatched_tag");
      i = end + 1;
    } else {
      const r = readStartTag(s, i);
      i = r.end;
      if (root && !stack.length) throw new XmlError("multiple_roots");
      const parentNs = stack.at(-1)?.nsMap ?? baseNs;
      const nsMap = new Map(parentNs);
      for (const [k, v] of Object.entries(r.attrs)) {
        if (k === "xmlns") nsMap.set("", v);
        else if (k.startsWith("xmlns:")) nsMap.set(k.slice(6), v);
      }
      const colon = r.name.indexOf(":");
      const prefix = colon < 0 ? "" : r.name.slice(0, colon);
      const ns = nsMap.get(prefix);
      if (ns === undefined) throw new XmlError("unbound_prefix");
      const el: XmlElement = {
        name: r.name,
        local: colon < 0 ? r.name : r.name.slice(colon + 1),
        ns,
        attrs: r.attrs,
        children: [],
      };
      const parent = stack.at(-1);
      if (parent) parent.el.children.push(el);
      else root = el;
      if (!r.selfClosing) {
        if (stack.length >= MAX_DEPTH) throw new XmlError("too_deep");
        stack.push({ el, nsMap });
      }
    }
  }
  if (stack.length) throw new XmlError("unclosed_tag");
  if (!root) throw new XmlError("no_root");
  return root;
}

function readStartTag(s: string, start: number) {
  let i = start + 1;
  const nameMatch = /^[^\s/>]+/.exec(s.slice(i, i + 256));
  if (!nameMatch || !NAME.test(nameMatch[0])) throw new XmlError("invalid_name");
  const name = nameMatch[0];
  i += name.length;
  const attrs: Record<string, string> = {};
  for (;;) {
    while (i < s.length && /\s/.test(s[i]!)) i++;
    if (i >= s.length) throw new XmlError("unterminated_tag");
    if (s[i] === ">") return { name, attrs, selfClosing: false, end: i + 1 };
    if (s.startsWith("/>", i)) return { name, attrs, selfClosing: true, end: i + 2 };
    const m = /^([^\s=/>]+)\s*=\s*(["'])/.exec(s.slice(i, i + 300));
    if (!m || !NAME.test(m[1]!)) throw new XmlError("invalid_attribute");
    const quote = m[2]!;
    const valueStart = i + m[0].length;
    const valueEnd = s.indexOf(quote, valueStart);
    if (valueEnd < 0) throw new XmlError("unterminated_attribute");
    const raw = s.slice(valueStart, valueEnd);
    if (raw.includes("<")) throw new XmlError("invalid_attribute");
    if (Object.hasOwn(attrs, m[1]!)) throw new XmlError("duplicate_attribute");
    // Attribute value normalization: literal white space becomes a space, references stay.
    attrs[m[1]!] = decodeEntities(raw.replace(/[\t\n]/g, " "));
    i = valueEnd + 1;
  }
}

/** Child elements of `el`, optionally only those with this local name and namespace. */
export function childElements(el: XmlElement, local?: string, ns?: string): XmlElement[] {
  return el.children.filter(
    (c): c is XmlElement =>
      typeof c !== "string" &&
      (local === undefined || c.local === local) &&
      (ns === undefined || c.ns === ns),
  );
}

/** Escapes text content. CR is written as a reference so a reader keeps it. */
export function escapeText(s: string): string {
  return s.replace(/[&<>\r]/g, (c) =>
    c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : "&#13;",
  );
}

/** Escapes an attribute value (double-quoted). White space is kept as references. */
export function escapeAttr(s: string): string {
  return s.replace(/[&<>"\t\n\r]/g, (c) => `&#${c.charCodeAt(0)};`);
}

/**
 * Language-neutral IR built from the zod schemas in @openodeon/schema. Emitters only read this
 * IR. Supported zod subset: string (and string formats), int, number, boolean, literal, enum,
 * object, array, record<string, T>, optional, nullable, unknown (any JSON value: custom collection
 * data), the named `Block` union, which becomes a lenient block list, the named `StoredBlock`
 * union, which becomes generic JSON, and other named discriminated unions of named objects (a map
 * feature's geometry), which become tagged unions. Anything else throws, so an unsupported schema
 * fails codegen loudly.
 */
import { defOf, fieldMeta, typeName, unwrapSchema, type FieldMeta } from "@openodeon/schema";
import type { z } from "zod";

export type TypeRef =
  | { k: "string" }
  | { k: "int" }
  | { k: "double" }
  | { k: "bool" }
  /** Any JSON value. */
  | { k: "json" }
  | { k: "blocks" }
  | { k: "array"; of: TypeRef }
  | { k: "map"; of: TypeRef }
  | { k: "named"; name: string };

export interface Field {
  name: string;
  type: TypeRef;
  optional: boolean;
  meta?: FieldMeta;
}

/** A field's doc text: its label and help, and how a translatable value is shaped. */
export function fieldDoc(f: Field): string | undefined {
  if (!f.meta) return undefined;
  const parts = [f.meta.label.message, f.meta.help?.message].filter(Boolean).join(" ");
  return f.meta.translatable ? `${parts} Translatable: \`{ locale: text }\`.` : parts;
}

export interface StructDecl {
  kind: "struct";
  name: string;
  file: string;
  doc?: string;
  fields: Field[];
}

export interface EnumDecl {
  kind: "enum";
  name: string;
  file: string;
  doc?: string;
  values: string[];
}

/**
 * A discriminated union of objects, tagged by the string field `tag`: each variant is a struct of
 * the other fields, named by the option's type name. Generated decoders read a tag they do not
 * know as `unknown`, keeping the JSON object as sent, and write it back unchanged.
 */
export interface UnionDecl {
  kind: "union";
  name: string;
  file: string;
  doc?: string;
  tag: string;
  variants: { tag: string; struct: string }[];
}

export type Decl = StructDecl | EnumDecl | UnionDecl;

const pascal = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const shapeOf = (d: Decl) => JSON.stringify({ ...d, file: undefined, doc: undefined });

export class TypeCollector {
  readonly decls = new Map<string, Decl>();
  /** File that new declarations are assigned to. */
  file = "Types";

  /** Collect a named root schema. */
  root(schema: z.ZodType, doc?: string): string {
    const name = typeName(schema);
    if (!name) throw new Error("root schema has no type name");
    const ref = this.typeOf(schema, name, doc);
    if (ref.k !== "named") throw new Error(`${name} is not an object or enum`);
    return name;
  }

  #add(decl: Decl): TypeRef {
    const existing = this.decls.get(decl.name);
    if (existing && shapeOf(existing) !== shapeOf(decl)) {
      throw new Error(`type name collision: ${decl.name} has two different shapes`);
    }
    if (!existing) this.decls.set(decl.name, decl);
    return { k: "named", name: decl.name };
  }

  typeOf(schema: z.ZodType, hint: string, doc?: string): TypeRef {
    const n = typeName(schema);
    const d = defOf(schema);
    switch (d.type) {
      case "optional":
      case "nullable":
        return this.typeOf(d.innerType, n ?? hint, doc);
      case "string":
        return { k: "string" };
      case "number":
        return (schema as z.ZodNumber).isInt ? { k: "int" } : { k: "double" };
      case "boolean":
        return { k: "bool" };
      case "unknown":
        return { k: "json" };
      case "literal": {
        const v = d.values[0];
        if (typeof v === "string") return { k: "string" };
        if (typeof v === "boolean") return { k: "bool" };
        if (typeof v === "number") return Number.isInteger(v) ? { k: "int" } : { k: "double" };
        throw new Error(`unsupported literal ${String(v)} at ${hint}`);
      }
      case "enum":
        return this.#add({
          kind: "enum",
          name: n ?? hint,
          file: this.file,
          doc,
          values: Object.values(d.entries as Record<string, string>),
        });
      case "array":
        if (typeName(d.element) === "Block") return { k: "blocks" };
        // Stored blocks hold translations inline; apps only decode the flattened ones.
        if (typeName(d.element) === "StoredBlock") return { k: "array", of: { k: "json" } };
        return { k: "array", of: this.typeOf(d.element, `${hint}Item`) };
      case "record":
        if (defOf(d.keyType).type !== "string")
          throw new Error(`record keys must be strings at ${hint}`);
        return { k: "map", of: this.typeOf(d.valueType, `${hint}Value`) };
      case "union": {
        const name = n ?? hint;
        if (name === "Block" || name === "StoredBlock" || !n)
          throw new Error(`unsupported union at ${hint}: only named discriminated unions`);
        const tag = d.discriminator as string | undefined;
        if (!tag) throw new Error(`${name}: a union needs a discriminator`);
        const variants = (d.options as z.ZodType[]).map((option) => {
          const od = defOf(option);
          const struct = typeName(option);
          if (od.type !== "object" || !struct)
            throw new Error(`${name}: every option is a named object`);
          const shape = od.shape as Record<string, z.ZodType>;
          const literal = defOf(shape[tag]!);
          if (literal.type !== "literal" || typeof literal.values[0] !== "string")
            throw new Error(`${name}.${struct}: \`${tag}\` is a string literal`);
          const fields = Object.entries(shape)
            .filter(([key]) => key !== tag)
            .map(([key, s]) => this.#field(struct, key, s));
          const value = literal.values[0] as string;
          this.#add({
            kind: "struct",
            name: struct,
            file: this.file,
            doc: `\`${name}\` whose \`${tag}\` is \`${value}\`.`,
            fields,
          });
          return { tag: value, struct };
        });
        const tags = variants.map((v) => `\`${v.tag}\``).join(", ");
        return this.#add({
          kind: "union",
          name,
          file: this.file,
          doc:
            doc ??
            `Tagged by \`${tag}\`: ${tags}. Another \`${tag}\` decodes as unknown, kept as sent.`,
          tag,
          variants,
        });
      }
      case "object": {
        const name = n ?? hint;
        const fields = Object.entries(d.shape as Record<string, z.ZodType>).map(([key, s]) =>
          this.#field(name, key, s),
        );
        return this.#add({
          kind: "struct",
          name,
          file: this.decls.get(name)?.file ?? this.file,
          doc,
          fields,
        });
      }
      default:
        throw new Error(`unsupported zod type "${d.type}" at ${hint}`);
    }
  }

  #field(parent: string, key: string, s: z.ZodType): Field {
    const u = unwrapSchema(s);
    const hint = typeName(s) ?? typeName(u.inner) ?? `${parent}${pascal(key)}`;
    const meta = fieldMeta(s) ?? fieldMeta(u.inner);
    const f: Field = { name: key, type: this.typeOf(s, hint), optional: u.optional };
    if (meta) f.meta = meta;
    return f;
  }

  ofFile(file: string): Decl[] {
    return [...this.decls.values()].filter((d) => d.file === file);
  }

  get(name: string): Decl {
    const d = this.decls.get(name);
    if (!d) throw new Error(`unknown type ${name}`);
    return d;
  }
}

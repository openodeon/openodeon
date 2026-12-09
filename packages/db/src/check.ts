/**
 * Static checks on the migration files.
 *
 * Expand/contract: a migration may not drop or rename a table or column, change a column's type,
 * or make an existing column NOT NULL (or add a NOT NULL column without a default to an existing
 * table), unless it declares itself a contract step with a header line `-- contract: NNNN` that
 * names the earlier expand migration. Tables created in the same file are exempt.
 *
 * Not checked here yet: that a contract migration ships at least one minor release after its
 * expand migration. That needs release stamps and is enforced by the release tooling.
 *
 * Tenancy: every table that has an org_id column must ENABLE and FORCE row level security and
 * have at least one policy.
 *
 * The parser is deliberately small: it understands the statement shapes these migrations use,
 * not all of SQL. Function bodies and string literals are skipped.
 */

export interface CheckInput {
  version: number;
  name: string;
  file?: string;
  sql: string;
}

export interface Violation {
  file: string;
  rule:
    | "drop_table"
    | "drop_column"
    | "rename"
    | "alter_type"
    | "set_not_null"
    | "add_not_null_without_default"
    | "bad_contract_header"
    | "rls_not_enabled"
    | "rls_not_forced"
    | "rls_no_policy";
  detail: string;
}

interface TableState {
  file: string;
  hasOrgId: boolean;
  rlsEnabled: boolean;
  rlsForced: boolean;
  policies: Set<string>;
}

const CONTRACT_HEADER = /^--\s*contract:\s*(\S+)\s*$/im;

/** Removes comments, dollar-quoted bodies and string literals, then lowercases. */
function normalize(sqlText: string): string {
  let s = sqlText.replace(/\$([a-z_]*)\$[\s\S]*?\$\1\$/gi, "''");
  s = s.replace(/--[^\n]*/g, " ").replace(/\/\*[\s\S]*?\*\//g, " ");
  s = s.replace(/'(?:[^']|'')*'/g, "''");
  return s.replace(/"/g, "").replace(/\s+/g, " ").toLowerCase();
}

/** Splits on commas that are not inside parentheses. */
function splitTopLevel(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of s) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const tableName = (raw: string) => raw.replace(/^public\./, "");

const CONSTRAINT_WORDS = new Set([
  "constraint",
  "primary",
  "unique",
  "foreign",
  "check",
  "exclude",
  "like",
]);

function contractTarget(
  c: CheckInput,
  versions: Set<number>,
): { ok: boolean; detail?: string } | null {
  const m = CONTRACT_HEADER.exec(c.sql);
  if (!m) return null;
  const target = Number(m[1]);
  if (!/^\d+$/.test(m[1]!) || target >= c.version || !versions.has(target)) {
    return { ok: false, detail: `"-- contract: ${m[1]}" must name an earlier migration` };
  }
  return { ok: true };
}

export function checkMigrations(inputs: CheckInput[]): Violation[] {
  const sorted = [...inputs].sort((a, b) => a.version - b.version);
  const versions = new Set(sorted.map((m) => m.version));
  const tables = new Map<string, TableState>();
  const violations: Violation[] = [];

  for (const m of sorted) {
    const file = m.file ?? `${String(m.version).padStart(4, "0")}_${m.name}.sql`;
    const contract = contractTarget(m, versions);
    if (contract && !contract.ok)
      violations.push({ file, rule: "bad_contract_header", detail: contract.detail! });
    const isContract = contract?.ok === true;
    const createdHere = new Set<string>();
    const breaking = (rule: Violation["rule"], table: string, detail: string) => {
      if (!isContract && !createdHere.has(table)) violations.push({ file, rule, detail });
    };

    for (const raw of normalize(m.sql).split(";")) {
      const stmt = raw.trim();
      if (!stmt) continue;

      let x = /^create (?:unlogged )?table (?:if not exists )?([\w.]+) \((.*)\)/.exec(stmt);
      if (x) {
        const t = tableName(x[1]!);
        createdHere.add(t);
        const columns = splitTopLevel(x[2]!)
          .map((item) => item.split(" ")[0]!)
          .filter((w) => !CONSTRAINT_WORDS.has(w));
        tables.set(t, {
          file,
          hasOrgId: columns.includes("org_id"),
          rlsEnabled: false,
          rlsForced: false,
          policies: new Set(),
        });
        continue;
      }

      x = /^drop table (?:if exists )?(.+?)(?: cascade| restrict)?$/.exec(stmt);
      if (x) {
        for (const name of x[1]!.split(",").map((n) => tableName(n.trim()))) {
          breaking("drop_table", name, `drops table ${name}`);
          tables.delete(name);
        }
        continue;
      }

      x = /^create policy ([\w.]+) on ([\w.]+)/.exec(stmt);
      if (x) {
        tables.get(tableName(x[2]!))?.policies.add(x[1]!);
        continue;
      }

      x = /^drop policy (?:if exists )?([\w.]+) on ([\w.]+)/.exec(stmt);
      if (x) {
        tables.get(tableName(x[2]!))?.policies.delete(x[1]!);
        continue;
      }

      x = /^alter table (?:if exists )?(?:only )?([\w.]+) (.*)$/.exec(stmt);
      if (x) {
        const t = tableName(x[1]!);
        const state = tables.get(t);
        const rest = x[2]!;
        if (rest.startsWith("rename to ")) {
          breaking("rename", t, `renames table ${t}`);
          continue;
        }
        const col = /^rename (?:column )?(?!constraint )(\w+) to (\w+)/.exec(rest);
        if (col) {
          breaking("rename", t, `renames column ${t}.${col[1]}`);
          continue;
        }
        for (const action of splitTopLevel(rest)) {
          let a: RegExpExecArray | null;
          if (
            (a = /^drop (?:column )?(?:if exists )?(\w+)/.exec(action)) &&
            a[1] !== "constraint"
          ) {
            breaking("drop_column", t, `drops column ${t}.${a[1]}`);
          } else if ((a = /^alter (?:column )?(\w+) (?:set data )?type /.exec(action))) {
            breaking("alter_type", t, `changes the type of ${t}.${a[1]}`);
          } else if ((a = /^alter (?:column )?(\w+) set not null/.exec(action))) {
            breaking("set_not_null", t, `makes ${t}.${a[1]} NOT NULL`);
          } else if ((a = /^add (?:column )?(?:if not exists )?(\w+) (.*)$/.exec(action))) {
            if (CONSTRAINT_WORDS.has(a[1]!)) continue;
            const def = a[2]!;
            if (
              /\bnot null\b/.test(def) &&
              !/\bdefault\b/.test(def) &&
              !/\bgenerated\b/.test(def)
            ) {
              breaking(
                "add_not_null_without_default",
                t,
                `adds ${t}.${a[1]} NOT NULL without a default`,
              );
            }
            if (a[1] === "org_id" && state) state.hasOrgId = true;
          } else if (state && action.startsWith("enable row level security"))
            state.rlsEnabled = true;
          else if (state && action.startsWith("disable row level security"))
            state.rlsEnabled = false;
          else if (state && action.startsWith("force row level security")) state.rlsForced = true;
          else if (state && action.startsWith("no force row level security"))
            state.rlsForced = false;
        }
      }
    }
  }

  for (const [name, t] of tables) {
    if (!t.hasOrgId) continue;
    if (!t.rlsEnabled)
      violations.push({ file: t.file, rule: "rls_not_enabled", detail: `${name} has org_id` });
    if (!t.rlsForced)
      violations.push({ file: t.file, rule: "rls_not_forced", detail: `${name} has org_id` });
    if (t.policies.size === 0)
      violations.push({ file: t.file, rule: "rls_no_policy", detail: `${name} has org_id` });
  }
  return violations;
}

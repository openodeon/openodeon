// `odeon doctor`'s `postgres` check for an external database (ODEON_PG_HOST).
import type { Install } from "../install.ts";
import { POSTGRES_MAJOR, type Check } from "./doctor.ts";

const FACTS_SQL = `SELECT json_build_object(
  'major', current_setting('server_version_num')::int / 10000,
  'superuser', r.rolsuper,
  'bypassrls', r.rolbypassrls,
  'createrole', r.rolcreaterole,
  'createdb', r.rolcreatedb,
  'ownsDatabase', pg_catalog.pg_get_userbyid(d.datdba) = current_user,
  'ssl', coalesce((SELECT ssl FROM pg_catalog.pg_stat_ssl WHERE pid = pg_backend_pid()), false),
  'unaccent', EXISTS (SELECT 1 FROM pg_catalog.pg_available_extensions WHERE name = 'unaccent'))
FROM pg_catalog.pg_roles r, pg_catalog.pg_database d
WHERE r.rolname = current_user AND d.datname = current_database()`;

interface Facts {
  major: number;
  superuser: boolean;
  bypassrls: boolean;
  createrole: boolean;
  createdb: boolean;
  ownsDatabase: boolean;
  ssl: boolean;
  unaccent: boolean;
}

/**
 * Fails when the database does not answer, is not Postgres 17, the owner cannot create the
 * server's role (CREATEROLE) or the database lacks `unaccent`. Warns when the owner does not own
 * the database or cannot create databases (`restore --force` drops and recreates it), and when a
 * `postgres` container of the install runs although nothing uses it.
 */
export async function externalPostgresCheck(inst: Install, up: boolean): Promise<Check> {
  const name = "postgres";
  let where: string;
  try {
    const db = inst.externalDb!;
    where = `${db.host}:${db.port}`;
  } catch (err) {
    return { name, status: "fail", detail: (err as Error).message };
  }
  if (!up) {
    const p = await inst.externalProbe().catch((err: Error) => ({ error: err.message }));
    return {
      name,
      status: "fail",
      detail: `the external database ${where} does not answer: ${p.error}`,
    };
  }
  let f: Facts;
  try {
    f = JSON.parse(await inst.psql(FACTS_SQL)) as Facts;
  } catch (err) {
    return { name, status: "fail", detail: (err as Error).message.split("\n")[0]! };
  }
  const fails: string[] = [];
  const warns: string[] = [];
  if (f.major !== POSTGRES_MAJOR) fails.push(`Postgres ${f.major}, expected ${POSTGRES_MAJOR}`);
  if (!f.superuser && !f.createrole)
    fails.push(`${inst.owner} lacks CREATEROLE: the migrate step cannot create the server's role`);
  if (!f.unaccent) fails.push("the unaccent extension is not available");
  if (!f.ownsDatabase)
    warns.push(
      `${inst.owner} does not own ${inst.database}: \`odeon restore --force\` cannot drop it`,
    );
  if (!f.superuser && !f.createdb)
    warns.push(
      `${inst.owner} lacks CREATEDB: \`odeon restore --force\` cannot recreate the database`,
    );
  const c = await inst.container("postgres").catch(() => undefined);
  if (c?.State === "running")
    warns.push(
      "the install's postgres container runs, unused: stop it (`docker compose stop postgres`)",
    );
  const owner = f.superuser
    ? "a superuser"
    : f.bypassrls
      ? "not a superuser, BYPASSRLS"
      : "not a superuser: subject to row-level security, backups read through temporary policies";
  const facts = `external Postgres ${f.major} at ${where}${f.ssl ? " over TLS" : " without TLS"}, owner ${inst.owner} (${owner})`;
  if (fails.length) return { name, status: "fail", detail: `${fails.join("; ")} (${facts})` };
  if (warns.length) return { name, status: "warn", detail: `${facts}; ${warns.join("; ")}` };
  return { name, status: "ok", detail: facts };
}

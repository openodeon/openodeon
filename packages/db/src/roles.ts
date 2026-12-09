import pg from "pg";

export interface AppRoleOptions {
  /** Login role the server connects as. */
  user: string;
  password: string;
}

const IDENT = /^[a-z_][a-z0-9_]{0,62}$/;

/**
 * Role changes from two installs on one cluster (or parallel test databases) can collide on the same
 * pg_authid row: "tuple concurrently updated". The statements are idempotent, so try again.
 */
async function retryConcurrent<T>(fn: () => Promise<T>, attempts = 12): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (err) {
      const e = err as { code?: string; message?: string };
      if (i >= attempts || e.code !== "XX000" || !/concurrently updated/.test(e.message ?? "")) {
        throw err;
      }
      // Jitter, so runners that collided once do not collide again in step.
      await new Promise((r) => setTimeout(r, 20 * i + Math.random() * 40));
    }
  }
}

/**
 * Creates or updates the server's login role. Run as the owner role, after migrate (which creates
 * the odeon_app group role this joins).
 *
 * The role can log in, inherits odeon_app's data privileges and nothing else: no superuser, no
 * BYPASSRLS, owns no tables. CONNECT on the database is revoked from PUBLIC and granted to this
 * role, so login roles of other installs on the same cluster cannot connect here.
 */
export async function ensureAppRole(ownerUrl: string, o: AppRoleOptions): Promise<void> {
  if (!IDENT.test(o.user)) throw new Error(`app role name must match ${IDENT}`);
  const c = new pg.Client({ connectionString: ownerUrl });
  await c.connect();
  try {
    const pw = c.escapeLiteral(o.password);
    const attrs = `LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE INHERIT PASSWORD ${pw}`;
    try {
      await c.query(`CREATE ROLE ${o.user} ${attrs}`);
    } catch (err) {
      // Exists already (roles are per cluster), or another runner created it just now.
      if (!["42710", "23505"].includes((err as { code?: string }).code ?? "")) throw err;
      // Since Postgres 16 only a role that has SUPERUSER (BYPASSRLS, CREATEDB) may name that
      // attribute in ALTER ROLE, even to leave it off. An owner without them (a managed Postgres)
      // names only what it may, then checks that the others are off.
      const me = (
        await c.query<{ rolsuper: boolean; rolbypassrls: boolean; rolcreatedb: boolean }>(
          "SELECT rolsuper, rolbypassrls, rolcreatedb FROM pg_roles WHERE rolname = current_user",
        )
      ).rows[0]!;
      const alter = [
        "LOGIN",
        me.rolsuper ? "NOSUPERUSER" : "",
        me.rolsuper || me.rolbypassrls ? "NOBYPASSRLS" : "",
        me.rolsuper || me.rolcreatedb ? "NOCREATEDB" : "",
        `NOCREATEROLE INHERIT PASSWORD ${pw}`,
      ].filter(Boolean);
      await retryConcurrent(() => c.query(`ALTER ROLE ${o.user} ${alter.join(" ")}`));
      const r = (
        await c.query<{ bad: boolean }>(
          "SELECT rolsuper OR rolbypassrls OR rolcreatedb AS bad FROM pg_roles WHERE rolname = $1",
          [o.user],
        )
      ).rows[0]!;
      if (r.bad) {
        throw new Error(
          `role ${o.user} has SUPERUSER, BYPASSRLS or CREATEDB, which this owner cannot take away`,
        );
      }
    }
    await retryConcurrent(() => c.query(`GRANT odeon_app TO ${o.user}`));
    const db = (await c.query<{ d: string }>("SELECT current_database() AS d")).rows[0]!.d;
    const dbIdent = c.escapeIdentifier(db);
    // Granting to a role updates shared catalogs, so two runners on one cluster can collide here too.
    await retryConcurrent(() => c.query(`REVOKE CONNECT ON DATABASE ${dbIdent} FROM PUBLIC`));
    await retryConcurrent(() => c.query(`GRANT CONNECT ON DATABASE ${dbIdent} TO ${o.user}`));
  } finally {
    await c.end();
  }
}

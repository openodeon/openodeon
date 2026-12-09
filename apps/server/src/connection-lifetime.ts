/**
 * How long a Postgres connection is kept before a fresh one replaces it. Managed databases cut a
 * connection after a maximum age (24 hours on PlanetScale); one replaced earlier is closed while
 * idle, so nothing fails. The age is drawn between 12 and 18 hours each time it is asked for, so a
 * process's pools, its listener and the replicas beside it do not all reconnect at once.
 */
const MIN_SECONDS = 12 * 3600;
const MAX_SECONDS = 18 * 3600;

export function connectionLifetimeSeconds(): number {
  return MIN_SECONDS + Math.floor(Math.random() * (MAX_SECONDS - MIN_SECONDS));
}

/**
 * Where a field of the site's documents is in the translation view's terms (path ids:
 * `title`, `blocks:<block id>:heading`, `navigation:<item id>:link:label`), and which of those
 * paths are outdated in the locale edited: their source changed since they were translated.
 *
 * Each `EditorFieldRow` adds its field's name to the path it is in, so nested rows (a card's
 * heading, a link's label) get theirs; lists add each item's id (`PathPart`). Outside a scope
 * (`OutdatedProvider`) the path is null and nothing is marked.
 *
 * This module stays free of the draft and the engine: the content screens load the widgets too.
 */
import { createContext, useContext, type ReactNode } from "react";

const PathCtx = createContext<string | null>(null);

/** What the translation view knows of the document edited, in the locale edited. */
export interface OutdatedUnits {
  /** The paths whose translation is outdated. */
  paths: ReadonlySet<string>;
  /** The translation view at the document, in the locale edited. */
  link: { to: string; search: Record<string, string> };
}

const OutdatedCtx = createContext<OutdatedUnits | null>(null);

export const joinPath = (prefix: string | null, part: string): string | null =>
  prefix === null ? null : prefix ? `${prefix}:${part}` : part;

/** The path of a field named `name` here, if outdated in the locale edited. */
export function useOutdated(name: string): OutdatedUnits["link"] | null {
  const path = joinPath(useContext(PathCtx), name);
  const units = useContext(OutdatedCtx);
  return path !== null && units?.paths.has(path) ? units.link : null;
}

/** Sets the path below which the children's fields are (an item's id, `footer`). */
export function PathPart({ part, children }: { part: string; children: ReactNode }) {
  const prefix = useContext(PathCtx);
  return <PathCtx.Provider value={joinPath(prefix, part)}>{children}</PathCtx.Provider>;
}

/** The root of a document's paths, with its outdated units (null while unknown). */
export function OutdatedProvider({
  units,
  children,
}: {
  units: OutdatedUnits | null;
  children: ReactNode;
}) {
  return (
    <OutdatedCtx.Provider value={units}>
      <PathCtx.Provider value="">{children}</PathCtx.Provider>
    </OutdatedCtx.Provider>
  );
}

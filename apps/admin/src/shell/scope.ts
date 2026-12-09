/**
 * Names and destinations of the events and editions the shell offers, shared by the event
 * switcher and the command menu so both say the same thing and lead to the same pages.
 */
import { pickText } from "../content/context.tsx";
import { editionPath, type NavItem, type NavParams } from "./nav.ts";

/** An event's own name in the first of `locales` it has. */
export const eventName = (
  e: { name: Record<string, string> },
  locales: (string | undefined)[],
): string =>
  pickText(
    e.name,
    locales.filter((l): l is string => Boolean(l)),
  ) ?? "";

/** An edition's name in the first of `locales` it has. */
export const editionName = (
  e: { name: Record<string, string> },
  locales: (string | undefined)[],
): string =>
  pickText(
    e.name,
    locales.filter((l): l is string => Boolean(l)),
  ) ?? "";

/**
 * Where choosing another edition leads: the same screen of that edition when the screen on show is
 * an edition's, else the edition's overview.
 */
export function editionTarget(
  p: Required<NavParams>,
  current: NavItem | undefined,
  editionId: string,
): string {
  return current?.level === "edition"
    ? current.to({ ...p, edition: editionId })
    : editionPath({ ...p, edition: editionId });
}

/** The page of an event. */
export const eventTarget = (org: string, event: string) => `/o/${org}/e/${event}`;

/**
 * What an app schedule row says under a session's title, part by part, as the apps' rows do
 * (`SessionMeta.line`): its place (where the row shows it), its label when the label is not the
 * title, the names the title leaves out ("with …"), its length, and how many times its first
 * activity is on in the edition. The derivations are the website's (`sessions.tsx`), so both
 * previews read a session alike.
 */
import type { SessionItem } from "@openodeon/schema";
import { listText, sessionTimes, sessionWith } from "../sessions.tsx";
import type { AppContext } from "./contract.ts";
import { appMessages as m } from "./messages.ts";

export function sessionMeta(
  ctx: AppContext,
  s: SessionItem,
  place: string | undefined,
  length?: string,
): string[] {
  const names = sessionWith(ctx, s);
  const times = sessionTimes(ctx, s);
  return [
    ...(place ? [place] : []),
    ...(s.label && s.label !== s.title ? [s.label] : []),
    ...(names.length ? [ctx.t(m.sessionWithNames, { names: listText(ctx, names) })] : []),
    ...(length ? [length] : []),
    ...(times ? [ctx.t(m.sessionTimes, { count: times })] : []),
  ];
}

/**
 * What the role may do on the app screens: `app:write` edits the
 * document, anyone else reads it. A translator without `app:write` reads the app's texts here and
 * translates them in the translation view.
 */
import { useOrg } from "../../auth/session.tsx";
import type { EditAccess } from "../../editor/widgets/context.ts";

export function useAppAccess(): Extract<EditAccess, "edit" | "read"> {
  return useOrg().can("app:write") ? "edit" : "read";
}

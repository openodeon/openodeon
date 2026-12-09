/**
 * What the page editor says to screen readers: a polite
 * live region for what a command did (added, moved, removed), and who may change what.
 */
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { useOrg } from "../auth/session.tsx";
import type { EditAccess } from "./widgets/context.ts";

const Ctx = createContext<(text: string) => void>(() => {});

/** Says `text` politely. The same text twice is said twice. */
export function useAnnounce(): (text: string) => void {
  return useContext(Ctx);
}

export function Announcer({ children }: { children: ReactNode }) {
  const [text, setText] = useState("");
  const flip = useRef(false);
  const say = useCallback((next: string) => {
    // A trailing no-break space toggles, so a repeated message is a change the reader announces.
    flip.current = !flip.current;
    setText(flip.current ? next : `${next} `);
  }, []);
  return (
    <Ctx.Provider value={say}>
      {children}
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {text}
      </div>
    </Ctx.Provider>
  );
}

/**
 * What the role may do in the editor: `site:write`
 * edits everything, `translations:write` alone edits translatable values outside the default
 * locale, anyone else reads.
 */
export function useEditAccess(): EditAccess {
  const { can } = useOrg();
  if (can("site:write")) return "edit";
  if (can("translations:write")) return "translate";
  return "read";
}

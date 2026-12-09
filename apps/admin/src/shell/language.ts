import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect } from "react";
import { auth, type AuthSession } from "../api/auth.ts";
import { sessionQuery } from "../auth/queries.ts";
import { useI18n } from "../i18n/i18n.tsx";

/**
 * The admin language of a signed-in user: the one kept on their account wins over this browser's
 * (unless `?lang=` chose the page's), and choosing one keeps it on the account and in the browser.
 */
export function useAdminLanguage(session: AuthSession | null | undefined) {
  const { locale, setLocale, adoptAccountLocale } = useI18n();
  const qc = useQueryClient();
  const saved = session?.user.adminLocale;
  useEffect(() => adoptAccountLocale(saved), [saved, adoptAccountLocale]);
  const choose = useCallback(
    (l: string) => {
      setLocale(l);
      if (!session) return;
      void auth
        .setAdminLocale(l)
        .then(() => qc.invalidateQueries({ queryKey: sessionQuery.queryKey }))
        // Kept in this browser anyway; the account keeps its previous choice.
        .catch(() => undefined);
    },
    [session, setLocale, qc],
  );
  return { locale, choose };
}

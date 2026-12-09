import { msg } from "@openodeon/i18n";
import { Toaster, TooltipProvider, useToast } from "@openodeon/ui";
import { isCancelledError, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { AuthError, OdeonApiError } from "./api/client.ts";
import { auth } from "./api/auth.ts";
import { errorMessage } from "./i18n/errors.ts";
import { I18nProvider, useT } from "./i18n/i18n.tsx";
import { TranslatedUiStrings } from "./i18n/ui-strings.tsx";
import { createAdminRouter } from "./routes/router.tsx";
import { ThemeProvider } from "./shell/theme.tsx";

function retry(failureCount: number, error: unknown) {
  // Codes are answers, not outages: only retry what may pass on a second try.
  if (error instanceof OdeonApiError || error instanceof AuthError)
    return error.status >= 500 && failureCount < 2;
  return failureCount < 2;
}

export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry, staleTime: 5_000, refetchOnWindowFocus: false },
      mutations: { retry: false },
    },
  });
}

/**
 * Better Auth keeps one active organization per session, shared by every tab. When this tab comes
 * back to the front, make its organization (the one in the URL) active again, so a write never lands
 * in the organization another tab switched to.
 */
function useActiveOrgGuard(router: ReturnType<typeof createAdminRouter>) {
  useEffect(() => {
    const check = async () => {
      if (document.visibilityState !== "visible") return;
      const m = /\/o\/([^/]+)/.exec(window.location.pathname);
      if (!m) return;
      const session = await auth.session().catch(() => null);
      const orgs = await auth.organizations().catch(() => []);
      const org = orgs.find((o) => o.slug === decodeURIComponent(m[1]!));
      if (session && org && session.session.activeOrganizationId !== org.id) {
        await auth.setActive(org.slug).catch(() => undefined);
        await router.invalidate();
      }
    };
    document.addEventListener("visibilitychange", check);
    return () => document.removeEventListener("visibilitychange", check);
  }, [router]);
}

const UNEXPECTED = msg(
  "admin.error.unexpected",
  "Something went wrong. Try again, or reload the page if it keeps happening.",
);

/** Someone leaving or a request given up on, not something that failed. */
function isCancellation(reason: unknown): boolean {
  return (reason instanceof Error && reason.name === "AbortError") || isCancelledError(reason);
}

/**
 * The last resort: an error nothing caught (a handler that threw, a promise nobody awaited) shows
 * as a toast instead of a click that seems to do nothing. Screens report the errors they expect
 * themselves and those never get here, so nothing is said twice.
 */
export function UnhandledErrors() {
  const t = useT();
  const toast = useToast();
  const last = useRef(0);
  useEffect(() => {
    const report = (reason: unknown) => {
      // Only real errors: an `error` event without one is the browser's own notice (a
      // ResizeObserver loop, another origin's script), and the router throws redirects that are
      // not errors either.
      if (!(reason instanceof Error) || isCancellation(reason)) return;
      // One failure often throws several times in a row: one toast says it.
      if (Date.now() - last.current < 2000) return;
      last.current = Date.now();
      const known = reason instanceof OdeonApiError || reason instanceof AuthError;
      toast({ title: known ? errorMessage(t, reason) : t(UNEXPECTED), tone: "danger" });
    };
    const onRejection = (e: PromiseRejectionEvent) => report(e.reason);
    const onError = (e: ErrorEvent) => report(e.error);
    window.addEventListener("unhandledrejection", onRejection);
    window.addEventListener("error", onError);
    return () => {
      window.removeEventListener("unhandledrejection", onRejection);
      window.removeEventListener("error", onError);
    };
  }, [t, toast]);
  return null;
}

export function App() {
  const [queryClient] = useState(createQueryClient);
  const [router] = useState(() => createAdminRouter(queryClient));
  useActiveOrgGuard(router);
  return (
    <ThemeProvider>
      <I18nProvider>
        <TranslatedUiStrings>
          <TooltipProvider>
            <QueryClientProvider client={queryClient}>
              <Toaster>
                <UnhandledErrors />
                <RouterProvider router={router} />
              </Toaster>
            </QueryClientProvider>
          </TooltipProvider>
        </TranslatedUiStrings>
      </I18nProvider>
    </ThemeProvider>
  );
}

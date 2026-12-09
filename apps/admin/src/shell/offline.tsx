/**
 * A slim notice under the top bar while the browser is offline: nothing the person changes can be
 * saved until the connection is back. It does not block the page (what is on screen can still be
 * read) and goes away by itself when the browser is online again.
 */
import { msg } from "@openodeon/i18n";
import { WifiOff } from "lucide-react";
import { useSyncExternalStore } from "react";
import { useT } from "../i18n/i18n.tsx";

const L = {
  offline: msg(
    "admin.shell.offline",
    "You are offline. Changes cannot be saved until the connection is back.",
  ),
};

function subscribe(onChange: () => void) {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

/** Whether the browser says it is online (`navigator.onLine`). */
export function useOnline(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true,
  );
}

export function OfflineNotice() {
  const t = useT();
  const online = useOnline();
  // The live region is always there (empty, it takes no room), so the notice is announced when it
  // appears.
  return (
    <div role="status">
      {online ? null : (
        <p className="flex items-center gap-2 border-b border-warning/40 bg-warning-soft px-3 py-1.5 text-sm text-foreground sm:px-4">
          <WifiOff className="size-4 shrink-0 text-warning" aria-hidden="true" />
          <span>{t(L.offline)}</span>
        </p>
      )}
    </div>
  );
}

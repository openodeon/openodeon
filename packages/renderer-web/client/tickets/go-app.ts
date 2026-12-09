/**
 * openodeon Go's "Save to the app" (`?source=go` on the order page): the link handed to Go, which
 * claims it into the preview it has open, never to the event's app.
 */

/** What opens an installed app on a link, per platform, as `SaveToApp` of an order's page. */
export interface AppAddress {
  ios?: string;
  android?: string;
}

/**
 * openodeon Go's "Save to the app" for the link `{kind}/{token}`: its own scheme on iOS, and on
 * Android an intent pinned to its package that falls back to `page`. Go claims the link into the
 * preview it has open.
 */
export function goApp(kind: "order" | "ticket", token: string, page: string): AppAddress {
  const target = `${kind}/${token}`;
  return {
    ios: `openodeon-go://${target}`,
    android: `intent://${target}#Intent;scheme=openodeon-go;package=com.openodeon.go;S.browser_fallback_url=${encodeURIComponent(page)};end`,
  };
}

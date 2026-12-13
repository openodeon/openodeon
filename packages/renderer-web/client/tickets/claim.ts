/**
 * An app's claim code (CONTRACT.md, In the apps): an event's app, or openodeon Go, opens the
 * checkout at `?source=app#claim={code}` (43 base64url characters it made at random). The fragment
 * never reaches a server, a log or a referrer. The checkout takes it out of the address at once,
 * keeps it in this tab's `sessionStorage` (the in-app browser's tab, which Stripe's return and
 * cancel come back to), and sends it with the hold and with paying (`claimCode`). The app named
 * the code to the server when it opened the checkout, so the order is that install's from its
 * hold, and its tickets are in the app once it is paid; the order page forgets the code then.
 *
 * Beside it, an app with a verified address adds `&email={email}&name={name}` (each URL-encoded):
 * kept for the tab the same way, never logged, and filled into the buyer's form when empty.
 */

const CODE = /^[A-Za-z0-9_-]{43}$/;

/** What of the page's document this reads: its address, its tab's storage and history. */
export interface ClaimPage {
  location: { hash: string; pathname: string; search: string };
  defaultView: {
    sessionStorage: {
      getItem(key: string): string | null;
      setItem(key: string, value: string): void;
      removeItem(key: string): void;
    };
    history: { state: unknown; replaceState(state: unknown, title: string, url: string): void };
  } | null;
}
const key = (eventId: string) => `odeon.claim.${eventId}`;
const prefillKey = (eventId: string) => `odeon.prefill.${eventId}`;

/**
 * Takes `#claim=`, `email=` and `name=` out of the address, keeping them for this tab when an app
 * opened it.
 */
export function takeClaimCode(doc: ClaimPage, eventId: string, fromApp: boolean): void {
  const hash = doc.location.hash;
  if (!/^#(claim|email|name)=/.test(hash)) return;
  const p = new URLSearchParams(hash.slice(1));
  const code = p.get("claim");
  if (fromApp) {
    try {
      const store = doc.defaultView?.sessionStorage;
      if (code && CODE.test(code)) store?.setItem(key(eventId), code);
      const email = p.get("email");
      const name = p.get("name");
      if (email || name) store?.setItem(prefillKey(eventId), JSON.stringify([email, name]));
    } catch {
      // Storage refused: the app's own "Save to the app" is still there.
    }
  }
  doc.defaultView?.history.replaceState(
    doc.defaultView.history.state,
    "",
    doc.location.pathname + doc.location.search,
  );
}

/** The address and name an app gave for the buyer's form, kept for this tab. */
export function prefill(doc: ClaimPage, eventId: string): [string | null, string | null] {
  try {
    const v: unknown = JSON.parse(
      doc.defaultView?.sessionStorage.getItem(prefillKey(eventId)) ?? "0",
    );
    return Array.isArray(v) ? [str(v[0]), str(v[1])] : [null, null];
  } catch {
    return [null, null];
  }
}

const str = (v: unknown) => (typeof v === "string" ? v.slice(0, 200) : null);

/** The code kept for this tab, if any. */
export function claimCode(doc: ClaimPage, eventId: string): string | null {
  try {
    const code = doc.defaultView?.sessionStorage.getItem(key(eventId)) ?? null;
    return code && CODE.test(code) ? code : null;
  } catch {
    return null;
  }
}

/** Forgets the code and the form's address and name: the order is paid, and the app claims it. */
export function forgetClaimCode(doc: ClaimPage, eventId: string): void {
  try {
    doc.defaultView?.sessionStorage.removeItem(key(eventId));
    doc.defaultView?.sessionStorage.removeItem(prefillKey(eventId));
  } catch {
    // Nothing kept.
  }
}

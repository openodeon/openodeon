// Test only, loaded with `node --import` by the local end-to-end stack (stack.ts): lets the
// server's upload from a URL reach the image server the tests run on this machine. The server
// refuses loopback addresses and ports other than 80 and 443, and has no setting to allow them, on
// purpose; this changes the in-process default rules of the test server only. The module is
// loaded by URL, the same instance the server then imports, and is not type-checked with the
// admin.
interface Rules {
  addressAllowed: (ip: string) => boolean;
  portAllowed: (port: number) => boolean;
}
const at = new URL("../../server/src/media/fetch.ts", import.meta.url).href;
const { DEFAULT_FETCH_POLICY } = (await import(at)) as { DEFAULT_FETCH_POLICY: Rules };
DEFAULT_FETCH_POLICY.addressAllowed = () => true;
DEFAULT_FETCH_POLICY.portAllowed = () => true;

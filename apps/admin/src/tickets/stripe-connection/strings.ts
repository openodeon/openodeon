/** The words of the Stripe connection: its steps, the check's problems, and the Stripe App's way. */
import { msg, type MessageDescriptor } from "@openodeon/i18n";
import type { PaymentConnection } from "@openodeon/sdk";

export const SC = {
  title: msg("admin.tickets.accounts.stripe.title", "Stripe connection"),
  intro: msg(
    "admin.tickets.stripe.intro",
    "Three steps in Stripe's dashboard, in {mode} mode, each saved here before the next. You can stop and come back: it picks up where you left off.",
  ),
  modeLive: msg("admin.tickets.accounts.stripe.mode_live", "live"),
  modeTest: msg("admin.tickets.accounts.stripe.mode_test", "test"),
  steps: msg("admin.tickets.stripe.steps", "Connection steps"),
  stepOf: msg("admin.tickets.stripe.step_of", "Step {n} of 3"),
  stepDone: msg("admin.tickets.stripe.step_done", "done"),
  stepCurrent: msg("admin.tickets.stripe.step_current", "current step"),
  copy: msg("admin.tickets.accounts.stripe.copy", "Copy"),
  copied: msg("admin.tickets.accounts.stripe.copied", "Copied"),
  ownersOnly: msg(
    "admin.tickets.accounts.stripe.owners_only",
    "Only the organization's owners and admins can enter or remove the Stripe keys. Ask one of them to do this step.",
  ),
  // Step 1.
  keyTitle: msg("admin.tickets.stripe.key.title", "Create a restricted key"),
  keyBody: msg(
    "admin.tickets.stripe.key.body",
    "In Stripe, open API keys and click Create restricted key. If Stripe asks how the key will be used, choose to set its permissions yourself. Name it openodeon, leave every permission at None except these, then create it and copy it.",
  ),
  keyOpen: msg("admin.tickets.stripe.key.open", "Open API keys in Stripe"),
  keyModeHint: msg(
    "admin.tickets.stripe.key.mode_hint",
    "Check that Stripe shows {mode} mode: a key of this account starts with {prefix}.",
  ),
  keyAuto: msg("admin.tickets.stripe.key.auto", "Let openodeon create the webhook (recommended)"),
  keyAutoHelp: msg(
    "admin.tickets.stripe.key.auto_help",
    "Adds Webhook Endpoints: Write, so the next step is one button. Without it, you create the webhook in Stripe yourself and the key cannot change where Stripe sends events.",
  ),
  permissions: msg("admin.tickets.stripe.key.permissions", "Permissions to set"),
  copyList: msg("admin.tickets.stripe.key.copy_list", "Copy the list"),
  keyField: msg("admin.tickets.accounts.stripe.restricted_key", "Restricted key"),
  keyFieldHelp: msg("admin.tickets.accounts.stripe.restricted_key_help", "Starts with {prefix}."),
  keyBad: msg(
    "admin.tickets.accounts.stripe.key_bad",
    "A restricted key of this account's mode starts with {prefix}.",
  ),
  keySave: msg("admin.tickets.stripe.key.save", "Save and check the key"),
  keySaving: msg("admin.tickets.stripe.key.saving", "Saving and checking…"),
  keyGood: msg(
    "admin.tickets.stripe.key.good",
    "Stripe takes the key, in the right mode, with every permission it needs.",
  ),
  keyStored: msg(
    "admin.tickets.stripe.key.stored",
    "A key ending in {last4} is saved. Paste another to replace it.",
  ),
  keyNext: msg("admin.tickets.stripe.key.next", "Continue"),
  keyRecheck: msg("admin.tickets.stripe.key.recheck", "Check the saved key again"),
  // Step 2.
  hookTitle: msg("admin.tickets.stripe.webhook.title", "Set up the webhook"),
  hookBody: msg(
    "admin.tickets.stripe.webhook.body",
    "Stripe tells openodeon about payments, refunds and disputes through a webhook. Choose how to make it.",
  ),
  hookChoice: msg("admin.tickets.stripe.webhook.choice", "How to make the webhook"),
  autoLabel: msg("admin.tickets.stripe.webhook.auto", "Set it up for me"),
  recommended: msg("admin.tickets.stripe.webhook.recommended", "Recommended"),
  autoHelp: msg(
    "admin.tickets.stripe.webhook.auto_help",
    "openodeon creates the webhook in your Stripe account with the key and keeps its secret. The key needs Webhook Endpoints: Write.",
  ),
  manualLabel: msg("admin.tickets.stripe.webhook.manual", "I'll create it myself"),
  manualHelp: msg(
    "admin.tickets.stripe.webhook.manual_help",
    "You create the webhook in Stripe's dashboard and paste its signing secret here. The key needs no write permission on webhooks.",
  ),
  autoLocal: msg(
    "admin.tickets.stripe.webhook.auto_local",
    "Stripe cannot send to this account's address, {url}: it is on this machine or a private network. Stripe only sends webhooks to public addresses. To test here, choose Testing on this machine.",
  ),
  autoHttpLive: msg(
    "admin.tickets.stripe.webhook.auto_http_live",
    "Stripe will not send live events to this account's address, {url}: a live account's webhook must be a public https address. Serve this install over https, or test on this machine.",
  ),
  localLabel: msg("admin.tickets.stripe.webhook.local", "Testing on this machine"),
  localHelp: msg(
    "admin.tickets.stripe.webhook.local_help",
    "The Stripe CLI receives the events and forwards them to this install. For testing only: the events arrive while the command runs.",
  ),
  local1: msg(
    "admin.tickets.stripe.local.step1",
    "Install the Stripe CLI and log in to this Stripe account (stripe login). Then run this command and leave it running:",
  ),
  localCommand: msg("admin.tickets.stripe.local.command", "Command"),
  local2: msg(
    "admin.tickets.stripe.local.step2",
    "The command prints a webhook signing secret (Your webhook signing secret is whsec_…). Paste it here.",
  ),
  localNote: msg(
    "admin.tickets.stripe.local.note",
    "Stripe lists no webhook endpoint for this address, since the CLI forwards the events. The connection check says so as a note, which is expected here.",
  ),
  autoRun: msg("admin.tickets.stripe.webhook.auto_run", "Set up the webhook"),
  autoRunning: msg("admin.tickets.stripe.webhook.auto_running", "Creating it in Stripe…"),
  noWrite: msg(
    "admin.tickets.stripe.webhook.no_write",
    "The key may not write webhook endpoints. In Stripe, edit the key (… then Edit key), set Webhook Endpoints to Write and save. Or create the webhook yourself.",
  ),
  addedIt: msg("admin.tickets.stripe.webhook.added_it", "I added it, check again"),
  checking: msg("admin.tickets.stripe.webhook.checking", "Checking…"),
  useManual: msg("admin.tickets.stripe.webhook.use_manual", "Create it myself instead"),
  exists: msg(
    "admin.tickets.stripe.webhook.exists",
    "Stripe already has a webhook endpoint ({id}) sending to this address, and Stripe never gives its signing secret to openodeon. Delete it in Stripe (Webhooks), then try again, or create it yourself and paste that endpoint's signing secret.",
  ),
  refused: msg(
    "admin.tickets.stripe.webhook.refused",
    "Stripe refused to send to this account's address. Stripe said: {message}",
  ),
  refusedNoMessage: msg(
    "admin.tickets.stripe.webhook.refused_no_message",
    "Stripe refused to send to this account's address. In live mode it must be a public https address.",
  ),
  manual1: msg(
    "admin.tickets.stripe.manual.step1",
    "In Stripe, open Webhooks and click Create an event destination. Choose Your account, then Snapshot as the payload (not Thin), and your account's default API version.",
  ),
  manualOpen: msg("admin.tickets.stripe.manual.open", "Open Webhooks in Stripe"),
  manual2: msg(
    "admin.tickets.stripe.manual.step2",
    "Select these events. Stripe's search takes them one at a time.",
  ),
  copyEvents: msg("admin.tickets.stripe.manual.copy_events", "Copy all events"),
  manual3: msg(
    "admin.tickets.stripe.manual.step3",
    "Choose Webhook endpoint as the destination, and give it this address.",
  ),
  address: msg("admin.tickets.accounts.stripe.address", "Endpoint address"),
  manual4: msg(
    "admin.tickets.stripe.manual.step4",
    "Once it is created, reveal its signing secret on its page and paste it here.",
  ),
  secretField: msg("admin.tickets.accounts.stripe.webhook_secret", "Webhook signing secret"),
  secretHelp: msg("admin.tickets.stripe.manual.secret_help", "Starts with whsec_."),
  secretBad: msg(
    "admin.tickets.accounts.stripe.secret_bad",
    "A webhook signing secret starts with whsec_.",
  ),
  secretSave: msg("admin.tickets.stripe.manual.save", "Save the signing secret"),
  saving: msg("admin.tickets.stripe.saving", "Saving…"),
  backToKey: msg("admin.tickets.stripe.back_to_key", "Back to the key"),
  // Step 3.
  checkTitle: msg("admin.tickets.stripe.check.title", "Check the connection"),
  checkBody: msg(
    "admin.tickets.accounts.verify.help",
    "Asks Stripe whether it takes the key, what the key may do, and whether the webhook endpoint sends every event. It does not prove the signing secret: only a signed delivery from Stripe does, which this check does not wait for.",
  ),
  checkRun: msg("admin.tickets.accounts.verify.action", "Check the connection"),
  checkRunning: msg("admin.tickets.accounts.verify.running", "Checking with Stripe…"),
  checkOk: msg(
    "admin.tickets.stripe.check.ok",
    "Connected. Stripe takes the key, the key may do what it must, and the webhook sends every event.",
  ),
  checkNext: msg(
    "admin.tickets.stripe.check.next",
    "Next: choose this account in an event's ticket settings (Tickets, then Settings), as its live or test payment account.",
  ),
  checkDone: msg("admin.tickets.stripe.check.done", "Done"),
  backToHook: msg("admin.tickets.stripe.back_to_webhook", "Back to the webhook"),
  unchecked: msg(
    "admin.tickets.accounts.verify.unchecked",
    "Stripe's answers did not tell whether the key may: {permissions}.",
  ),
  found: msg("admin.tickets.accounts.verify.found", "Found: {kind} {id}"),
  endpoint: msg("admin.tickets.accounts.verify.endpoint", "webhook endpoint"),
  destination: msg("admin.tickets.accounts.verify.destination", "event destination"),
  notPublic: msg(
    "admin.tickets.stripe.note.not_public",
    "Stripe lists no webhook endpoint for this account's address, which Stripe cannot reach: on this machine the Stripe CLI forwards the events (stripe listen). Expected while testing here. Payments are only confirmed while the command runs.",
  ),
  writeUnneeded: msg(
    "admin.tickets.stripe.note.write_unneeded",
    "The key may still write webhook endpoints (Webhook Endpoints: Write), which a webhook you made yourself does not need. You can set it back to Read in Stripe.",
  ),
  // Connected.
  key: msg("admin.tickets.stripe.summary.key", "Restricted key"),
  webhook: msg("admin.tickets.stripe.summary.webhook", "Webhook"),
  webhookAuto: msg("admin.tickets.stripe.summary.webhook_auto", "Set up by openodeon ({id})"),
  webhookManual: msg("admin.tickets.stripe.summary.webhook_manual", "Created in Stripe by hand"),
  webhookNone: msg("admin.tickets.stripe.summary.webhook_none", "Not set up"),
  keyNone: msg("admin.tickets.stripe.summary.key_none", "Not set"),
  lastCheck: msg("admin.tickets.stripe.summary.last_check", "Last check"),
  neverChecked: msg("admin.tickets.stripe.summary.never", "Not checked since they were set"),
  passed: msg("admin.tickets.stripe.summary.passed", "Passed"),
  failed: msg("admin.tickets.stripe.summary.failed", "Found problems"),
  replaceKey: msg("admin.tickets.stripe.action.replace_key", "Replace the key"),
  redoHook: msg("admin.tickets.stripe.action.redo_webhook", "Redo the webhook"),
  disconnect: msg("admin.tickets.stripe.action.disconnect", "Disconnect"),
  disconnectTitle: msg("admin.tickets.stripe.disconnect.title", "Disconnect this account?"),
  disconnectBody: msg(
    "admin.tickets.stripe.disconnect.body",
    "The key and the webhook's secret are removed, and a webhook openodeon made is deleted in Stripe. Sales that pay into this account stop until it is connected again.",
  ),
  cancel: msg("admin.app.credentials.cancel", "Cancel"),
  // The install's Stripe App.
  appTitle: msg("admin.tickets.stripe.app.title", "Connect with Stripe"),
  appBody: msg(
    "admin.tickets.stripe.app.body",
    "Stripe asks you to sign in and to install this platform's app on your Stripe account, in {mode} mode, then brings you back here connected. There is no key to copy and no webhook to set up.",
  ),
  appConnect: msg("admin.tickets.stripe.app.connect", "Connect with Stripe"),
  appConnecting: msg("admin.tickets.stripe.app.connecting", "Opening Stripe…"),
  appUseKey: msg("admin.tickets.stripe.app.use_key", "Use a restricted key instead"),
  appBack: msg("admin.tickets.stripe.app.back", "Back to Connect with Stripe"),
  appKeep: msg("admin.tickets.stripe.app.keep", "Keep the current connection"),
  appVia: msg("admin.tickets.stripe.app.via", "Connected with"),
  appViaValue: msg("admin.tickets.stripe.app.via_value", "This platform's app on Stripe"),
  appAccount: msg("admin.tickets.stripe.app.account", "Stripe account"),
  appUnavailable: msg(
    "admin.tickets.stripe.app.unavailable",
    "This install no longer has its Stripe app, so this account takes no payments. Connect it with a restricted key.",
  ),
  appRevoked: msg(
    "admin.tickets.stripe.app.revoked",
    "Stripe no longer gives the app access to this account: it was uninstalled there, or the access lapsed. Connect again.",
  ),
  appCheckOk: msg(
    "admin.tickets.stripe.app.check_ok",
    "Connected. Stripe gives the app the access selling needs.",
  ),
  appDisconnectBody: msg(
    "admin.tickets.stripe.app.disconnect_body",
    "openodeon forgets its access to the Stripe account, and sales that pay into this account stop until it is connected again. To take the app off your Stripe account too, uninstall it in Stripe's dashboard.",
  ),
  returnedConnected: msg("admin.tickets.stripe.app.returned.connected", "Stripe is connected."),
  returnedCancelled: msg(
    "admin.tickets.stripe.app.returned.cancelled",
    "Nothing was installed in Stripe, so the account is not connected.",
  ),
};

/** What a problem of the check means, said to the person. */
export const PROBLEMS: Record<PaymentConnection["problems"][number], MessageDescriptor> = {
  key_invalid: msg(
    "admin.tickets.accounts.problem.key_invalid",
    "Stripe refused the key. Check that it was copied whole and has not been deleted.",
  ),
  mode_mismatch: msg(
    "admin.tickets.accounts.problem.mode_mismatch",
    "The key is of the other mode than this account. Use a {mode} key.",
  ),
  webhook_not_set_up: msg(
    "admin.tickets.accounts.problem.webhook_not_set_up",
    "The webhook is not set up yet.",
  ),
  webhook_missing: msg(
    "admin.tickets.accounts.problem.webhook_missing",
    "No webhook endpoint or event destination in Stripe sends to this account's address.",
  ),
  webhook_url_changed: msg(
    "admin.tickets.accounts.problem.webhook_url_changed",
    "The webhook openodeon made sends to an older address of this install. Redo the webhook.",
  ),
  webhook_disabled: msg(
    "admin.tickets.accounts.problem.webhook_disabled",
    "The webhook endpoint that sends to this account's address is disabled. Enable it in Stripe.",
  ),
  webhook_events_missing: msg(
    "admin.tickets.accounts.problem.webhook_events_missing",
    "The endpoint does not send: {events}. Add them in Stripe.",
  ),
  webhook_thin_payload: msg(
    "admin.tickets.accounts.problem.webhook_thin_payload",
    "The event destination sends thin events, which carry no object. Set it to snapshot payloads.",
  ),
  permission_missing: msg(
    "admin.tickets.accounts.problem.permission_missing",
    "The key may not: {permissions}. Allow it in Stripe.",
  ),
};

/** The problems of the key itself, which step 1 shows. */
export const KEY_PROBLEMS = new Set<string>(["key_invalid", "mode_mismatch", "permission_missing"]);

/**
 * The phones paired with an edition (H5), a tab of check-in, read and written with `checkin:scan`.
 *
 * Pairing asks the device's name, gate, profile and lists, then gives a single-use code one of two
 * ways. Shown: a QR code that openodeon Scan reads, which holds the API's address and a token good
 * for 5 minutes; the dialog counts down, makes a new code on demand, and says when a new device
 * appears in the list (read again every few seconds while the code is shown). Sent: an invite
 * link good for 48 hours, for a person who is not beside the screen; the link shows once, to
 * copy, and the invite stays in a list above the devices, where it is cancelled, until a phone
 * used it or it lapsed. The `names` profile puts holders' names and order codes on the phone, so
 * it is offered only to a role that reads orders, as the server requires.
 *
 * Revoking asks first: the phone's next call is refused and it wipes what it holds.
 */
import { msg } from "@openodeon/i18n";
import type { CheckInProfile } from "@openodeon/schema";
import type { CheckInDevice, CheckInInvite, CheckInPairing } from "@openodeon/sdk";
import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  Dialog,
  EmptyState,
  Field,
  Input,
  Table,
  TBody,
  Td,
  Th,
  THead,
  Tr,
} from "@openodeon/ui";
import { useQuery } from "@tanstack/react-query";
import { Ban, Check, Copy, Pencil, Plus, RefreshCw, Smartphone, X } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { api } from "../api/client.ts";
import { useWrite } from "../api/write.ts";
import { useOrg } from "../auth/session.tsx";
import { useEventCtx } from "../content/context.tsx";
import { ChoicesWidget } from "../forms/widgets/basic.tsx";
import { errorMessage } from "../i18n/errors.ts";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import {
  Loading,
  LoadError,
  PageHeader,
  PrimaryActionButton,
  useDocumentTitle,
} from "../shell/page.tsx";
import { SP } from "../site/publish/share-preview.tsx";
import { CheckInForbidden, CheckInTabs, CI, useListName, useListViews } from "./checkin.tsx";
import { checkInDevicesQuery, checkInInvitesQuery, checkInKeys } from "./queries.ts";
import { Radios } from "./shared.tsx";

const loadQr = () => import("../app/preview/qr-code.tsx");
const QrCode = lazy(loadQr);

export const DV = {
  intro: msg(
    "admin.tickets.checkin.devices.intro",
    "The phones that scan tickets of this edition with openodeon Scan. Pair one by showing it a code from here, or send an invite link to the person who will scan; there is no sign-in on the phone. A paired phone deletes the tickets and scans it holds 7 days after the edition ends, connection or not.",
  ),
  pair: msg("admin.tickets.checkin.devices.pair", "Pair a device"),
  empty: msg(
    "admin.tickets.checkin.devices.empty",
    "No device paired yet. Pair a phone running openodeon Scan to check tickets in at a door.",
  ),
  name: msg("admin.tickets.checkin.devices.name", "Device name"),
  nameHelp: msg(
    "admin.tickets.checkin.devices.name_help",
    "Shown with its scans and in the duplicate report, such as Phone 3.",
  ),
  gate: msg("admin.tickets.checkin.devices.gate", "Gate"),
  gateHelp: msg(
    "admin.tickets.checkin.devices.gate_help",
    "Optional: the door or gate it stands at.",
  ),
  profile: msg("admin.tickets.checkin.devices.profile", "What the phone holds"),
  gateProfile: msg("admin.tickets.checkin.devices.profile.gate", "Gate: no buyer data"),
  gateProfileHelp: msg(
    "admin.tickets.checkin.devices.profile.gate_help",
    "The edition's keys, its ticket types and sessions, the cancelled tickets and the scans of its lists. It checks tickets offline and finds a ticket already used as well, but shows no name and cannot search.",
  ),
  namesProfile: msg("admin.tickets.checkin.devices.profile.names", "Names and search"),
  namesProfileHelp: msg(
    "admin.tickets.checkin.devices.profile.names_help",
    "Also each ticket's holder name and order code for its lists, so it shows names and finds a ticket by name or order code. For the box office or a help desk: a lost phone carries buyers' names.",
  ),
  namesNeedsOrders: msg(
    "admin.tickets.checkin.devices.profile.names_needs_orders",
    "Your role cannot read orders, so it can pair gate devices only.",
  ),
  lists: msg("admin.tickets.checkin.devices.lists", "Lists"),
  listsHelp: msg(
    "admin.tickets.checkin.devices.lists_help",
    "The lists it scans. Leave all unchosen for the lists open from yesterday to a week ahead, as they come.",
  ),
  activeLists: msg("admin.tickets.checkin.devices.active_lists", "Lists open around now"),
  create: msg("admin.tickets.checkin.devices.create", "Show the pairing code"),
  cancel: msg("admin.tickets.cancel", "Cancel"),
  required: msg("admin.form.error.required", "Fill in this field."),
  // The code.
  codeTitle: msg("admin.tickets.checkin.devices.code_title", "Pair {name}"),
  scanIt: msg(
    "admin.tickets.checkin.devices.scan_it",
    "Open openodeon Scan on the phone and scan this code. It works once.",
  ),
  qrLabel: msg("admin.tickets.checkin.devices.qr_label", "Pairing code for openodeon Scan"),
  expiresIn: msg("admin.tickets.checkin.devices.expires_in", "Expires in {time}"),
  expiresAt: msg("admin.tickets.checkin.devices.expires_at", "The code works until {time}."),
  expired: msg(
    "admin.tickets.checkin.devices.expired",
    "This code expired. Make a new one to pair the phone.",
  ),
  newCode: msg("admin.tickets.checkin.devices.new_code", "New code"),
  paired: msg("admin.tickets.checkin.devices.paired", "{name} is paired."),
  done: msg("admin.tickets.checkin.devices.done", "Done"),
  // The invite.
  invite: msg("admin.tickets.checkin.devices.invite", "Send an invite link"),
  inviteTitle: msg("admin.tickets.checkin.devices.invite_title", "Invite link for {name}"),
  inviteSend: msg(
    "admin.tickets.checkin.devices.invite_send",
    "Send this link to the person who will scan. Opened on their phone, it pairs openodeon Scan as {name}. It works once.",
  ),
  inviteLink: msg("admin.tickets.checkin.devices.invite_link", "Invite link"),
  inviteOnce: msg(
    "admin.tickets.checkin.devices.invite_once",
    "The link shows only now, so copy it before closing. Whoever has it can pair one phone: if it reaches the wrong person, cancel the invite in the list of devices.",
  ),
  invites: msg("admin.tickets.checkin.devices.invites", "Invites not used yet"),
  invitesHelp: msg(
    "admin.tickets.checkin.devices.invites_help",
    "Each pairs one phone when its link is opened there. The phone then shows among the devices.",
  ),
  colInviteExpires: msg("admin.tickets.checkin.devices.column.invite_expires", "Works until"),
  cancelInviteOf: msg(
    "admin.tickets.checkin.devices.cancel_invite_of",
    "Cancel the invite for {name}",
  ),
  cancelInviteTitle: msg(
    "admin.tickets.checkin.devices.cancel_invite_title",
    "Cancel the invite for {name}?",
  ),
  cancelInviteBody: msg(
    "admin.tickets.checkin.devices.cancel_invite_body",
    "Its link stops working at once. To invite the person again, make a new link.",
  ),
  cancelInvite: msg("admin.tickets.checkin.devices.cancel_invite", "Cancel the invite"),
  keepInvite: msg("admin.tickets.checkin.devices.keep_invite", "Keep it"),
  inviteCancelled: msg("admin.tickets.checkin.devices.invite_cancelled", "Invite cancelled."),
  // The list.
  colDevice: msg("admin.tickets.checkin.devices.column.device", "Device"),
  colProfile: msg("admin.tickets.checkin.devices.column.profile", "Holds"),
  colLists: msg("admin.tickets.checkin.devices.column.lists", "Lists"),
  colApp: msg("admin.tickets.checkin.devices.column.app", "App"),
  colSeen: msg("admin.tickets.checkin.devices.column.seen", "Last contact"),
  colExpires: msg("admin.tickets.checkin.devices.column.expires", "Wipes itself"),
  gateBadge: msg("admin.tickets.checkin.devices.badge.gate", "Gate"),
  namesBadge: msg("admin.tickets.checkin.devices.badge.names", "Names"),
  revoked: msg("admin.tickets.checkin.devices.revoked", "Revoked"),
  notPaired: msg("admin.tickets.checkin.devices.not_paired", "Not paired yet"),
  seen: msg("admin.tickets.checkin.devices.seen", "Seen {when}"),
  synced: msg("admin.tickets.checkin.devices.synced", "Synced {when}"),
  neverSynced: msg("admin.tickets.checkin.devices.never_synced", "Never synced"),
  queued: msg(
    "admin.tickets.checkin.devices.queued",
    "{count, plural, one {# scan waiting to upload} other {# scans waiting to upload}}",
  ),
  expiresAfterSync: msg(
    "admin.tickets.checkin.devices.expires_after_sync",
    "7 days after its last sync",
  ),
  editOf: msg("admin.tickets.checkin.devices.edit_of", "Edit {name}"),
  revokeOf: msg("admin.tickets.checkin.devices.revoke_of", "Revoke {name}"),
  editTitle: msg("admin.tickets.checkin.devices.edit_title", "Device"),
  editHelp: msg(
    "admin.tickets.checkin.devices.edit_help",
    "The phone follows a change at its next sync. A new profile or new lists start its sync again.",
  ),
  save: msg("admin.tickets.checkin.devices.save", "Save the device"),
  saving: msg("admin.tickets.saving", "Saving…"),
  saved: msg("admin.tickets.checkin.devices.saved", "Device saved."),
  revoke: msg("admin.tickets.checkin.devices.revoke", "Revoke"),
  revokeTitle: msg("admin.tickets.checkin.devices.revoke_title", "Revoke {name}?"),
  revokeBody: msg(
    "admin.tickets.checkin.devices.revoke_body",
    "It stops working at once. At its next contact with the server the phone deletes the tickets and scans it holds; to use it again, pair it again. Its scans stay. A phone that never reconnects still wipes itself when it expires.",
  ),
  revokedDone: msg("admin.tickets.checkin.devices.revoked_done", "Device revoked."),
};

export function CheckInDevicesScreen() {
  const t = useT();
  const { can } = useOrg();
  useDocumentTitle(t(CI.devices));
  if (!can("checkin:scan")) return <CheckInForbidden />;
  return <Devices />;
}

function Devices() {
  const t = useT();
  const f = useFormat();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const listName = useListName();
  const { views } = useListViews();
  // While an invite waits, both lists are read again: the phone that uses it shows by itself.
  const invited = useQuery({
    ...checkInInvitesQuery(org.id, ctx.edition!.id),
    refetchInterval: (query) => (query.state.data?.items.length ? 10_000 : false),
  });
  const invites = invited.data?.items ?? [];
  const q = useQuery({
    ...checkInDevicesQuery(org.id, ctx.edition!.id),
    refetchInterval: invites.length ? 10_000 : false,
  });
  const [pairing, setPairing] = useState(false);
  const [editing, setEditing] = useState<CheckInDevice | null>(null);
  const [revoking, setRevoking] = useState<CheckInDevice | null>(null);
  const [cancelling, setCancelling] = useState<CheckInInvite | null>(null);
  const cancelInvite = useWrite({
    run: (i: CheckInInvite) => api.checkin.cancelPairing(i.id),
    done: t(DV.inviteCancelled),
    invalidates: [
      checkInKeys.invites(org.id, ctx.edition!.id),
      checkInKeys.devices(org.id, ctx.edition!.id),
    ],
  });
  const revoke = useWrite({
    run: (d: CheckInDevice) => api.checkin.revokeDevice(d.id),
    done: t(DV.revokedDone),
    invalidates: [checkInKeys.devices(org.id, ctx.edition!.id)],
  });
  const at = (v: string) => f.dateTime(v, ctx.timeZone);
  const listsText = (ids: string[]) =>
    ids.length
      ? ids
          .map((id) => views.find((v) => v.id === id))
          .map((v) => (v ? listName(v.live) : ""))
          .filter(Boolean)
          .join(", ")
      : t(DV.activeLists);
  const items = q.data?.items ?? [];
  return (
    <>
      <PageHeader
        title={t(CI.title)}
        description={t(DV.intro)}
        primaryAction={
          <PrimaryActionButton onClick={() => setPairing(true)}>
            <Plus aria-hidden="true" />
            <span>{t(DV.pair)}</span>
          </PrimaryActionButton>
        }
      />
      <CheckInTabs current="devices" />
      {invites.length ? (
        <section aria-labelledby="checkin-invites" className="mb-6 flex flex-col gap-2">
          <h2 id="checkin-invites" className="text-base font-semibold">
            {t(DV.invites)}
          </h2>
          <p className="text-sm text-muted-foreground">{t(DV.invitesHelp)}</p>
          <Table>
            <THead>
              <Tr>
                <Th>{t(DV.colDevice)}</Th>
                <Th>{t(DV.colProfile)}</Th>
                <Th>{t(DV.colLists)}</Th>
                <Th>{t(DV.colInviteExpires)}</Th>
                <Th className="w-0" />
              </Tr>
            </THead>
            <TBody>
              {invites.map((i) => (
                <Tr key={i.id}>
                  <Td>
                    <span className="flex flex-col items-start gap-1">
                      <span className="font-medium">{i.name}</span>
                      {i.gate ? (
                        <span className="text-xs text-muted-foreground">{i.gate}</span>
                      ) : null}
                    </span>
                  </Td>
                  <Td>
                    <Badge tone={i.profile === "names" ? "warning" : "neutral"}>
                      {t(i.profile === "names" ? DV.namesBadge : DV.gateBadge)}
                    </Badge>
                  </Td>
                  <Td className="max-w-56 text-sm">{listsText(i.listIds)}</Td>
                  <Td className="text-sm whitespace-nowrap">{at(i.expiresAt)}</Td>
                  <Td>
                    <span className="flex justify-end">
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={t(DV.cancelInviteOf, { name: i.name })}
                        onClick={() => setCancelling(i)}
                      >
                        <X aria-hidden="true" />
                      </Button>
                    </span>
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </section>
      ) : null}
      {q.isLoading ? (
        <Loading shape="table" />
      ) : q.error ? (
        <LoadError error={q.error} retry={() => void q.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState icon={<Smartphone aria-hidden="true" />} title={t(DV.empty)} />
      ) : (
        <Table>
          <THead>
            <Tr>
              <Th>{t(DV.colDevice)}</Th>
              <Th>{t(DV.colProfile)}</Th>
              <Th>{t(DV.colLists)}</Th>
              <Th>{t(DV.colApp)}</Th>
              <Th>{t(DV.colSeen)}</Th>
              <Th>{t(DV.colExpires)}</Th>
              <Th className="w-0" />
            </Tr>
          </THead>
          <TBody>
            {items.map((d) => (
              <Tr key={d.id} className={d.revokedAt ? "text-muted-foreground" : undefined}>
                <Td>
                  <span className="flex flex-col items-start gap-1">
                    <span className="font-medium">{d.name}</span>
                    {d.gate ? (
                      <span className="text-xs text-muted-foreground">{d.gate}</span>
                    ) : null}
                    {d.revokedAt ? (
                      <Badge tone="danger" title={at(d.revokedAt)}>
                        {t(DV.revoked)}
                      </Badge>
                    ) : null}
                  </span>
                </Td>
                <Td>
                  <Badge tone={d.profile === "names" ? "warning" : "neutral"}>
                    {t(d.profile === "names" ? DV.namesBadge : DV.gateBadge)}
                  </Badge>
                </Td>
                <Td className="max-w-56 text-sm">{listsText(d.listIds)}</Td>
                <Td className="text-sm">
                  {d.platform || d.appVersion
                    ? [d.platform, d.appVersion].filter(Boolean).join(" · ")
                    : "—"}
                </Td>
                <Td className="text-sm whitespace-nowrap">
                  <span className="flex flex-col">
                    <span>
                      {d.lastSeenAt
                        ? t(DV.seen, { when: f.relative(d.lastSeenAt) })
                        : t(DV.notPaired)}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {d.lastSyncAt
                        ? t(DV.synced, { when: f.relative(d.lastSyncAt) })
                        : t(DV.neverSynced)}
                    </span>
                    {d.queued ? (
                      <span className="text-xs font-medium text-warning">
                        {t(DV.queued, { count: d.queued })}
                      </span>
                    ) : null}
                  </span>
                </Td>
                <Td className="text-sm whitespace-nowrap">
                  {d.expiresAt ? at(d.expiresAt) : t(DV.expiresAfterSync)}
                </Td>
                <Td>
                  {d.revokedAt ? null : (
                    <span className="flex justify-end gap-1">
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={t(DV.editOf, { name: d.name })}
                        onClick={() => setEditing(d)}
                      >
                        <Pencil aria-hidden="true" />
                      </Button>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={t(DV.revokeOf, { name: d.name })}
                        onClick={() => setRevoking(d)}
                      >
                        <Ban aria-hidden="true" />
                      </Button>
                    </span>
                  )}
                </Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      )}
      {pairing ? <PairDialog onClose={() => setPairing(false)} /> : null}
      {editing ? <DeviceDialog device={editing} onClose={() => setEditing(null)} /> : null}
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(o) => !o && setRevoking(null)}
        title={t(DV.revokeTitle, { name: revoking?.name ?? "" })}
        description={t(DV.revokeBody)}
        confirmLabel={t(DV.revoke)}
        cancelLabel={t(DV.cancel)}
        destructive
        onConfirm={() => (revoking ? revoke.attempt(revoking) : undefined)}
      />
      <ConfirmDialog
        open={cancelling !== null}
        onOpenChange={(o) => !o && setCancelling(null)}
        title={t(DV.cancelInviteTitle, { name: cancelling?.name ?? "" })}
        description={t(DV.cancelInviteBody)}
        confirmLabel={t(DV.cancelInvite)}
        cancelLabel={t(DV.keepInvite)}
        destructive
        onConfirm={() => (cancelling ? cancelInvite.attempt(cancelling) : undefined)}
      />
    </>
  );
}

interface DeviceDraft {
  name: string;
  gate: string;
  profile: CheckInProfile;
  listIds: string[];
}

/** The device's name, gate, profile and lists: the pairing's and the edit's fields. */
function DeviceFields({
  draft,
  set,
  tried,
}: {
  draft: DeviceDraft;
  set: (patch: Partial<DeviceDraft>) => void;
  tried: boolean;
}) {
  const t = useT();
  const { can } = useOrg();
  const listName = useListName();
  const { views } = useListViews();
  const names = can("orders:read");
  return (
    <>
      <Field
        label={t(DV.name)}
        help={t(DV.nameHelp)}
        error={tried && !draft.name.trim() ? t(DV.required) : undefined}
      >
        <Input
          value={draft.name}
          maxLength={100}
          autoFocus
          onChange={(e) => set({ name: e.target.value })}
        />
      </Field>
      <Field label={t(DV.gate)} help={t(DV.gateHelp)}>
        <Input value={draft.gate} maxLength={100} onChange={(e) => set({ gate: e.target.value })} />
      </Field>
      <Radios
        label={t(DV.profile)}
        name="device-profile"
        value={draft.profile}
        onChange={(v) => set({ profile: v })}
        options={[
          { value: "gate", label: t(DV.gateProfile), help: t(DV.gateProfileHelp) },
          {
            value: "names",
            label: t(DV.namesProfile),
            help: names ? t(DV.namesProfileHelp) : t(DV.namesNeedsOrders),
            disabled: !names,
          },
        ]}
      />
      <Field label={t(DV.lists)} help={t(DV.listsHelp)} group>
        <ChoicesWidget
          field={{
            name: "listIds",
            kind: "enum",
            label: { text: t(DV.lists) },
            translatable: false,
            required: false,
            multiple: true,
            options: views.map((v) => ({ value: v.id, label: { text: listName(v.live) } })),
          }}
          value={draft.listIds}
          onChange={(v) => set({ listIds: Array.isArray(v) ? (v as string[]) : [] })}
          disabled={false}
          locale={null}
        />
      </Field>
    </>
  );
}

/** "Pair a device": the device's fields, then its code to show or its invite link to send. */
function PairDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const [draft, setDraft] = useState<DeviceDraft>({
    name: "",
    gate: "",
    profile: "gate",
    listIds: [],
  });
  const [tried, setTried] = useState(false);
  const [code, setCode] = useState<CheckInPairing | null>(null);
  const paired = useRef(false);
  const markPaired = useCallback(() => {
    paired.current = true;
  }, []);
  const make = useWrite({
    // A new code replaces the one shown, which stops working.
    run: (invite: boolean) =>
      api.checkin.createPairing({
        editionId: ctx.edition!.id,
        name: draft.name.trim(),
        ...(draft.gate.trim() ? { gate: draft.gate.trim() } : {}),
        profile: draft.profile,
        ...(draft.listIds.length ? { listIds: draft.listIds } : {}),
        ...(invite ? { invite: true } : code ? { replaces: code.id } : {}),
      }),
    invalidates: [
      checkInKeys.devices(org.id, ctx.edition!.id),
      checkInKeys.invites(org.id, ctx.edition!.id),
    ],
    after: (r) => setCode(r),
    failure: "inline",
  });
  useEffect(() => {
    void loadQr().catch(() => {});
  }, []);
  const start = (invite: boolean) => {
    setTried(true);
    if (draft.name.trim()) make.mutate(invite);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    start(false);
  };
  // Closed before a phone used it, a code that was shown stops working. An invite keeps working:
  // its link is on its way to someone.
  const close = () => {
    if (code && !code.link && !paired.current) {
      void api.checkin.cancelPairing(code.id).catch(() => {});
    }
    onClose();
  };
  const name = draft.name.trim();
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !make.isPending && close()}
      title={code ? t(code.link ? DV.inviteTitle : DV.codeTitle, { name }) : t(DV.pair)}
      size="lg"
    >
      {code?.link ? (
        <InviteLink link={code.link} expiresAt={code.expiresAt} name={name} onClose={close} />
      ) : code ? (
        <PairingCode
          code={code}
          renew={() => make.mutate(false)}
          renewing={make.isPending}
          error={make.error}
          onPaired={markPaired}
          onClose={close}
        />
      ) : (
        <form noValidate onSubmit={submit} className="flex flex-col gap-5">
          <DeviceFields
            draft={draft}
            set={(p) => setDraft((x) => ({ ...x, ...p }))}
            tried={tried}
          />
          {make.error ? <Alert tone="danger">{errorMessage(t, make.error)}</Alert> : null}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={make.isPending}>
              {t(DV.cancel)}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => start(true)}
              disabled={make.isPending}
            >
              {t(DV.invite)}
            </Button>
            <Button type="submit" disabled={make.isPending} aria-busy={make.isPending}>
              {t(DV.create)}
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

/** An invite's link, to copy and send: shown this once. */
function InviteLink({
  link,
  expiresAt,
  name,
  onClose,
}: {
  link: string;
  expiresAt: string;
  name: string;
  onClose: () => void;
}) {
  const t = useT();
  const f = useFormat();
  const ctx = useEventCtx();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // The field is selectable: the person copies it themselves.
    }
  };
  return (
    <div className="flex flex-col gap-4" data-testid="invite-link">
      <p className="text-sm">{t(DV.inviteSend, { name })}</p>
      <Field label={t(DV.inviteLink)}>
        <Input
          readOnly
          value={link}
          className="font-mono text-xs"
          onFocus={(e) => e.currentTarget.select()}
        />
      </Field>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => void copy()}>
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          {copied ? t(SP.copied) : t(SP.copy)}
        </Button>
        <span role="status" className="sr-only">
          {copied ? t(SP.copied) : ""}
        </span>
      </div>
      <p className="text-sm">{t(SP.expires, { when: f.dateTime(expiresAt, ctx.timeZone) })}</p>
      <Alert tone="warning">{t(DV.inviteOnce)}</Alert>
      <div className="flex justify-end">
        <Button onClick={onClose}>{t(DV.done)}</Button>
      </div>
    </div>
  );
}

/** The seconds left until `at`, ticking every second. */
function useSecondsLeft(at: string): number {
  const end = Date.parse(at);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [at]);
  return Math.max(0, Math.ceil((end - now) / 1000));
}

/** The pairing code as a QR code, with its countdown, a new code, and the device once paired. */
function PairingCode({
  code,
  renew,
  renewing,
  error,
  onPaired,
  onClose,
}: {
  code: CheckInPairing;
  renew: () => void;
  renewing: boolean;
  error: Error | null;
  onPaired: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const f = useFormat();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const left = useSecondsLeft(code.expiresAt);
  const expired = left === 0;
  // Read the devices again while the code can be used, to say when the phone paired.
  const devices = useQuery({
    ...checkInDevicesQuery(org.id, ctx.edition!.id),
    refetchInterval: expired ? false : 3000,
  });
  const [known, setKnown] = useState<Set<string> | null>(null);
  if (known === null && devices.data) setKnown(new Set(devices.data.items.map((d) => d.id)));
  const paired = devices.data?.items.find((d) => known !== null && !known.has(d.id));
  const isPaired = paired !== undefined;
  useEffect(() => {
    if (isPaired) onPaired();
  }, [isPaired, onPaired]);
  const mmss = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
  return (
    <div className="flex flex-col items-center gap-4" data-testid="pairing-code">
      {paired ? (
        <div role="status" className="w-full">
          <Alert tone="success">{t(DV.paired, { name: paired.name })}</Alert>
        </div>
      ) : (
        <>
          <p className="text-sm">{t(DV.scanIt)}</p>
          <div
            className={`w-full max-w-72 rounded-md border bg-white p-2 ${expired ? "opacity-30" : ""}`}
          >
            <Suspense fallback={<div className="aspect-square w-full bg-white" />}>
              <QrCode value={code.qr} label={t(DV.qrLabel)} testId="pairing-qr" />
            </Suspense>
          </div>
          {expired ? (
            <div role="status" className="w-full">
              <Alert tone="warning">{t(DV.expired)}</Alert>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground tabular-nums" aria-hidden="true">
              {t(DV.expiresIn, { time: mmss })}
            </p>
          )}
          <p className="sr-only">
            {t(DV.expiresAt, { time: f.time(code.expiresAt, ctx.timeZone) })}
          </p>
        </>
      )}
      {error ? <Alert tone="danger">{errorMessage(t, error)}</Alert> : null}
      <div className="flex w-full flex-wrap justify-end gap-2">
        {paired ? null : (
          <Button
            variant="outline"
            onClick={() => {
              setKnown(devices.data ? new Set(devices.data.items.map((d) => d.id)) : null);
              renew();
            }}
            disabled={renewing}
            aria-busy={renewing}
          >
            <RefreshCw aria-hidden="true" />
            {t(DV.newCode)}
          </Button>
        )}
        <Button onClick={onClose}>{t(DV.done)}</Button>
      </div>
    </div>
  );
}

/** A device's name, gate, profile and lists, changed. */
function DeviceDialog({ device, onClose }: { device: CheckInDevice; onClose: () => void }) {
  const t = useT();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const [draft, setDraft] = useState<DeviceDraft>({
    name: device.name,
    gate: device.gate ?? "",
    profile: device.profile,
    listIds: device.listIds,
  });
  const [tried, setTried] = useState(false);
  const save = useWrite({
    run: () =>
      api.checkin.updateDevice(device.id, {
        name: draft.name.trim(),
        gate: draft.gate.trim() || null,
        profile: draft.profile,
        listIds: draft.listIds,
      }),
    done: t(DV.saved),
    invalidates: [checkInKeys.devices(org.id, ctx.edition!.id)],
    after: onClose,
    failure: "inline",
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (draft.name.trim()) save.mutate();
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !save.isPending && onClose()}
      title={t(DV.editTitle)}
      description={t(DV.editHelp)}
      size="lg"
    >
      <form noValidate onSubmit={submit} className="flex flex-col gap-5">
        <DeviceFields draft={draft} set={(p) => setDraft((x) => ({ ...x, ...p }))} tried={tried} />
        {save.error ? <Alert tone="danger">{errorMessage(t, save.error)}</Alert> : null}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={save.isPending}>
            {t(DV.cancel)}
          </Button>
          <Button type="submit" disabled={save.isPending} aria-busy={save.isPending}>
            {save.isPending ? t(DV.saving) : t(DV.save)}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

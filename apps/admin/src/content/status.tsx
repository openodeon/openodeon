/**
 * Publication state, shown the same way everywhere: draft, published, or scheduled for a time
 * (published with `publishedAt` in the future), and beside it "Cancelled" or "Postponed" for a
 * cancelled (`cancelledAt`) or postponed (`postponedAt`) session, which stays public. Publish and delete ask first. So does deleting a
 * deleted item forever (`PurgeButton`), which every list of deleted items offers.
 */
import { msg } from "@openodeon/i18n";
import {
  Alert,
  Badge,
  Button,
  cn,
  ConfirmDialog,
  Dialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Field,
  Input,
  useToast,
} from "@openodeon/ui";
import { Ban, CalendarClock, ChevronDown, CircleDashed, CircleCheck, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { errorCode } from "../api/client.ts";
import { useWrite } from "../api/write.ts";
import { useOrg } from "../auth/session.tsx";
import { fromZonedInput, toZonedInput } from "../forms/time.ts";
import { errorMessage } from "../i18n/errors.ts";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import type { Resource, ResourceApi } from "./resources.ts";

export const ST = {
  draft: msg("enum.PublicationStatus.draft", "Draft"),
  published: msg("enum.PublicationStatus.published", "Published"),
  scheduled: msg("admin.status.scheduled", "Scheduled for {when}"),
  scheduledShort: msg("admin.status.scheduled_short", "Scheduled"),
  deleted: msg("admin.status.deleted", "Deleted"),
  cancelled: msg("admin.status.cancelled", "Cancelled"),
  postponed: msg("admin.status.postponed", "Postponed"),
  publish: msg("admin.status.publish", "Publish"),
  unpublish: msg("admin.status.unpublish", "Unpublish"),
  schedule: msg("admin.status.schedule", "Schedule"),
  delete: msg("admin.status.delete", "Delete"),
  restore: msg("admin.status.restore", "Restore"),
  cancel: msg("admin.status.cancel", "Cancel"),
  publishTitle: msg("admin.status.publish.title", "Publish “{name}”?"),
  publishBody: msg(
    "admin.status.publish.body",
    "It appears on the website and in the apps at their next update.",
  ),
  unpublishTitle: msg("admin.status.unpublish.title", "Unpublish “{name}”?"),
  unpublishBody: msg(
    "admin.status.unpublish.body",
    "It goes back to draft and disappears from the website and the apps.",
  ),
  deleteTitle: msg("admin.status.delete.title", "Delete “{name}”?"),
  deleteBody: msg(
    "admin.status.delete.body",
    "It disappears from the admin, the website and the apps. You can restore it from the deleted items.",
  ),
  purge: msg("admin.status.purge", "Delete forever"),
  purgeOf: msg("admin.status.purge.of", "Delete forever: {name}"),
  purgeTitle: msg("admin.status.purge.title", "Delete “{name}” forever?"),
  purgeBody: msg(
    "admin.status.purge.body",
    "It is erased with everything it holds, and can never be restored.",
  ),
  purged: msg("admin.status.done.purge", "Deleted forever."),
  deleteUnlinks: msg(
    "admin.status.delete.unlinks",
    "Everything that uses it stops pointing to it, and restoring it does not link them again.",
  ),
  scheduleTitle: msg("admin.status.schedule.title", "Schedule “{name}”"),
  scheduleBody: msg(
    "admin.status.schedule.body",
    "It is published automatically at this time, in the edition's time zone ({zone}).",
  ),
  // Scheduling sets `publishedAt` in the future, and an item is public only once that time has
  // come: one that is public now leaves the website and the apps.
  scheduleOffline: msg(
    "admin.status.schedule.offline",
    "It is published now. Scheduling takes it offline right away: it disappears from the website and the apps until this time.",
  ),
  scheduleOfflineGo: msg("admin.status.schedule.offline_go", "Take offline and schedule"),
  scheduleAt: msg("admin.status.schedule.at", "Publish at"),
  schedulePast: msg("admin.status.schedule.past", "Choose a time in the future."),
  done: {
    publish: msg("admin.status.done.publish", "Published."),
    unpublish: msg("admin.status.done.unpublish", "Back to draft."),
    schedule: msg("admin.status.done.schedule", "Scheduled."),
    delete: msg("admin.status.done.delete", "Deleted."),
    restore: msg("admin.status.done.restore", "Restored."),
  },
  changed: msg(
    "admin.status.changed",
    "This item changed elsewhere. It was reloaded: check it and try again.",
  ),
};

export type PublicationState = "draft" | "published" | "scheduled";

export function publicationState(r: Resource, now = Date.now()): PublicationState {
  if (r.status !== "published") return "draft";
  if (typeof r.publishedAt === "string" && Date.parse(r.publishedAt) > now) return "scheduled";
  return "published";
}

/** The color of each state's dot: the theme's tokens, so both themes keep their contrast. */
export const STATE_DOT: Record<PublicationState | "deleted", string> = {
  published: "bg-success",
  scheduled: "bg-warning",
  draft: "bg-muted-foreground",
  deleted: "bg-destructive",
};

/** A state's small round mark, beside its name (the name says it; the dot is decoration). */
export function StateDot({
  state,
  className,
}: {
  state: PublicationState | "deleted";
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn("inline-block size-2 shrink-0 rounded-full", STATE_DOT[state], className)}
    />
  );
}

/** Whether an item is a cancelled or postponed session. */
export const isCancelled = (item: Resource) =>
  typeof item.cancelledAt === "string" || typeof item.postponedAt === "string";

/**
 * An item's state: a filled badge (`badge`, the default, for an item's header and short lists),
 * or a dot and the state's name in plain text (`dot`, for the rows of a table, where a badge on
 * every row is louder than the names). A cancelled or postponed session has a badge that says so
 * beside it.
 */
export function StatusBadge(props: Parameters<typeof PublicationBadge>[0]) {
  const t = useT();
  if (props.deleted || !isCancelled(props.item)) return <PublicationBadge {...props} />;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <PublicationBadge {...props} />
      <Badge tone="warning">
        <Ban aria-hidden="true" />
        {t(typeof props.item.cancelledAt === "string" ? ST.cancelled : ST.postponed)}
      </Badge>
    </span>
  );
}

function PublicationBadge({
  item,
  deleted,
  timeZone,
  variant = "badge",
}: {
  item: Resource;
  deleted?: boolean;
  timeZone?: string;
  variant?: "badge" | "dot";
}) {
  const t = useT();
  const f = useFormat();
  if (variant === "dot") {
    const s = deleted ? "deleted" : publicationState(item);
    const text =
      s === "deleted"
        ? t(ST.deleted)
        : s === "scheduled"
          ? t(ST.scheduled, { when: f.dateTime(String(item.publishedAt), timeZone) })
          : s === "published"
            ? t(ST.published)
            : t(ST.draft);
    return (
      <span className="inline-flex items-start gap-1.5">
        {/* On the first line's middle, however the text wraps. */}
        <span className="flex h-[1lh] items-center">
          <StateDot state={s} />
        </span>
        <span>{text}</span>
      </span>
    );
  }
  if (deleted) {
    return (
      <Badge tone="danger">
        <Trash2 aria-hidden="true" />
        {t(ST.deleted)}
      </Badge>
    );
  }
  const s = publicationState(item);
  if (s === "scheduled") {
    return (
      <Badge tone="info">
        <CalendarClock aria-hidden="true" />
        {t(ST.scheduled, { when: f.dateTime(String(item.publishedAt), timeZone) })}
      </Badge>
    );
  }
  return s === "published" ? (
    <Badge tone="success">
      <CircleCheck aria-hidden="true" />
      {t(ST.published)}
    </Badge>
  ) : (
    <Badge tone="neutral">
      <CircleDashed aria-hidden="true" />
      {t(ST.draft)}
    </Badge>
  );
}

/**
 * "Delete forever" on a deleted item, for a caller who may empty the trash (`trash:purge`):
 * asks first, erases, then tells. Nothing for anyone else.
 */
export function PurgeButton({
  name,
  purge,
  onDone,
  note,
  title,
  compact,
}: {
  name: string;
  /** Erases the item (the resource's `purge`). */
  purge: () => Promise<unknown>;
  onDone: () => unknown;
  /** What is erased with it, said after the standard text. */
  note?: string;
  /** The question, when "Delete “name” forever?" does not fit what the item is. */
  title?: string;
  /** An icon alone, where a row's actions are icons. */
  compact?: boolean;
}) {
  const t = useT();
  const { can } = useOrg();
  const [open, setOpen] = useState(false);
  const write = useWrite({ run: purge, done: t(ST.purged), after: onDone });
  if (!can("trash:purge")) return null;
  // The dialog waits for the write; its failure is the write's toast.
  const run = () => write.attempt();
  return (
    <>
      {compact ? (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={title ?? t(ST.purgeOf, { name })}
          onClick={() => setOpen(true)}
          className="text-muted-foreground hover:text-destructive"
        >
          <Trash2 aria-hidden="true" />
        </Button>
      ) : (
        <Button
          size="sm"
          variant="ghost"
          className="text-destructive hover:text-destructive"
          onClick={() => setOpen(true)}
          aria-label={t(ST.purgeOf, { name })}
        >
          {t(ST.purge)}
        </Button>
      )}
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={title ?? t(ST.purgeTitle, { name })}
        description={note ? `${t(ST.purgeBody)} ${note}` : t(ST.purgeBody)}
        destructive
        confirmLabel={t(ST.purge)}
        cancelLabel={t(ST.cancel)}
        onConfirm={run}
      />
    </>
  );
}

type Action = "publish" | "unpublish" | "schedule" | "delete" | "restore";

/**
 * Publish, unpublish, schedule, delete and restore for one item, each guarded by the role's
 * permissions, sent with the version read (`If-Match`): a row of buttons, or with `menu` a menu
 * that opens from the item's state, for a screen that keeps them in the shell's top bar.
 */
export function StatusActions({
  item,
  name,
  ops,
  hasStatus,
  deleted,
  canPublish,
  canDelete,
  canRestore,
  referenced,
  timeZone,
  refusal,
  publishBody,
  menu,
  onDone,
}: {
  item: Resource;
  name: string;
  ops: ResourceApi;
  hasStatus: boolean;
  deleted?: boolean;
  canPublish: boolean;
  canDelete: boolean;
  canRestore: boolean;
  /** Other items point to this one (a place, a category, a tag, a participant): deleting unlinks them. */
  referenced?: boolean;
  timeZone: string;
  /** What to say when the server refuses, in place of its code's message (a type still in use). */
  refusal?: (err: unknown) => string | undefined;
  /** What publishing does, where the usual sentence is not true of the item (a form is live at once). */
  publishBody?: string;
  /**
   * Draws the actions as a menu behind one small button that names the item's state, for the
   * shell's top bar (`TopBarActions`). `note` is what the state means for the person's edits,
   * said at the top of the menu. Nothing is drawn for a role with no action when there is no note.
   */
  menu?: { note?: string };
  /** After a change: the new item, or null when it was deleted. `changed` when it moved elsewhere. */
  onDone: (r: Resource | null, action: Action | "changed") => void;
}) {
  const t = useT();
  const toast = useToast();
  const f = useFormat();
  const [confirm, setConfirm] = useState<Action | null>(null);
  const [when, setWhen] = useState("");
  const [whenError, setWhenError] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const scheduleForm = useId();
  const state = publicationState(item);
  const run = async (a: Action) => {
    const opts = { ifMatch: item.updatedAt };
    try {
      let r: Resource | null = null;
      if (a === "publish") r = await ops.publish!(item.id, opts);
      if (a === "unpublish") r = await ops.unpublish!(item.id, opts);
      if (a === "delete") await ops.delete(item.id, opts);
      if (a === "restore") r = await ops.restore(item.id, opts);
      if (a === "schedule") {
        const at = fromZonedInput(when, timeZone);
        if (!at || Date.parse(at) <= Date.now()) {
          setWhenError(true);
          throw new Error("past");
        }
        r = await ops.schedule!(item.id, { publishedAt: at }, opts);
      }
      toast({ title: t(ST.done[a]), tone: "success" });
      onDone(r, a);
    } catch (err) {
      if (err instanceof Error && err.message === "past") throw err;
      if (errorCode(err) === "version_mismatch") {
        toast({ title: t(ST.changed), tone: "danger" });
        onDone(null, "changed");
        return;
      }
      toast({ title: refusal?.(err) ?? errorMessage(t, err), tone: "danger" });
    }
  };
  const askSchedule = () => {
    setWhen(typeof item.publishedAt === "string" ? toZonedInput(item.publishedAt, timeZone) : "");
    setWhenError(false);
    setConfirm("schedule");
  };
  const publishes = hasStatus && canPublish;
  if (deleted) {
    return canRestore ? (
      <Button variant="outline" onClick={() => void run("restore")}>
        {t(ST.restore)}
      </Button>
    ) : null;
  }
  const buttons = (
    <>
      {publishes ? (
        <>
          {state !== "published" ? (
            <Button variant="secondary" onClick={() => setConfirm("publish")}>
              {t(ST.publish)}
            </Button>
          ) : null}
          {state !== "draft" ? (
            <Button variant="outline" onClick={() => setConfirm("unpublish")}>
              {t(ST.unpublish)}
            </Button>
          ) : null}
          <Button variant="outline" onClick={askSchedule}>
            <CalendarClock aria-hidden="true" />
            {t(ST.schedule)}
          </Button>
        </>
      ) : null}
      {canDelete ? (
        <Button variant="ghost" className="text-destructive" onClick={() => setConfirm("delete")}>
          <Trash2 aria-hidden="true" />
          {t(ST.delete)}
        </Button>
      ) : null}
    </>
  );
  const asMenu = !menu ? undefined : !publishes && !canDelete && !menu.note ? null : (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" data-testid="status-menu">
          <StateDot state={state} />
          <span>
            {t(
              state === "scheduled"
                ? ST.scheduledShort
                : state === "published"
                  ? ST.published
                  : ST.draft,
            )}
          </span>
          <ChevronDown aria-hidden="true" className="text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-72">
        {state === "scheduled" ? (
          <p className="px-2 pt-1.5 text-sm font-medium">
            {t(ST.scheduled, { when: f.dateTime(String(item.publishedAt), timeZone) })}
          </p>
        ) : null}
        {menu.note ? (
          <p
            className="px-2 pt-1.5 pb-2 text-[0.8125rem] text-pretty text-muted-foreground"
            data-testid="status-menu-note"
          >
            {menu.note}
          </p>
        ) : null}
        {menu.note && (publishes || canDelete) ? <DropdownMenuSeparator /> : null}
        {publishes && state !== "published" ? (
          <DropdownMenuItem onSelect={() => setConfirm("publish")}>
            <CircleCheck aria-hidden="true" />
            {t(ST.publish)}
          </DropdownMenuItem>
        ) : null}
        {publishes && state !== "draft" ? (
          <DropdownMenuItem onSelect={() => setConfirm("unpublish")}>
            <CircleDashed aria-hidden="true" />
            {t(ST.unpublish)}
          </DropdownMenuItem>
        ) : null}
        {publishes ? (
          <DropdownMenuItem onSelect={askSchedule}>
            <CalendarClock aria-hidden="true" />
            {t(ST.schedule)}
          </DropdownMenuItem>
        ) : null}
        {canDelete ? (
          <DropdownMenuItem
            onSelect={() => setConfirm("delete")}
            className="text-destructive [&_svg]:text-destructive"
          >
            <Trash2 aria-hidden="true" />
            {t(ST.delete)}
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
  return (
    <>
      {asMenu === undefined ? buttons : asMenu}
      <ConfirmDialog
        open={confirm === "publish" || confirm === "unpublish" || confirm === "delete"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={
          confirm === "delete"
            ? t(ST.deleteTitle, { name })
            : confirm === "unpublish"
              ? t(ST.unpublishTitle, { name })
              : t(ST.publishTitle, { name })
        }
        description={
          confirm === "delete"
            ? `${t(ST.deleteBody)}${referenced ? ` ${t(ST.deleteUnlinks)}` : ""}`
            : confirm === "unpublish"
              ? t(ST.unpublishBody)
              : (publishBody ?? t(ST.publishBody))
        }
        confirmLabel={
          confirm === "delete"
            ? t(ST.delete)
            : confirm === "unpublish"
              ? t(ST.unpublish)
              : t(ST.publish)
        }
        cancelLabel={t(ST.cancel)}
        destructive={confirm === "delete"}
        onConfirm={() => confirm && run(confirm)}
      />
      <Dialog
        open={confirm === "schedule"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={t(ST.scheduleTitle, { name })}
        description={t(ST.scheduleBody, { zone: timeZone })}
        footer={
          <>
            <Button variant="outline" disabled={scheduling} onClick={() => setConfirm(null)}>
              {t(ST.cancel)}
            </Button>
            <Button
              type="submit"
              form={scheduleForm}
              variant={state === "published" ? "destructive" : "primary"}
              disabled={!when || scheduling}
              aria-busy={scheduling}
            >
              {t(state === "published" ? ST.scheduleOfflineGo : ST.schedule)}
            </Button>
          </>
        }
      >
        {state === "published" ? <Alert tone="warning">{t(ST.scheduleOffline)}</Alert> : null}
        <form
          id={scheduleForm}
          onSubmit={async (e) => {
            e.preventDefault();
            if (!when || scheduling) return;
            setScheduling(true);
            try {
              await run("schedule");
              setConfirm(null);
            } catch {
              // The time is in the past: the field shows why.
            } finally {
              setScheduling(false);
            }
          }}
        >
          <Field label={t(ST.scheduleAt)} error={whenError ? t(ST.schedulePast) : undefined}>
            <Input
              type="datetime-local"
              required
              autoFocus
              value={when}
              onChange={(e) => {
                setWhen(e.target.value);
                setWhenError(false);
              }}
              className="w-auto self-start"
            />
          </Field>
        </form>
      </Dialog>
    </>
  );
}

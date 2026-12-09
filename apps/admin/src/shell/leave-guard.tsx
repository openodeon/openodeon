/**
 * Asks before leaving a screen that holds unsaved work: in-app navigation with a dialog, reload
 * and close with the browser's own prompt.
 */
import { msg } from "@openodeon/i18n";
import { ConfirmDialog } from "@openodeon/ui";
import { useBlocker } from "@tanstack/react-router";
import { useT } from "../i18n/i18n.tsx";

export const LG = {
  title: msg("admin.leave.title", "Leave without saving?"),
  body: msg("admin.leave.body", "Your changes have not been saved."),
  leave: msg("admin.leave.confirm", "Leave"),
  stay: msg("admin.leave.stay", "Keep editing"),
  discard: msg("admin.leave.discard", "Discard changes"),
};

/** `unsaved` is read when someone leaves, so it may look at state newer than the last render. */
export function LeaveGuard({ unsaved }: { unsaved: () => boolean }) {
  const t = useT();
  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) => current.pathname !== next.pathname && unsaved(),
    enableBeforeUnload: unsaved,
    withResolver: true,
  });
  return (
    <ConfirmDialog
      open={blocker.status === "blocked"}
      onOpenChange={(o) => !o && blocker.reset?.()}
      title={t(LG.title)}
      description={t(LG.body)}
      confirmLabel={t(LG.leave)}
      cancelLabel={t(LG.stay)}
      destructive
      onConfirm={() => blocker.proceed?.()}
    />
  );
}

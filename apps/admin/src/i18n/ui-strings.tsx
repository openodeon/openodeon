import { msg } from "@openodeon/i18n";
import { UiStringsProvider, type UiStrings } from "@openodeon/ui";
import { useMemo, type ReactNode } from "react";
import { useT } from "./i18n.tsx";

const S = {
  close: msg("admin.ui.close", "Close"),
  loading: msg("admin.ui.loading", "Loading…"),
  noResults: msg("admin.ui.no_results", "No results"),
  dragHandle: msg("admin.ui.drag_handle", "Drag to reorder"),
  moveUp: msg("admin.form.move_up", "Move up"),
  moveDown: msg("admin.form.move_down", "Move down"),
  dragInstructions: msg(
    "admin.ui.drag_instructions",
    "To pick up an item, press Space or Enter. Use the arrow keys to move it, Space or Enter to drop it, or Escape to cancel.",
  ),
  dragStart: msg("admin.ui.drag_start", "Picked up the item at position {position} of {total}."),
  dragOver: msg("admin.ui.drag_over", "Moved to position {position} of {total}."),
  dragEnd: msg("admin.ui.drag_end", "Dropped at position {position} of {total}."),
  dragCancel: msg("admin.ui.drag_cancel", "Reordering cancelled."),
};

/** The components' own texts (screen reader labels, announcements), translated. */
export function TranslatedUiStrings({ children }: { children: ReactNode }) {
  const t = useT();
  const strings = useMemo<UiStrings>(
    () => ({
      close: t(S.close),
      loading: t(S.loading),
      noResults: t(S.noResults),
      dragHandle: t(S.dragHandle),
      moveUp: t(S.moveUp),
      moveDown: t(S.moveDown),
      dragInstructions: t(S.dragInstructions),
      dragStart: (position, total) => t(S.dragStart, { position, total }),
      dragOver: (position, total) => t(S.dragOver, { position, total }),
      dragEnd: (position, total) => t(S.dragEnd, { position, total }),
      dragCancel: () => t(S.dragCancel),
    }),
    [t],
  );
  return <UiStringsProvider strings={strings}>{children}</UiStringsProvider>;
}

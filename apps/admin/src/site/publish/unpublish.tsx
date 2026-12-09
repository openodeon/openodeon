/**
 * Taking the website offline: its words and its confirmation, shared by the Versions screen and
 * the page of an event without the website (`shell/products.tsx`). That page is in the first
 * bundle, so this module imports nothing of the site editor.
 */
import { msg } from "@openodeon/i18n";
import { ConfirmDialog } from "@openodeon/ui";
import { useT } from "../../i18n/i18n.tsx";

export const UNPUBLISH = {
  action: msg("admin.site.publish.versions.unpublish", "Take the website offline"),
  title: msg("admin.site.publish.versions.unpublish_title", "Take the website offline?"),
  body: msg(
    "admin.site.publish.versions.unpublish_body",
    "Visitors get a “not published” page instead of the website. Versions and the editor stay as they are: publish or roll back to put it online again.",
  ),
  confirm: msg("admin.site.publish.versions.unpublish_confirm", "Take offline"),
  cancel: msg("admin.site.publish.versions.cancel", "Cancel"),
  done: msg("admin.site.publish.versions.unpublished", "The website is offline."),
};

/** The confirmation before the website goes offline; `onConfirm` makes the call. */
export function UnpublishDialog({
  open,
  onOpenChange,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => Promise<void>;
}) {
  const t = useT();
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t(UNPUBLISH.title)}
      description={t(UNPUBLISH.body)}
      confirmLabel={t(UNPUBLISH.confirm)}
      cancelLabel={t(UNPUBLISH.cancel)}
      destructive
      onConfirm={onConfirm}
    />
  );
}

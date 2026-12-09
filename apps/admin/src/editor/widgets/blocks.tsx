/**
 * The `blocks` widget: a page's blocks in a generic form. They are edited in
 * the page editor, so the form shows how many there are and links there.
 */
import { msg } from "@openodeon/i18n";
import { buttonVariants } from "@openodeon/ui";
import { Link, useParams } from "@tanstack/react-router";
import { LayoutTemplate } from "lucide-react";
import { useT } from "../../i18n/i18n.tsx";
import type { WidgetProps } from "../../forms/widget.ts";

export const BW = {
  count: msg(
    "admin.site.editor.blocks.count",
    "{count, plural, =0 {No blocks yet.} one {# block} other {# blocks}}",
  ),
  open: msg("admin.site.editor.blocks.open", "Edit the blocks in the page editor"),
  later: msg(
    "admin.site.editor.blocks.later",
    "Create the page first, then add its blocks in the page editor.",
  ),
};

/** How many blocks a page holds, children included. */
function count(value: unknown): number {
  if (!Array.isArray(value)) return 0;
  return value.reduce(
    (n: number, b: { children?: unknown[] }) => n + 1 + (b?.children?.length ?? 0),
    0,
  );
}

export function BlocksWidget({ value }: WidgetProps) {
  const t = useT();
  const params = useParams({ strict: false }) as Record<string, string | undefined>;
  const pageId = params.page ?? params.id;
  const scope = params.org && params.event && params.edition;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-md border bg-surface p-3 text-sm">
      <span className="text-muted-foreground">{t(BW.count, { count: count(value) })}</span>
      {pageId && scope && pageId !== "new" ? (
        <Link
          to="/o/$org/e/$event/ed/$edition/site/pages/$page"
          params={{ ...params, page: pageId } as never}
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          <LayoutTemplate aria-hidden="true" />
          {t(BW.open)}
        </Link>
      ) : (
        <span className="text-muted-foreground">{t(BW.later)}</span>
      )}
    </div>
  );
}

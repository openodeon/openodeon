/**
 * The inspector of the page editor: the selected block's form (the block
 * editor's `BlockInspector`); with nothing selected, or the page, the page settings; with the
 * header or the footer, where to edit them.
 */
import { msg } from "@openodeon/i18n";
import { buttonVariants } from "@openodeon/ui";
import { Link, useParams } from "@tanstack/react-router";
import type { RefObject } from "react";
import { useBlockDraft } from "../../editor/blocks.tsx";
import { BlockInspector } from "../../editor/inspector.tsx";
import { useSelection } from "../../editor/state.tsx";
import type { EditAccess } from "../../editor/widgets/context.ts";
import { PathPart } from "../../editor/widgets/translation-path.tsx";
import { useT } from "../../i18n/i18n.tsx";
import { OutdatedScope } from "../shell/outdated.tsx";
import { PageSettings } from "./page-settings.tsx";

const PI = {
  headerTitle: msg("admin.site.editor.inspector.header", "Header"),
  footerTitle: msg("admin.site.editor.inspector.footer", "Footer"),
  regionBody: msg(
    "admin.site.editor.inspector.region_body",
    "The header and the footer are the same on every page. Edit the menu, the header button and the footer on the navigation screen.",
  ),
  openNavigation: msg("admin.site.editor.inspector.open_navigation", "Open the navigation"),
};

export function Inspector({
  pageId,
  access,
  headingRef,
}: {
  pageId: string;
  access: EditAccess;
  headingRef: RefObject<HTMLHeadingElement | null>;
}) {
  const [selection] = useSelection();
  const blockId = selection && "blockId" in selection ? (selection.blockId ?? null) : null;
  const region = selection && "region" in selection ? (selection.region ?? null) : null;
  const block = useBlockDraft(pageId, blockId);
  if (region) return <RegionNote region={region} headingRef={headingRef} />;
  // The page's outdated translations, read once for the page and the locale.
  return (
    <OutdatedScope doc={{ entityType: "page", id: pageId }}>
      {blockId && block ? (
        <PathPart part={`blocks:${block.id}`}>
          <BlockInspector
            key={block.id}
            docId={pageId}
            block={block}
            access={access}
            headingRef={headingRef}
          />
        </PathPart>
      ) : (
        <PageSettings pageId={pageId} access={access} headingRef={headingRef} />
      )}
    </OutdatedScope>
  );
}

function RegionNote({
  region,
  headingRef,
}: {
  region: "header" | "footer";
  headingRef: RefObject<HTMLHeadingElement | null>;
}) {
  const t = useT();
  const params = useParams({ strict: false }) as Record<string, string>;
  return (
    <div className="flex flex-col gap-3">
      <h2 ref={headingRef} tabIndex={-1} className="text-base font-semibold outline-none">
        {t(region === "header" ? PI.headerTitle : PI.footerTitle)}
      </h2>
      <p className="text-sm text-muted-foreground">{t(PI.regionBody)}</p>
      <Link
        to="/o/$org/e/$event/ed/$edition/site/navigation"
        params={params as never}
        className={buttonVariants({ variant: "outline", size: "sm", className: "self-start" })}
      >
        {t(PI.openNavigation)}
      </Link>
    </div>
  );
}

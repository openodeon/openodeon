/**
 * "Insert link" for the markdown widget: writes `[text](destination)` at the
 * cursor, the selected text as the link's text. Destinations that name content are the markdown
 * schemes (`page:<id>`, `participant:<id>`, `place:<id>`, `article:<id>`,
 * `session:<id>`, `activity:<id>`), chosen in the link picker (`link-picker.tsx`); beside them a
 * web address, an email address or a phone number.
 *
 * Which destinations a field is offered: content is named only where the website renders the text
 * (the site screens, and the public content its pages show) and an event is open to search in. A
 * private record (a form's settings) is never on the site, so it gets addresses only. The server
 * checks that a named page or item is a live row of the event in the site's documents
 * (`reference_not_found`); the pickers only list such rows.
 */
import { msg } from "@openodeon/i18n";
import {
  formPrivateEntities,
  LINK_TARGET_ENTITIES,
  type LinkTarget,
  type LinkTargetEntity,
  type LinkTargetKind,
  type Surface,
} from "@openodeon/schema";
import { Button } from "@openodeon/ui";
import { Link2 } from "lucide-react";
import { useContext, useMemo, useState, type RefObject } from "react";
import { useOptionalEventCtx } from "../../content/context.tsx";
import { useT } from "../../i18n/i18n.tsx";
import { useEditorField } from "../../editor/widgets/context.ts";
import { LinkPickerDialog } from "../../editor/widgets/link-picker.tsx";
import { useByContent } from "../../shell/by-content.ts";
import { FormEntity } from "../widget.ts";

export const ML = {
  insert: msg("admin.form.markdown.link.insert", "Insert link"),
  title: msg("admin.form.markdown.link.title", "Insert a link"),
};

/** What a markdown link in this field may lead to. */
export type MarkdownLinkKind = "page" | LinkTargetEntity | "url" | "email" | "phone";

const ADDRESSES: MarkdownLinkKind[] = ["url", "email", "phone"];
const PRIVATE = new Set<string>(formPrivateEntities.map((e) => e.name));
const isEntity = (k: MarkdownLinkKind): k is LinkTargetEntity =>
  (LINK_TARGET_ENTITIES as readonly string[]).includes(k);

/**
 * The kinds of destination offered: pages and items need an event to search in and a text the
 * website renders (not a private record's); addresses are always valid. A text of the app's own
 * (a block of a screen) offers no page: the app does not send people to the website's pages.
 */
export function markdownLinkKinds(o: {
  hasEvent: boolean;
  entityName: string | null;
  surface?: Surface | undefined;
}): MarkdownLinkKind[] {
  if (!o.hasEvent || (o.entityName && PRIVATE.has(o.entityName))) return ADDRESSES;
  const items: MarkdownLinkKind[] = [...LINK_TARGET_ENTITIES, ...ADDRESSES];
  return o.surface === "app" ? items : ["page", ...items];
}

/**
 * The destination written for a target, or null while it names none. A web address without a
 * scheme gets `https://`; a destination with spaces or parentheses is written in angle brackets.
 */
export function markdownDestination(kind: MarkdownLinkKind, value: string): string | null {
  const v = value.trim();
  if (!v) return null;
  let dest: string;
  if (kind === "url") dest = /^(https?:\/\/|\/|#)/i.test(v) ? v : `https://${v}`;
  else if (kind === "email") dest = `mailto:${v}`;
  else if (kind === "phone") dest = `tel:${v.replace(/[\s().-]/g, "")}`;
  else dest = `${kind}:${v}`;
  return /[\s()<>]/.test(dest) ? `<${dest.replace(/[<>]/g, encodeURIComponent)}>` : dest;
}

/** `[text](destination)` in place of the selection; the caret goes after it. */
export function insertMarkdownLink(
  source: string,
  selection: { start: number; end: number },
  text: string,
  destination: string,
): { value: string; caret: number } {
  const label = text
    .replace(/\s+/g, " ")
    .trim()
    .replace(/([\\[\]])/g, "\\$1");
  const link = `[${label}](${destination})`;
  const value = source.slice(0, selection.start) + link + source.slice(selection.end);
  return { value, caret: selection.start + link.length };
}

/** The destination a link chosen in the picker is written as. */
export function linkDestination(link: LinkTarget): string | null {
  switch (link.kind) {
    case "page":
      return markdownDestination("page", link.pageId ?? "");
    case "entity":
      return link.entity ? markdownDestination(link.entity, link.id ?? "") : null;
    case "url":
    case "email":
    case "phone":
      return markdownDestination(link.kind, link[link.kind] ?? "");
    // A text names no screen and no form.
    default:
      return null;
  }
}

/**
 * The button that opens the link picker on the destinations the field takes. The link is written
 * where the cursor was: around the selected words, else under the name of what was chosen (a
 * page's title, an item's name, the address), left selected so that typing replaces it.
 */
export function InsertMarkdownLink({
  textarea,
  value,
  onChange,
  disabled,
}: {
  textarea: RefObject<HTMLTextAreaElement | null>;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  const t = useT();
  const ctx = useEditorField();
  const event = useOptionalEventCtx();
  const entityName = useContext(FormEntity);
  const kinds = useByContent(
    markdownLinkKinds({ hasEvent: !!event || ctx.inEditor, entityName, surface: ctx.surface }),
  );
  const offered = useMemo(
    () => [...new Set(kinds.map((k): LinkTargetKind => (isEntity(k) ? "entity" : k)))],
    [kinds],
  );
  const [open, setOpen] = useState(false);
  const [selection, setSelection] = useState({ start: value.length, end: value.length });

  const begin = () => {
    const el = textarea.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? start;
    setSelection({ start, end });
    setOpen(true);
  };
  const insert = (link: LinkTarget, name: string | undefined) => {
    const destination = linkDestination(link);
    if (!destination) return;
    const selected = value.slice(selection.start, selection.end).trim();
    const address = link.kind === "page" || link.kind === "entity" ? "" : link[link.kind as "url"];
    const text = selected || name || (address ?? "").replace(/^https?:\/\//i, "");
    if (!text) return;
    const next = insertMarkdownLink(value, selection, text, destination);
    onChange(next.value);
    setOpen(false);
    // After the dialog gave the focus back to the button.
    setTimeout(() => {
      const el = textarea.current;
      if (!el) return;
      el.focus();
      // Words that were not the writer's own are selected: typing replaces them.
      if (selected) el.setSelectionRange(next.caret, next.caret);
      else el.setSelectionRange(selection.start + 1, next.caret - destination.length - 3);
    }, 30);
  };

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="h-8 px-2"
        disabled={disabled}
        onClick={begin}
      >
        <Link2 aria-hidden="true" />
        {t(ML.insert)}
      </Button>
      <LinkPickerDialog
        open={open}
        onOpenChange={setOpen}
        title={t(ML.title)}
        kinds={offered}
        value={undefined}
        onPick={insert}
      />
    </>
  );
}

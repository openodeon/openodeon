/**
 * Links of the navigation screen: a summary of where a `LinkTarget` leads, a note when it will not
 * render (a draft page, a missing page, a type without detail pages), its editor through the
 * registered `link` widget (the forms machinery), and the button that adds one through the link
 * picker.
 */
import { msg } from "@openodeon/i18n";
import { linkTargetSchema, navItemSchema, type LinkTarget } from "@openodeon/schema";
import { Button } from "@openodeon/ui";
import { Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { z } from "zod";
import { useEventCtx } from "../../content/context.tsx";
import { describeZodField, type FieldDesc } from "../../forms/describe.ts";
import { M, validateEntity, type FieldError } from "../../forms/validate.ts";
import { useLabel } from "../../forms/widget.ts";
import { useT } from "../../i18n/i18n.tsx";
import { usePagesDraft } from "../draft/context.tsx";
import { EditorFieldRow } from "../../editor/widgets/field-row.tsx";
import { LinkKeptProvider, useOfferedKinds } from "../../editor/widgets/link.tsx";
import { DETAIL_KEY, useLinkKindLabel } from "../../editor/widgets/link-data.ts";
import { LinkPickerDialog } from "../../editor/widgets/link-picker.tsx";
import { useContentLocale } from "../../editor/state.tsx";
import { useSiteOrNull } from "../editor/site-doc.ts";
import { isDraftPage, pageTitle, textIn } from "./shared.tsx";

export const LK = {
  draftNote: msg(
    "admin.site.settings.links.left_out",
    "This page is not in the next publish: the link shows on the site once the page is published.",
  ),
  missingPage: msg(
    "admin.site.settings.links.missing_page",
    "This page does not exist any more: the link is hidden on the site.",
  ),
  noDetailPage: msg(
    "admin.site.settings.links.no_detail_page",
    "This kind of item has no detail page, so the link is hidden. Choose one under Settings.",
  ),
  url: msg("admin.site.settings.links.summary.url", "{host}"),
  email: msg("admin.site.settings.links.summary.email", "Email {email}"),
  phone: msg("admin.site.settings.links.summary.phone", "Call {phone}"),
  entity: msg("admin.site.settings.links.summary.entity", "{kind}: {id}"),
};

const linkField: FieldDesc = describeZodField("link", navItemSchema.shape.link)!;
const entityField = describeZodField("entity", linkTargetSchema.shape.entity);
const linkCheck = z.object({ link: linkTargetSchema });

/** The link field, required: an item of a link list always has one. */
export const LINK_FIELD: FieldDesc = (({ help: _help, ...f }) => ({ ...f, required: false }))(
  linkField,
);

/** Whether a value is a complete link; the error under the field otherwise. */
export function checkLink(value: unknown, field: FieldDesc = LINK_FIELD): FieldError | null {
  const errors = validateEntity(linkCheck, "LinkTarget", [field], { link: value });
  return errors.link ?? null;
}

/** Why a link will not render on the site, or null when it will. */
export function useLinkProblem(): (link: LinkTarget | undefined) => {
  tone: "warning" | "info";
  text: string;
} | null {
  const t = useT();
  const pages = usePagesDraft();
  const site = useSiteOrNull();
  const detail = (site?.detailPages ?? {}) as Record<string, string | undefined>;
  return (link) => {
    if (!link) return null;
    if (link.kind === "page") {
      const page = pages.find((p) => p.id === link.pageId);
      if (!page) return { tone: "warning", text: t(LK.missingPage) };
      if (isDraftPage(page)) return { tone: "info", text: t(LK.draftNote) };
      return null;
    }
    if (link.kind === "entity" && link.entity) {
      const key = DETAIL_KEY[link.entity];
      if (key && !detail[key]) return { tone: "warning", text: t(LK.noDetailPage) };
    }
    return null;
  };
}

/** Where a link leads, in a few words: the page's title, the host, the address. */
export function useLinkSummary(): (link: LinkTarget | undefined) => string {
  const t = useT();
  const ctx = useEventCtx();
  const label = useLabel();
  const pages = usePagesDraft();
  const [locale] = useContentLocale();
  const kindLabel = useLinkKindLabel();
  const entityLabel = useMemo(
    () => new Map((entityField?.options ?? []).map((o) => [o.value, o.label])),
    [],
  );
  return (link) => {
    if (!link) return "";
    const own = textIn(link.label, locale, ctx.locales);
    if (own) return own;
    switch (link.kind) {
      case "page":
        return pageTitle(
          t,
          pages.find((p) => p.id === link.pageId),
          [locale, ...ctx.locales],
        );
      case "url":
        try {
          return t(LK.url, { host: new URL(link.url ?? "").host });
        } catch {
          return link.url ?? "";
        }
      case "email":
        return t(LK.email, { email: link.email ?? "" });
      case "phone":
        return t(LK.phone, { phone: link.phone ?? "" });
      // The site holds no link to a screen of the app (`LINK_KINDS_REFUSED`).
      case "screen":
        return "";
      case "entity":
        return t(LK.entity, {
          kind: label(entityLabel.get(link.entity ?? "")) || (link.entity ?? ""),
          id: (link.id ?? "").slice(0, 8),
        });
      case "form":
        return kindLabel("form");
    }
  };
}

/**
 * A link edited with the registered `link` widget, in the site's field context: the label in the
 * content locale (a translator's only change), the target by an editor, and the widget's own note
 * when the link will not show. The link is changed here and not removed (`LinkKeptProvider`): what
 * holds it is removed by its own button. A value that is not a complete link stays here with its
 * error and never reaches the draft.
 */
export function LinkEditor({
  value,
  onChange,
  disabled,
  field = LINK_FIELD,
}: {
  value: LinkTarget | undefined;
  onChange: (link: LinkTarget | undefined) => void;
  disabled: boolean;
  field?: FieldDesc;
}) {
  const [invalid, setInvalid] = useState<{ value: unknown; error: FieldError } | null>(null);
  return (
    <LinkKeptProvider value>
      <EditorFieldRow
        field={field}
        value={invalid ? invalid.value : value}
        error={invalid?.error}
        disabled={disabled}
        onChange={(next) => {
          // Emptying the field removes nothing: the item, the button or the link is removed by its
          // own button.
          const error = next === undefined ? { message: M.required } : checkLink(next, field);
          if (error) return setInvalid({ value: next, error });
          setInvalid(null);
          onChange(next as LinkTarget);
        }}
      />
    </LinkKeptProvider>
  );
}

/**
 * Adds a link: the button opens the link picker, and what is chosen there is the new link.
 */
export function LinkAdder({
  label,
  onAdd,
  disabled,
}: {
  label: string;
  onAdd: (link: LinkTarget) => void;
  disabled: boolean;
}) {
  const kinds = useOfferedKinds(LINK_FIELD);
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" size="sm" disabled={disabled} onClick={() => setOpen(true)}>
        <Plus aria-hidden="true" />
        {label}
      </Button>
      <LinkPickerDialog
        open={open}
        onOpenChange={setOpen}
        title={label}
        kinds={kinds}
        value={undefined}
        onPick={(link) => {
          setOpen(false);
          onAdd(link);
        }}
      />
    </>
  );
}

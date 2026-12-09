/**
 * The `link` widget (a `LinkTarget`): a row that says where the link leads (the page, the screen,
 * the item, the form, the address) and opens the link picker (`link-picker.tsx`) to choose or
 * change it, then the label in the content locale. A field that names its kinds (`linkKinds`)
 * offers those only, and a field without a label (a promo's link) has no label row. The website
 * offers its pages and the app its screens (`LINK_KINDS_REFUSED`). It warns when the target will
 * not render: a page that is not part of the next publish, a page or a screen that is gone, a kind
 * of item the site has no detail page for.
 *
 * The picker gives a link only once it names its target, so the form never holds half of one.
 *
 * Beside the widget: the row on its own (`LinkRow`, what a notification opens), and an item of one
 * kind found by search on its own line (who a notification is for).
 */
import {
  isPublic,
  LINK_KINDS_REFUSED,
  type LinkTarget,
  type LinkTargetEntity,
  type LinkTargetKind,
} from "@openodeon/schema";
import { Button, Combobox, Field, cn, useFieldControl, useFieldLabelId } from "@openodeon/ui";
import { Link2, X } from "lucide-react";
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { pickText, useLookup } from "../../content/context.tsx";
import type { FieldDesc } from "../../forms/describe.ts";
import { languageName, useI18n, useT } from "../../i18n/i18n.tsx";
import { useDebounced } from "../../lists/debounce.ts";
import { W, type WidgetProps } from "../../forms/widget.ts";
import { leafEditable, structureEditable, useEditorField, useNestedField } from "./context.ts";
import { EditorFieldRow } from "./field-row.tsx";
import {
  DETAIL_KEY,
  KIND_OPTIONS,
  LABEL_FIELD,
  LK,
  useEntityKindLabel,
  useEntityOptions,
  usePages,
} from "./link-data.ts";
import {
  CHOICE_ICON,
  choiceOf,
  LinkPickerDialog,
  Warning,
  type LinkChoice,
  type LinkPickerEmpty,
} from "./link-picker.tsx";

/**
 * The kinds of link a field offers on the surface it is edited for: those the surface takes, and
 * of them the field's own (`linkKinds`) when it names some.
 */
export function useOfferedKinds(field: Pick<FieldDesc, "linkKinds">): LinkTargetKind[] {
  const { surface } = useEditorField();
  return useMemo(() => {
    const refused: readonly string[] = LINK_KINDS_REFUSED[surface ?? "web"];
    return KIND_OPTIONS.map((o) => o.value as LinkTargetKind).filter(
      (k) => !refused.includes(k) && (!field.linkKinds || field.linkKinds.includes(k)),
    );
  }, [surface, field.linkKinds]);
}

/**
 * Whether the link of the form around is kept: it can be changed and not removed here, because
 * what holds it (an item of a menu, a button) is removed by its own button.
 */
const Kept = createContext(false);
export const LinkKeptProvider = Kept.Provider;

/** What the row says of a link: its name, its kind, and why it will not show. */
function useLinkFacts(
  link: LinkTarget | undefined,
  screenGone?: string,
): {
  choice: LinkChoice;
  title: string;
  detail: string;
  warnings: string[];
} | null {
  const t = useT();
  const ctx = useEditorField();
  const entityLabel = useEntityKindLabel();
  const { pages } = usePages(ctx.pages, link?.kind === "page");
  const forms = useLookup(link?.kind === "form" ? "form" : undefined);
  const found = useEntityOptions(link?.kind === "entity" ? link.entity : undefined, "");
  const choice = choiceOf(link);
  if (!link || !choice) return null;
  const locales = [ctx.locale, ...ctx.locales];
  const short = (id: string | undefined) => (id ?? "").slice(0, 8);
  const warnings: string[] = [];
  const parts = (...p: (string | undefined)[]) => p.filter(Boolean).join(" · ");
  let title = "";
  let detail = "";
  switch (link.kind) {
    case "page": {
      const page = pages.find((p) => p.id === link.pageId);
      const slug = page ? pickText(page.slug, locales) : undefined;
      title = (page && pickText(page.title, locales)) || short(link.pageId);
      detail = parts(t(LK.page), slug ? `/${slug}` : undefined);
      if (pages.length && !page) warnings.push(t(LK.warnGone));
      if (page && page.status !== "published") warnings.push(t(LK.warnDraft));
      break;
    }
    case "screen": {
      const screen = ctx.screens?.find((s) => s.id === link.screenId);
      title = (screen && pickText(screen.title, locales)) || (link.screenId ?? "");
      detail = t(LK.screen);
      const gone = screenGone ?? t(LK.warnScreenGone);
      if (!screen && gone) warnings.push(gone);
      break;
    }
    case "entity": {
      const id = link.id ?? "";
      const key = link.entity ? DETAIL_KEY[link.entity] : null;
      title = found.labelOf(id) ?? short(id);
      detail = link.entity ? entityLabel(link.entity) : "";
      if (!found.known(id)) warnings.push(t(LK.warnItemGone));
      // Only the website has detail pages to miss.
      if (ctx.inEditor && ctx.surface !== "app" && key && !ctx.detailPages?.[key]) {
        warnings.push(t(LK.warnDetail));
      }
      break;
    }
    case "form": {
      const form = link.formId ? forms.byId.get(link.formId) : undefined;
      title = form ? String(form.name ?? link.formId) : short(link.formId);
      detail = parts(t(LK.form), form?.key ? `/form/${String(form.key)}` : undefined);
      if (!forms.isLoading && !form) warnings.push(t(LK.warnFormGone));
      if (form && !isPublic(form as never)) warnings.push(t(LK.warnFormDraft));
      break;
    }
    case "url":
      // The address as people say it: without its scheme.
      title = (link.url ?? "").replace(/^https?:\/\//i, "").replace(/\/$/, "");
      detail = t(LK.url);
      break;
    case "email":
      title = link.email ?? "";
      detail = t(LK.email);
      break;
    case "phone":
      title = link.phone ?? "";
      detail = t(LK.phone);
      break;
  }
  return { choice, title, detail, warnings };
}

/**
 * The row that says where a link leads and opens the link picker to choose or change it, with
 * what a form puts under it (`children`: the label). Also what other forms use for a link that is
 * not a field of a generated form: what a notification opens.
 */
export function LinkRow({
  link,
  kinds,
  editable,
  placeholder,
  changeWhenEmpty = false,
  empty,
  screenGone,
  onPick,
  onRemove,
  className,
  children,
}: {
  link: LinkTarget | undefined;
  /** The kinds of link the picker offers. */
  kinds: readonly LinkTargetKind[];
  /** Whether where the link leads may change. */
  editable: boolean;
  /** What the row says without a link; "Choose a link…" by default. */
  placeholder?: string | undefined;
  /** The row without a link still says something that can change (what stands in for the link). */
  changeWhenEmpty?: boolean;
  /** What the picker says where a kind has nothing to list, in place of its own words. */
  empty?: LinkPickerEmpty | undefined;
  /** What a link to a screen that is gone says, in place of the widget's own words. */
  screenGone?: string | undefined;
  /** The link chosen in the picker, without a label. */
  onPick: (link: LinkTarget) => void;
  /** Removes the link; no remove button without it. */
  onRemove?: (() => void) | undefined;
  className?: string | false | undefined;
  children?: ReactNode;
}) {
  const t = useT();
  const control = useFieldControl();
  const labelId = useFieldLabelId();
  const facts = useLinkFacts(link, screenGone);
  const [picking, setPicking] = useState(false);
  const removable = editable && !!link && !!onRemove;
  const Icon = facts ? CHOICE_ICON[facts.choice] : Link2;
  const warned = !!facts?.warnings.length;
  // The row is named by the form's label for the link, then by what it says itself.
  const saysId = control.id ? `${control.id}-says` : undefined;
  const named = {
    ...(control.id ? { id: control.id } : {}),
    ...(labelId && saysId ? { "aria-labelledby": `${labelId} ${saysId}` } : {}),
    "aria-describedby": control["aria-describedby"],
    "aria-invalid": control["aria-invalid"],
  };

  return (
    <div
      className={cn(
        "flex flex-col rounded-md border bg-surface",
        className,
        control["aria-invalid"] && "border-destructive",
      )}
      data-link={facts?.choice ?? ""}
    >
      <div className="flex items-center">
        <button
          type="button"
          {...named}
          aria-haspopup="dialog"
          disabled={!editable}
          onClick={() => setPicking(true)}
          className="group flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-[calc(var(--radius-md)-1px)] p-2.5 text-start outline-offset-[-2px] disabled:cursor-default"
        >
          <span
            className={cn(
              "grid size-9 shrink-0 place-items-center rounded-sm transition-colors duration-150",
              warned
                ? "bg-warning-soft text-warning"
                : "bg-muted text-muted-foreground group-enabled:group-hover:text-foreground",
              !facts && "border border-dashed border-border-strong bg-transparent",
            )}
          >
            <Icon className="size-4" aria-hidden="true" />
          </span>
          <span id={saysId} className="flex min-w-0 flex-1 items-center gap-3">
            {facts ? (
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{facts.title}</span>
                <span className="block truncate text-xs text-muted-foreground">{facts.detail}</span>
              </span>
            ) : (
              <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground group-enabled:group-hover:text-foreground">
                {placeholder ?? t(LK.choose)}
              </span>
            )}
            {editable && (facts || changeWhenEmpty) ? (
              <span
                className={cn(
                  "shrink-0 text-[0.8125rem] font-medium text-muted-foreground transition-colors duration-150 group-hover:text-foreground",
                  !removable && "pe-1.5",
                )}
              >
                {t(LK.change)}
              </span>
            ) : null}
          </span>
        </button>
        {removable ? (
          <Button
            variant="ghost"
            size="icon-sm"
            className="me-2 text-muted-foreground hover:text-foreground"
            aria-label={t(LK.remove)}
            title={t(LK.remove)}
            onClick={onRemove}
          >
            <X aria-hidden="true" />
          </Button>
        ) : null}
      </div>
      {warned ? (
        <div className="flex flex-col gap-1 px-2.5 pb-2.5">
          {facts!.warnings.map((w) => (
            <Warning key={w}>{w}</Warning>
          ))}
        </div>
      ) : null}
      {children}
      <LinkPickerDialog
        open={picking}
        onOpenChange={setPicking}
        kinds={kinds}
        value={link}
        empty={empty}
        onPick={(target) => {
          setPicking(false);
          onPick(target);
        }}
      />
    </div>
  );
}

export function LinkWidget({ field, value, onChange, disabled, fallback }: WidgetProps) {
  const t = useT();
  const { locale: ui } = useI18n();
  const ctx = useEditorField();
  const nested = useNestedField();
  const kept = useContext(Kept);
  const link = value && typeof value === "object" ? (value as LinkTarget) : undefined;
  const kinds = useOfferedKinds(field);
  const labelEditable = leafEditable(ctx, true, disabled);
  const language = fallback ? languageName(fallback.locale, ui) : "";
  return (
    <LinkRow
      link={link}
      kinds={kinds}
      editable={structureEditable(ctx, disabled)}
      placeholder={fallback ? t(LK.sameAs, { language }) : undefined}
      changeWhenEmpty={!!fallback}
      className={!nested && "max-w-2xl"}
      // Another target under the same words: the label stays.
      onPick={(target) => onChange(link?.label ? { ...target, label: link.label } : target)}
      onRemove={field.required || kept ? undefined : () => onChange(undefined)}
    >
      {!link && fallback ? (
        <p className="px-2.5 pb-2.5 text-xs text-muted-foreground" data-testid="link-fallback">
          {t(LK.fallback, { language })}
        </p>
      ) : null}
      {link && !field.noLinkLabel ? (
        <div className="border-t p-3">
          <EditorFieldRow
            field={LABEL_FIELD as FieldDesc}
            value={link.label}
            disabled={!labelEditable}
            onChange={(v) => {
              const { label: _label, ...target } = link;
              onChange(v === undefined ? target : { ...target, label: v });
            }}
          />
        </div>
      ) : null}
    </LinkRow>
  );
}

/**
 * An item of one kind found by search, with a warning when it is gone or when the site has no
 * detail pages for its kind (only in the site screens, where `detailPages` is known).
 */
export function EntityItemTarget({
  entity,
  id,
  disabled,
  detailPages,
  onChange,
  className,
}: {
  entity: LinkTargetEntity;
  id: string | undefined;
  disabled: boolean;
  /** Absent outside the editor: no warning. */
  detailPages: Record<string, unknown> | undefined;
  /** The item chosen, with its name in the content locale. */
  onChange: (id: string | undefined, name?: string) => void;
  className?: string | undefined;
}) {
  const t = useT();
  const [query, setQuery] = useState("");
  const found = useEntityOptions(entity, useDebounced(query));
  const key = DETAIL_KEY[entity];
  const noDetail = detailPages && key && !detailPages[key];
  return (
    <Field group label={t(LK.item)} className={className}>
      <Combobox
        options={found.options}
        value={id ?? null}
        onChange={(v) => onChange(v ?? undefined, found.options.find((o) => o.value === v)?.label)}
        placeholder={t(LK.chooseItem)}
        searchPlaceholder={t(W.search)}
        loading={found.loading}
        onQueryChange={setQuery}
        disabled={disabled}
        {...(id ? { selectedLabel: found.labelOf(id) ?? id.slice(0, 8) } : {})}
      />
      {id && !found.known(id) ? <Warning>{t(LK.warnItemGone)}</Warning> : null}
      {noDetail ? <Warning>{t(LK.warnDetail)}</Warning> : null}
    </Field>
  );
}

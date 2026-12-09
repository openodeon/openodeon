/**
 * Navigation and footer: the header's items with one level of
 * children, the header button, the footer's text and links, with the home page (or any page)
 * previewed beside the form. Items reorder by dragging, by keyboard on the handle, and with the up
 * and down buttons. Labels and the footer text are translated per content locale; links are edited
 * with the registered `link` widget. A link that will not show on the site says why.
 */
import { msg } from "@openodeon/i18n";
import { newBlockId } from "@openodeon/document";
import {
  FOOTER_LINKS_MAX,
  NAV_CHILDREN_MAX,
  NAVIGATION_MAX,
  navItemSchema,
  Site,
  siteFooterSchema,
  type LinkTarget,
  type NavItem,
} from "@openodeon/schema";
import { Badge, Button, SortableList, cn } from "@openodeon/ui";
import { ChevronDown, ChevronRight, FolderTree, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useEventCtx } from "../../content/context.tsx";
import { describeZodField, type FieldDesc } from "../../forms/describe.ts";
import { validateEntity } from "../../forms/validate.ts";
import { languageName, useI18n, useT } from "../../i18n/i18n.tsx";
import { useDraftActions, useOpenDocument, useSiteDraft } from "../draft/context.tsx";
import { useContentLocale } from "../../editor/state.tsx";
import { SiteFieldProvider } from "../shell/field-context.tsx";
import { LinkAdder, LinkEditor, useLinkProblem, useLinkSummary } from "./links.tsx";
import {
  PreviewColumn,
  useWithPreview,
  WITH_PREVIEW,
  WITH_PREVIEW_FORM,
} from "./preview-column.tsx";
import {
  ContentLocaleBar,
  SiteDocHistory,
  ScreenTitle,
  Section,
  SiteGate,
  SS,
  textIn,
  TranslatableText,
  useSitePermissions,
} from "./shared.tsx";
import { PathPart } from "../../editor/widgets/translation-path.tsx";
import { OutdatedScope } from "../shell/outdated.tsx";

const TITLE = msg("admin.site.settings.navigation.title", "Navigation");

const NV = {
  menu: msg("admin.site.settings.navigation.menu", "Header menu"),
  menuHelp: msg(
    "admin.site.settings.navigation.menu_help",
    "{count} of {max} items. An item without a link opens a sub-menu.",
  ),
  addItem: msg("admin.site.settings.navigation.add_item", "Add a link"),
  addGroup: msg("admin.site.settings.navigation.add_group", "Add a sub-menu"),
  empty: msg(
    "admin.site.settings.navigation.empty",
    "The menu is empty. The header shows the site's name and the language switcher only.",
  ),
  newGroup: msg("admin.site.settings.navigation.new_group", "New sub-menu"),
  emptyGroup: msg(
    "admin.site.settings.navigation.empty_group",
    "Empty sub-menu: it is hidden on the site until one of its links shows.",
  ),
  noLabel: msg(
    "admin.site.settings.navigation.no_label",
    "Give the sub-menu a label in {language}: the site shows it as the menu entry.",
  ),
  children: msg("admin.site.settings.navigation.children", "Links in the sub-menu"),
  childrenCount: msg(
    "admin.site.settings.navigation.children_count",
    "{count, plural, one {# link} other {# links}}",
  ),
  addChild: msg("admin.site.settings.navigation.add_child", "Add a link to the sub-menu"),
  makeGroup: msg("admin.site.settings.navigation.make_group", "Turn into a sub-menu"),
  hidden: msg("admin.site.settings.navigation.hidden", "hidden"),
  edit: msg("admin.site.settings.navigation.edit", "Edit {item}"),
  remove: msg("admin.site.settings.navigation.remove", "Remove {item}"),
  labelHelp: msg(
    "admin.site.settings.navigation.label_help",
    "Leave empty to show the page's title or the link's own label.",
  ),
  button: msg("admin.site.settings.navigation.button", "Header button"),
  buttonHelp: msg(
    "admin.site.settings.navigation.button_help",
    "One link that stands out at the end of the header, such as tickets.",
  ),
  addButton: msg("admin.site.settings.navigation.add_button", "Add a button"),
  removeButton: msg("admin.site.settings.navigation.remove_button", "Remove the button"),
  footer: msg("admin.site.settings.navigation.footer", "Footer"),
  footerLinks: msg("admin.site.settings.navigation.footer_links", "Footer links"),
  footerLinksHelp: msg(
    "admin.site.settings.navigation.footer_links_help",
    "{count} of {max} links.",
  ),
  addFooterLink: msg("admin.site.settings.navigation.add_footer_link", "Add a footer link"),
  noFooterLinks: msg("admin.site.settings.navigation.no_footer_links", "No footer links."),
};

const navigationSchema = Site.schema.shape.navigation;
const footerSchema = siteFooterSchema;
const LABEL_FIELD = describeZodField("label", navItemSchema.shape.label)!;
const FOOTER_TEXT_FIELD = describeZodField("text", siteFooterSchema.shape.text)!;
const BUTTON_FIELD: FieldDesc = describeZodField("headerButton", Site.schema.shape.headerButton)!;

type Footer = { text?: Record<string, string>; links: { id: string; link: LinkTarget }[] };
type LinkItem = { id: string; link: LinkTarget };

export function NavigationScreen() {
  return (
    <SiteGate title={TITLE}>
      <SiteFieldProvider>
        <NavigationForm />
      </SiteFieldProvider>
    </SiteGate>
  );
}

function NavigationForm() {
  const t = useT();
  const withPreview = useWithPreview();
  const site = useSiteDraft();
  const actions = useDraftActions();
  const { canWrite } = useSitePermissions();
  useOpenDocument("site");
  const nav = (site.navigation as NavItem[] | undefined) ?? [];
  const footer = (site.footer as Footer | undefined) ?? { links: [] };
  const headerButton = site.headerButton as LinkTarget | undefined;
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const toggle = (id: string, on?: boolean) =>
    setOpen((s) => {
      const next = new Set(s);
      if (on ?? !next.has(id)) next.add(id);
      else next.delete(id);
      return next;
    });

  /** The whole menu, sent as one part; a list the schema refuses never reaches the draft. */
  const setNav = (next: NavItem[]) => {
    if (navigationSchema.safeParse(next).success) actions.updateSite({ navigation: next });
  };
  const setFooter = (next: Footer) => {
    if (footerSchema.safeParse(next).success) actions.updateSite({ footer: next });
  };
  const updateItem = (id: string, change: (i: NavItem) => NavItem) =>
    setNav(nav.map((i) => (i.id === id ? change(i) : i)));

  const texts = [...nav.map((i) => i.label), footer.text];

  return (
    <section aria-labelledby="site-screen-title" className="flex flex-col gap-4">
      <ScreenTitle title={TITLE} />
      <SiteDocHistory />
      {!canWrite ? <p className="text-sm text-muted-foreground">{t(SS.readOnly)}</p> : null}
      <div ref={withPreview} className={WITH_PREVIEW}>
        <OutdatedScope
          doc={typeof site.id === "string" ? { entityType: "site", id: site.id } : null}
        >
          <div className={WITH_PREVIEW_FORM}>
            <ContentLocaleBar texts={texts} />
            <Section
              title={t(NV.menu)}
              description={t(NV.menuHelp, { count: nav.length, max: NAVIGATION_MAX })}
            >
              {nav.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t(NV.empty)}</p>
              ) : (
                <MenuList
                  items={nav}
                  open={open}
                  toggle={toggle}
                  disabled={!canWrite}
                  onReorder={setNav}
                  onChange={updateItem}
                  onRemove={(id) => setNav(nav.filter((i) => i.id !== id))}
                />
              )}
              <div className="flex flex-wrap gap-2">
                <LinkAdder
                  label={t(NV.addItem)}
                  disabled={!canWrite || nav.length >= NAVIGATION_MAX}
                  onAdd={(link) => setNav([...nav, { id: newBlockId(), link, children: [] }])}
                />
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!canWrite || nav.length >= NAVIGATION_MAX}
                  onClick={() => {
                    const id = newBlockId();
                    setNav([...nav, { id, children: [] }]);
                    toggle(id, true);
                  }}
                >
                  <FolderTree aria-hidden="true" />
                  {t(NV.addGroup)}
                </Button>
              </div>
            </Section>
            <Section title={t(NV.button)} description={t(NV.buttonHelp)}>
              {headerButton ? (
                <div className="flex flex-col gap-2">
                  <LinkEditor
                    field={{ ...BUTTON_FIELD, required: false }}
                    value={headerButton}
                    disabled={!canWrite}
                    onChange={(link) => link && actions.updateSite({ headerButton: link })}
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    className="self-start text-muted-foreground"
                    disabled={!canWrite}
                    onClick={() => actions.updateSite({ headerButton: null })}
                  >
                    <Trash2 aria-hidden="true" />
                    {t(NV.removeButton)}
                  </Button>
                </div>
              ) : (
                <div>
                  <LinkAdder
                    label={t(NV.addButton)}
                    disabled={!canWrite}
                    onAdd={(link) => actions.updateSite({ headerButton: link })}
                  />
                </div>
              )}
            </Section>
            <Section title={t(NV.footer)}>
              <PathPart part="footer">
                <TranslatableText
                  field={FOOTER_TEXT_FIELD}
                  value={footer.text}
                  onChange={(text) => {
                    const next: Footer = { ...footer };
                    if (text) next.text = text as Record<string, string>;
                    else delete next.text;
                    setFooter(next);
                  }}
                  check={(text) =>
                    validateEntity(footerSchema, "SiteFooter", [FOOTER_TEXT_FIELD], {
                      ...footer,
                      text,
                    }).text
                  }
                />
                <div className="flex flex-col gap-2">
                  <h4 className="text-sm font-medium">{t(NV.footerLinks)}</h4>
                  <p className="text-xs text-muted-foreground">
                    {t(NV.footerLinksHelp, { count: footer.links.length, max: FOOTER_LINKS_MAX })}
                  </p>
                  <PathPart part="links">
                    <LinkList
                      items={footer.links}
                      disabled={!canWrite}
                      empty={t(NV.noFooterLinks)}
                      onChange={(links) => setFooter({ ...footer, links })}
                    />
                  </PathPart>
                  <div>
                    <LinkAdder
                      label={t(NV.addFooterLink)}
                      disabled={!canWrite || footer.links.length >= FOOTER_LINKS_MAX}
                      onAdd={(link) =>
                        setFooter({
                          ...footer,
                          links: [...footer.links, { id: newBlockId(), link }],
                        })
                      }
                    />
                  </div>
                </div>
              </PathPart>
            </Section>
          </div>
        </OutdatedScope>
        <PreviewColumn />
      </div>
    </section>
  );
}

function MenuList({
  items,
  open,
  toggle,
  disabled,
  onReorder,
  onChange,
  onRemove,
}: {
  items: NavItem[];
  open: Set<string>;
  toggle: (id: string, on?: boolean) => void;
  disabled: boolean;
  onReorder: (items: NavItem[]) => void;
  onChange: (id: string, change: (i: NavItem) => NavItem) => void;
  onRemove: (id: string) => void;
}) {
  const name = useItemName();
  return (
    <SortableList
      items={items}
      getId={(i) => i.id}
      itemLabel={name}
      disabled={disabled}
      onReorder={onReorder}
      renderItem={({ item, handle, moveButtons }) => (
        <PathPart part={`navigation:${item.id}`}>
          <MenuItemCard
            item={item}
            handle={handle}
            moveButtons={moveButtons}
            open={open.has(item.id)}
            onToggle={() => toggle(item.id)}
            disabled={disabled}
            onChange={(change) => onChange(item.id, change)}
            onRemove={() => onRemove(item.id)}
          />
        </PathPart>
      )}
    />
  );
}

/** What a menu item is called in the list: its label, else where it leads, else "Sub-menu". */
function useItemName() {
  const t = useT();
  const ctx = useEventCtx();
  const [locale] = useContentLocale();
  const summary = useLinkSummary();
  return (item: NavItem) =>
    textIn(item.label, locale, ctx.locales) ||
    (item.link ? summary(item.link) : "") ||
    t(NV.newGroup);
}

function MenuItemCard({
  item,
  handle,
  moveButtons,
  open,
  onToggle,
  disabled,
  onChange,
  onRemove,
}: {
  item: NavItem;
  handle: ReactNode;
  moveButtons: ReactNode;
  open: boolean;
  onToggle: () => void;
  disabled: boolean;
  onChange: (change: (i: NavItem) => NavItem) => void;
  onRemove: () => void;
}) {
  const t = useT();
  const ctx = useEventCtx();
  const { locale: ui } = useI18n();
  const name = useItemName()(item);
  const problem = useLinkProblem();
  const isGroup = !item.link;
  // A sub-menu shows when one of its links does; a draft page's link will once it is published.
  const hiddenGroup =
    isGroup &&
    !item.children.some((c) => {
      const p = problem(c.link);
      return !p || p.tone === "info";
    });
  const note = item.link ? problem(item.link) : null;
  const panel = `nav-item-${item.id}`;
  return (
    <div className="rounded-md border bg-surface">
      <div className="flex items-center gap-1 p-1.5">
        {handle}
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panel}
          aria-label={t(NV.edit, { item: name })}
          onClick={onToggle}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-sm px-1.5 py-1 text-start text-sm hover:bg-muted"
        >
          {open ? (
            <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          ) : (
            <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          )}
          <span className="truncate font-medium" data-content>
            {name}
          </span>
          {isGroup ? (
            <Badge tone="neutral" className="shrink-0">
              <FolderTree aria-hidden="true" />
              {t(NV.childrenCount, { count: item.children.length })}
            </Badge>
          ) : null}
          {note?.tone === "info" ? (
            <Badge tone="info" className="shrink-0">
              {t(SS.draftPage)}
            </Badge>
          ) : null}
          {note?.tone === "warning" || hiddenGroup ? (
            <Badge tone="warning" className="shrink-0">
              {t(NV.hidden)}
            </Badge>
          ) : null}
        </button>
        {moveButtons}
        <Button
          variant="ghost"
          size="icon-sm"
          disabled={disabled}
          aria-label={t(NV.remove, { item: name })}
          title={t(NV.remove, { item: name })}
          onClick={onRemove}
          className="text-muted-foreground hover:text-destructive"
        >
          <Trash2 aria-hidden="true" />
        </Button>
      </div>
      {!open && (note || hiddenGroup) ? (
        <p
          className={cn(
            "px-3 pb-2 text-xs",
            note?.tone === "info" ? "text-muted-foreground" : "text-warning",
          )}
        >
          {hiddenGroup ? t(NV.emptyGroup) : note?.text}
        </p>
      ) : null}
      {open ? (
        <div id={panel} className="flex flex-col gap-4 border-t p-3">
          <TranslatableText
            field={LABEL_FIELD}
            help={isGroup ? undefined : t(NV.labelHelp)}
            value={item.label}
            check={(label) =>
              validateEntity(navItemSchema, "NavItem", [LABEL_FIELD], { ...item, label }).label
            }
            onChange={(label) =>
              onChange((i) => {
                const next = { ...i };
                if (label) next.label = label as NavItem["label"];
                else delete next.label;
                return next;
              })
            }
          />
          {isGroup && !textIn(item.label, ctx.defaultLocale, [ctx.defaultLocale]) ? (
            <p className="text-xs text-warning">
              {t(NV.noLabel, { language: languageName(ctx.defaultLocale, ui) })}
            </p>
          ) : null}
          {item.link ? (
            <div className="flex flex-col gap-2">
              <LinkEditor
                value={item.link}
                disabled={disabled}
                onChange={(link) => link && onChange((i) => ({ ...i, link }))}
              />
              <Button
                variant="ghost"
                size="sm"
                className="self-start"
                disabled={disabled}
                onClick={() =>
                  onChange((i) => {
                    const { link: _link, ...rest } = i;
                    return rest;
                  })
                }
              >
                <FolderTree aria-hidden="true" />
                {t(NV.makeGroup)}
              </Button>
            </div>
          ) : null}
          {isGroup || item.children.length ? (
            <div className="flex flex-col gap-2">
              <h4 className="text-sm font-medium">{t(NV.children)}</h4>
              {isGroup && hiddenGroup ? (
                <p className="text-xs text-warning">{t(NV.emptyGroup)}</p>
              ) : null}
              {item.children.length ? (
                <PathPart part="children">
                  <LinkList
                    items={item.children}
                    disabled={disabled}
                    onChange={(children) => onChange((i) => ({ ...i, children }))}
                  />
                </PathPart>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <LinkAdder
                  label={t(NV.addChild)}
                  disabled={disabled || item.children.length >= NAV_CHILDREN_MAX}
                  onAdd={(link) =>
                    onChange((i) => ({
                      ...i,
                      children: [...i.children, { id: newBlockId(), link }],
                    }))
                  }
                />
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** A sortable list of `{ id, link }`: a sub-menu's links, the footer's links. */
function LinkList({
  items,
  disabled,
  empty,
  onChange,
}: {
  items: LinkItem[];
  disabled: boolean;
  empty?: string;
  onChange: (items: LinkItem[]) => void;
}) {
  const t = useT();
  const summary = useLinkSummary();
  const [open, setOpen] = useState<string | null>(null);
  if (!items.length) return empty ? <p className="text-sm text-muted-foreground">{empty}</p> : null;
  return (
    <SortableList
      items={items}
      getId={(i) => i.id}
      itemLabel={(i) => summary(i.link)}
      disabled={disabled}
      onReorder={onChange}
      renderItem={({ item, handle, moveButtons }) => {
        const name = summary(item.link);
        const isOpen = open === item.id;
        return (
          <div className="rounded-md border bg-surface">
            <div className="flex items-center gap-1 p-1">
              {handle}
              <button
                type="button"
                aria-expanded={isOpen}
                aria-label={t(NV.edit, { item: name })}
                onClick={() => setOpen(isOpen ? null : item.id)}
                className="flex min-w-0 flex-1 items-center gap-2 rounded-sm px-1.5 py-1 text-start text-sm hover:bg-muted"
              >
                {isOpen ? (
                  <ChevronDown
                    className="size-4 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                ) : (
                  <ChevronRight
                    className="size-4 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                )}
                <span className="truncate" data-content>
                  {name}
                </span>
              </button>
              {moveButtons}
              <Button
                variant="ghost"
                size="icon-sm"
                disabled={disabled}
                aria-label={t(NV.remove, { item: name })}
                title={t(NV.remove, { item: name })}
                onClick={() => onChange(items.filter((i) => i.id !== item.id))}
                className="text-muted-foreground hover:text-destructive"
              >
                <Trash2 aria-hidden="true" />
              </Button>
            </div>
            {isOpen ? (
              <div className="border-t p-3">
                <PathPart part={item.id}>
                  <LinkEditor
                    value={item.link}
                    disabled={disabled}
                    onChange={(link) =>
                      link && onChange(items.map((i) => (i.id === item.id ? { ...i, link } : i)))
                    }
                  />
                </PathPart>
              </div>
            ) : (
              <LinkListNote link={item.link} />
            )}
          </div>
        );
      }}
    />
  );
}

function LinkListNote({ link }: { link: LinkTarget }) {
  const problem = useLinkProblem()(link);
  if (!problem) return null;
  return (
    <p
      className={cn(
        "px-3 pb-2 text-xs",
        problem.tone === "info" ? "text-muted-foreground" : "text-warning",
      )}
    >
      {problem.text}
    </p>
  );
}

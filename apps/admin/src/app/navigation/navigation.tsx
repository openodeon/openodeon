/**
 * The app's navigation: the home screen, the tab bar (one to five tabs) and the entries
 * of the More tab (up to twenty), each a screen with an icon of the `AppIcon` set and an optional
 * label per locale that falls back to the screen's title. Reorder by drag, by keyboard or with the
 * buttons; move an entry between the tab bar and More. The phone beside the form follows each
 * change before it is saved.
 */
import { newBlockId } from "@openodeon/document";
import { msg } from "@openodeon/i18n";
import {
  APP_ICONS,
  APP_MORE_MAX,
  APP_TABS_MAX,
  appTabSchema,
  type AppIcon,
} from "@openodeon/schema";
import { Badge, Button, Field, Select, SortableList, cn } from "@openodeon/ui";
import {
  ArrowDownToLine,
  ArrowUpToLine,
  ChevronDown,
  ChevronRight,
  Plus,
  Trash2,
} from "lucide-react";
import { useId, useMemo, useState, type ReactNode } from "react";
import { useEventCtx } from "../../content/context.tsx";
import { useContentLocale } from "../../editor/state.tsx";
import { describeZodField } from "../../forms/describe.ts";
import { validateEntity } from "../../forms/validate.ts";
import { useLabel } from "../../forms/widget.ts";
import { useT } from "../../i18n/i18n.tsx";
import { PathPart } from "../../editor/widgets/translation-path.tsx";
import { Section, textIn, TranslatableText } from "../../site/settings/shared.tsx";
import { useAppActions, useAppDraft, useOpenApp } from "../draft/context.tsx";
import { screensInAppOrder, type AppDoc, type AppTabDoc } from "../draft/edits.ts";
import { appIcon } from "../icons.ts";
import { screenName } from "../screens/screens.tsx";
import { useAppAccess } from "../shell/access.ts";
import {
  AppFieldProvider,
  AppScreenHeader,
  AppScreenIntro,
  PhoneColumn,
  usePhoneBeside,
  useWithPhone,
  WITH_PHONE,
  WITH_PHONE_FORM,
} from "../shell/shared.tsx";

const TITLE = msg("admin.app.navigation.title", "Navigation");

export const NV = {
  home: msg("admin.app.navigation.home", "Home screen"),
  homeHelp: msg("admin.app.navigation.home_help", "The screen the app opens on."),
  tabs: msg("admin.app.navigation.tabs", "Tab bar"),
  tabsHelp: msg(
    "admin.app.navigation.tabs_help",
    "One to {max} tabs, in the order of the bar. With entries under More, a More tab follows them.",
  ),
  more: msg("admin.app.navigation.more", "More"),
  moreHelp: msg(
    "admin.app.navigation.more_help",
    "Up to {max} screens listed under a More tab after the others. Empty: no More tab.",
  ),
  addTab: msg("admin.app.navigation.add_tab", "Add a tab"),
  addMore: msg("admin.app.navigation.add_more", "Add an entry"),
  noFree: msg(
    "admin.app.navigation.no_free",
    "Every screen is in the tab bar or under More. Add a screen on the screens editor first.",
  ),
  tabsFull: msg("admin.app.navigation.tabs_full", "The tab bar holds at most {max} tabs."),
  moreFull: msg("admin.app.navigation.more_full", "More holds at most {max} entries."),
  edit: msg("admin.app.navigation.edit", "Edit {name}"),
  remove: msg("admin.app.navigation.remove", "Remove {name}"),
  lastTab: msg("admin.app.navigation.last_tab", "The tab bar keeps one tab at least."),
  toMore: msg("admin.app.navigation.to_more", "Move {name} under More"),
  toTabs: msg("admin.app.navigation.to_tabs", "Move {name} to the tab bar"),
  screen: msg("admin.app.navigation.screen", "Screen"),
  labelHelp: msg(
    "admin.app.navigation.label_help",
    "Leave empty to show the screen's title: {title}.",
  ),
  icon: msg("admin.app.navigation.icon", "Icon"),
  homeBadge: msg("admin.app.navigation.home_badge", "Home"),
  readOnly: msg("admin.app.navigation.read_only", "Your role can read the app but not change it."),
};

const LABEL_FIELD = describeZodField("label", appTabSchema.shape.label)!;
const ICON_FIELD = describeZodField("icon", appTabSchema.shape.icon)!;

/** The icon a new entry gets: one that suits the screen's title in English, else a star. */
export function iconFor(title: string): AppIcon {
  const t = title.toLowerCase();
  const guess: [RegExp, AppIcon][] = [
    [/home|accueil|inicio|start/, "home"],
    [/program|schedule|agenda|calendar/, "calendar"],
    [/line.?up|artist|music/, "music"],
    [/map|plan|venue/, "map"],
    [/news|actu/, "news"],
    [/info|faq|help/, "info"],
    [/ticket|billet/, "ticket"],
    [/food|eat|bar/, "food"],
    [/shop|store|merch/, "shop"],
  ];
  return guess.find(([re]) => re.test(t))?.[1] ?? "star";
}

export function AppNavigationScreen() {
  const t = useT();
  const beside = usePhoneBeside();
  const withPreview = useWithPhone();
  const app = useAppDraft();
  const access = useAppAccess();
  useOpenApp();
  const texts = useMemo(
    () => [...app.tabs, ...app.more].map((x) => x.label).filter(Boolean),
    [app.tabs, app.more],
  );
  return (
    <AppFieldProvider>
      <section aria-labelledby="site-screen-title" className="flex flex-col gap-3">
        <AppScreenHeader title={TITLE} texts={texts} locale={!beside} />
        <div ref={withPreview} className={WITH_PHONE}>
          <div className={WITH_PHONE_FORM}>
            {access === "read" ? <AppScreenIntro>{t(NV.readOnly)}</AppScreenIntro> : null}
            <HomeSection app={app} disabled={access !== "edit"} />
            <EntriesSection app={app} list="tabs" disabled={access !== "edit"} />
            <EntriesSection app={app} list="more" disabled={access !== "edit"} />
          </div>
          <PhoneColumn {...(beside ? { texts } : {})} />
        </div>
      </section>
    </AppFieldProvider>
  );
}

function useScreenName() {
  const t = useT();
  const ctx = useEventCtx();
  const [locale] = useContentLocale();
  const app = useAppDraft();
  return (screenId: string) =>
    screenName(
      t,
      app.screens.find((s) => s.id === screenId),
      [locale, ...ctx.locales],
    );
}

function HomeSection({ app, disabled }: { app: AppDoc; disabled: boolean }) {
  const t = useT();
  const actions = useAppActions();
  const name = useScreenName();
  return (
    <Section title={t(NV.home)} description={t(NV.homeHelp)}>
      <Field label={t(NV.screen)}>
        <Select
          value={app.homeScreenId}
          disabled={disabled}
          className="max-w-xs"
          onChange={(e) => actions.update({ homeScreenId: e.target.value })}
          data-testid="app-home-screen"
        >
          {screensInAppOrder(app).map((s) => (
            <option key={s.id} value={s.id}>
              {name(s.id)}
            </option>
          ))}
        </Select>
      </Field>
    </Section>
  );
}

function EntriesSection({
  app,
  list,
  disabled,
}: {
  app: AppDoc;
  list: "tabs" | "more";
  disabled: boolean;
}) {
  const t = useT();
  const actions = useAppActions();
  const name = useScreenName();
  const [locale] = useContentLocale();
  const ctx = useEventCtx();
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const items = app[list];
  const other = list === "tabs" ? "more" : "tabs";
  const max = list === "tabs" ? APP_TABS_MAX : APP_MORE_MAX;
  const otherMax = list === "tabs" ? APP_MORE_MAX : APP_TABS_MAX;
  const used = new Set([...app.tabs, ...app.more].map((x) => x.screenId));
  const free = screensInAppOrder(app).filter((s) => !used.has(s.id));
  const [adding, setAdding] = useState("");
  const entryName = (x: AppTabDoc) => textIn(x.label, locale, ctx.locales) || name(x.screenId);
  const toggle = (id: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const set = (next: AppTabDoc[]) => actions.update({ [list]: next });
  const change = (id: string, fn: (x: AppTabDoc) => AppTabDoc) =>
    set(items.map((x) => (x.id === id ? fn(x) : x)));
  const add = (screenId: string) => {
    if (!screenId || items.length >= max) return;
    const entry: AppTabDoc = { id: newBlockId(), screenId, icon: iconFor(name(screenId)) };
    set([...items, entry]);
    setAdding("");
    setOpen((s) => new Set(s).add(entry.id));
  };
  const move = (x: AppTabDoc) => {
    actions.update({
      [list]: items.filter((y) => y.id !== x.id),
      [other]: [...app[other], x],
    });
    // The entry is drawn again in the other list: the focus follows it, to its move button (which
    // now says where it would go back to), else to its name.
    requestAnimationFrame(() => {
      const card = document.querySelector(`[data-testid="app-entry-${CSS.escape(x.id)}"]`);
      const to =
        card?.querySelector<HTMLButtonElement>("[data-move-entry]:not(:disabled)") ??
        card?.querySelector<HTMLButtonElement>("button[aria-expanded]");
      to?.focus();
    });
  };
  const full = items.length >= max;
  return (
    <Section
      title={t(list === "tabs" ? NV.tabs : NV.more)}
      description={t(list === "tabs" ? NV.tabsHelp : NV.moreHelp, { max })}
    >
      {items.length ? (
        <SortableList
          items={items}
          getId={(x) => x.id}
          itemLabel={entryName}
          disabled={disabled}
          onReorder={set}
          renderItem={({ item, handle, moveButtons }) => (
            // The entry's label is at `tabs:<id>:label` or `more:<id>:label`.
            <PathPart part={`${list}:${item.id}`}>
              <EntryCard
                entry={item}
                app={app}
                name={entryName(item)}
                title={name(item.screenId)}
                home={item.screenId === app.homeScreenId}
                handle={handle}
                moveButtons={moveButtons}
                open={open.has(item.id)}
                onToggle={() => toggle(item.id)}
                disabled={disabled}
                canRemove={list === "more" || items.length > 1}
                moveLabel={t(list === "tabs" ? NV.toMore : NV.toTabs, { name: entryName(item) })}
                moveIcon={list === "tabs" ? <ArrowDownToLine /> : <ArrowUpToLine />}
                canMove={(list === "more" || items.length > 1) && app[other].length < otherMax}
                onMove={() => move(item)}
                onChange={(fn) => change(item.id, fn)}
                onRemove={() => set(items.filter((x) => x.id !== item.id))}
              />
            </PathPart>
          )}
        />
      ) : null}
      {!disabled ? (
        free.length ? (
          <div className="flex flex-wrap items-end gap-2">
            <Field label={t(NV.screen)} className="min-w-0">
              <Select
                value={adding}
                className="w-56"
                disabled={full}
                onChange={(e) => setAdding(e.target.value)}
                data-testid={`app-add-${list}-screen`}
              >
                <option value="">…</option>
                {free.map((s) => (
                  <option key={s.id} value={s.id}>
                    {name(s.id)}
                  </option>
                ))}
              </Select>
            </Field>
            <Button
              variant="outline"
              disabled={full || !adding}
              onClick={() => add(adding)}
              data-testid={`app-add-${list}`}
            >
              <Plus aria-hidden="true" />
              {t(list === "tabs" ? NV.addTab : NV.addMore)}
            </Button>
            {full ? (
              <p className="basis-full text-xs text-muted-foreground">
                {t(list === "tabs" ? NV.tabsFull : NV.moreFull, { max })}
              </p>
            ) : null}
          </div>
        ) : list === "tabs" ? (
          <p className="text-xs text-muted-foreground">{t(NV.noFree)}</p>
        ) : null
      ) : null}
    </Section>
  );
}

function EntryCard({
  entry,
  app,
  name,
  title,
  home,
  handle,
  moveButtons,
  open,
  onToggle,
  disabled,
  canRemove,
  moveLabel,
  moveIcon,
  canMove,
  onMove,
  onChange,
  onRemove,
}: {
  entry: AppTabDoc;
  app: AppDoc;
  name: string;
  title: string;
  home: boolean;
  handle: ReactNode;
  moveButtons: ReactNode;
  open: boolean;
  onToggle(): void;
  disabled: boolean;
  canRemove: boolean;
  moveLabel: string;
  moveIcon: ReactNode;
  canMove: boolean;
  onMove(): void;
  onChange(fn: (x: AppTabDoc) => AppTabDoc): void;
  onRemove(): void;
}) {
  const t = useT();
  const screenNameOf = useScreenName();
  const Icon = appIcon(entry.icon);
  const panel = `app-entry-${entry.id}`;
  const used = new Set([...app.tabs, ...app.more].map((x) => x.screenId));
  return (
    <div className="rounded-md border bg-surface" data-testid={`app-entry-${entry.id}`}>
      <div className="flex items-center gap-1 p-1.5">
        {handle}
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panel}
          aria-label={t(NV.edit, { name })}
          onClick={onToggle}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-sm px-1.5 py-1 text-start text-sm hover:bg-muted"
        >
          {open ? (
            <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          ) : (
            <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          )}
          {/* eslint-disable-next-line react/static-components -- a component looked up, not made here */}
          <Icon className="size-4 shrink-0" aria-hidden="true" />
          <span className="truncate font-medium" data-content>
            {name}
          </span>
          {home ? (
            <Badge tone="primary" className="shrink-0">
              {t(NV.homeBadge)}
            </Badge>
          ) : null}
        </button>
        {moveButtons}
        <Button
          variant="ghost"
          size="icon-sm"
          disabled={disabled || !canMove}
          aria-label={moveLabel}
          title={moveLabel}
          data-move-entry=""
          onClick={onMove}
          className="text-muted-foreground"
        >
          {moveIcon}
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          disabled={disabled || !canRemove}
          aria-label={t(NV.remove, { name })}
          title={canRemove ? t(NV.remove, { name }) : t(NV.lastTab)}
          onClick={onRemove}
          className="text-muted-foreground hover:text-destructive"
        >
          <Trash2 aria-hidden="true" />
        </Button>
      </div>
      {open ? (
        <div id={panel} className="flex flex-col gap-4 border-t p-3">
          <Field label={t(NV.screen)}>
            <Select
              value={entry.screenId}
              disabled={disabled}
              className="max-w-xs"
              onChange={(e) => {
                const screenId = e.target.value;
                onChange((x) => ({ ...x, screenId }));
              }}
            >
              {screensInAppOrder(app)
                .filter((s) => s.id === entry.screenId || !used.has(s.id))
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {screenNameOf(s.id)}
                  </option>
                ))}
            </Select>
          </Field>
          <TranslatableText
            field={LABEL_FIELD}
            help={t(NV.labelHelp, { title })}
            value={entry.label}
            check={(label) =>
              validateEntity(appTabSchema, "AppTab", [LABEL_FIELD], { ...entry, label }).label
            }
            onChange={(label) =>
              onChange((x) => {
                const next = { ...x };
                const value = label as Record<string, string> | undefined;
                if (value && Object.keys(value).length) next.label = value;
                else delete next.label;
                return next;
              })
            }
          />
          <IconPicker
            value={entry.icon}
            disabled={disabled}
            onChange={(icon) => onChange((x) => ({ ...x, icon }))}
          />
        </div>
      ) : null}
    </div>
  );
}

/** The `AppIcon` set as a group of radio buttons, each icon named. */
export function IconPicker({
  value,
  disabled,
  onChange,
}: {
  value: AppIcon;
  disabled: boolean;
  onChange(icon: AppIcon): void;
}) {
  const label = useLabel();
  const name = useId();
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium">{label(ICON_FIELD.label)}</legend>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] gap-1.5">
        {APP_ICONS.map((icon) => {
          const Icon = appIcon(icon);
          const text = label(ICON_FIELD.options?.find((o) => o.value === icon)?.label) || icon;
          const checked = value === icon;
          return (
            <label
              key={icon}
              title={text}
              className={cn(
                "flex min-w-0 cursor-pointer flex-col items-center gap-1 rounded-md border bg-surface px-1 py-1.5 text-[11px] hover:bg-muted has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                checked && "border-primary bg-accent text-accent-foreground ring-1 ring-primary",
                disabled && "cursor-not-allowed opacity-60",
              )}
            >
              <input
                type="radio"
                name={name}
                value={icon}
                className="sr-only"
                checked={checked}
                disabled={disabled}
                onChange={() => onChange(icon)}
              />
              <Icon className="size-5" aria-hidden="true" />
              <span className="max-w-full truncate">{text}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

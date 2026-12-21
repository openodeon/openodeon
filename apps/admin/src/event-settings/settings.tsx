/**
 * The event's settings, on one page: what the event is set to, a card per group, each with the way
 * to change it in a dialog. The event's own fields (its name, and its slug and how it runs, both
 * chosen once), its languages with how much of the content each holds, its editions with the
 * current one (a venue has its one edition's time zone and day start instead), and its
 * activities: what it calls them, and their types, each a page of its own.
 */
import { msg, type MessageDescriptor } from "@openodeon/i18n";
import { Event } from "@openodeon/schema";
import type { EditionResource } from "@openodeon/sdk";
import { Badge, Button, cn, Dialog, Progress } from "@openodeon/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  Building2,
  CalendarDays,
  Check,
  ChevronsUpDown,
  Circle,
  Globe,
  Lock,
  Pencil,
  Plus,
  Shapes,
  Star,
  Sunrise,
  type LucideIcon,
} from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { TY, TypesList } from "../activities/types.tsx";
import { api } from "../api/client.ts";
import { useOrg } from "../auth/session.tsx";
import { editionDays, isVenue, pickText, useEventCtx } from "../content/context.tsx";
import { EntityEditor, type EntityEditorProps } from "../content/editor.tsx";
import { contentKeys } from "../content/queries.ts";
import type { Resource } from "../content/resources.ts";
import { describeEntity, type FieldDesc } from "../forms/describe.ts";
import { useFormat } from "../i18n/format.ts";
import { languageName, useI18n, useT } from "../i18n/i18n.tsx";
import { DB, Dot, PhaseBadge } from "../routes/edition-dashboard.tsx";
import { EditionDialog, EV, eventFields, useConfirmLanguages } from "../routes/events.tsx";
import { CardChevron } from "../routes/link-card.tsx";
import { PageHeader, useDocumentTitle } from "../shell/page.tsx";
import { translationProgressQuery } from "../translations/queries.ts";
import { ES, eventSettingsPaths } from "./paths.ts";

const SE = {
  event: msg("admin.events.settings.event", "Event"),
  name: msg("field.event.name.label", "Name"),
  slug: msg("field.event.slug.label", "Slug"),
  runs: msg("field.event.perpetual.label", "How it runs"),
  fixed: msg("admin.events.settings.fixed", "Cannot be changed"),
  written: msg("admin.events.settings.written", "Written in {language}"),
  missing: msg("admin.events.settings.missing", "Not written in {language} yet"),
  languages: msg("field.event.locales.label", "Languages"),
  defaultLanguage: msg("admin.events.settings.default_language", "Default language"),
  editions: msg("admin.events.settings.editions", "Editions"),
  current: msg("admin.events.settings.current", "Current"),
  currentEdition: msg("field.event.currentEditionId.label", "Current edition"),
  time: msg("admin.events.settings.time", "Time"),
  activities: msg("admin.events.settings.activities", "Activities"),
  activity: msg("admin.resource.activities.one", "Activity"),
  activityMany: msg("admin.resource.activities.many", "Activities"),
  standard: msg("admin.events.settings.standard_words", "Standard words"),
};

type Editing = "name" | "languages" | "current" | "time" | "names" | null;

/** A group of the settings: its name, what it offers beside it, and its card. */
function Section({
  title,
  actions,
  children,
  testId,
}: {
  title: string;
  actions?: ReactNode;
  children: ReactNode;
  testId: string;
}) {
  return (
    <section className="flex flex-col gap-3" aria-label={title} data-testid={testId}>
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h2 className="text-base font-semibold">{title}</h2>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}

function EditButton({ onClick }: { onClick: () => void }) {
  const t = useT();
  return (
    <Button variant="outline" size="sm" onClick={onClick}>
      <Pencil aria-hidden="true" />
      <span>{t(DB.edit)}</span>
    </Button>
  );
}

/** One thing the event is set to; `locked` for what was chosen once. */
function Fact({
  label,
  locked,
  children,
}: {
  label: MessageDescriptor;
  locked?: boolean;
  children: ReactNode;
}) {
  const t = useT();
  return (
    <div className="min-w-0">
      <dt className="ui-label flex items-center gap-1.5">
        {t(label)}
        {locked ? (
          <span title={t(SE.fixed)} className="inline-flex">
            <Lock aria-hidden="true" className="size-3" />
            <span className="sr-only">{t(SE.fixed)}</span>
          </span>
        ) : null}
      </dt>
      <dd className="mt-2 flex min-h-9 flex-wrap items-center gap-2.5 text-base font-semibold tracking-tight">
        {children}
      </dd>
    </div>
  );
}

/** The square an icon sits in, before a value. */
function IconTile({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
      <Icon aria-hidden="true" className="size-4.5" />
    </span>
  );
}

const CARD = "rounded-lg border bg-surface text-surface-foreground";

/** A card of facts, with the way to change them at its end. */
function FactsCard({ children, edit }: { children: ReactNode; edit?: ReactNode }) {
  return (
    <div className={cn(CARD, "flex flex-wrap items-start gap-x-8 gap-y-5 px-6 py-5")}>
      <dl className="flex min-w-0 flex-1 flex-wrap gap-x-12 gap-y-5">{children}</dl>
      {edit}
    </div>
  );
}

/** Fields of the event in a dialog. It closes once saved. */
function EventDialog({
  open,
  onOpenChange,
  title,
  fields,
  confirmSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  fields: FieldDesc[];
  confirmSave?: EntityEditorProps["confirmSave"];
}) {
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const qc = useQueryClient();
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={title} size="lg">
      {open ? (
        <EntityEditor
          entityName="Event"
          schemaVersion={Event.schemaVersion}
          schema={Event.schema}
          fields={fields}
          resource={ctx.event as unknown as Resource}
          bare
          locales={ctx.locales}
          defaultLocale={ctx.defaultLocale}
          canWrite={can("settings:manage")}
          canTranslate={can("translations:write")}
          confirmSave={confirmSave}
          update={(id, patch, ifMatch) =>
            api.events.update(id, patch as never, { ifMatch }) as unknown as Promise<Resource>
          }
          reload={(id) => api.events.get(id) as unknown as Promise<Resource>}
          onSaved={async () => {
            await qc.invalidateQueries({ queryKey: contentKeys.events(org.id) });
            onOpenChange(false);
          }}
        />
      ) : null}
    </Dialog>
  );
}

/** Whether a text of the event is written in each of its languages. */
function WrittenIn({ value }: { value: unknown }) {
  const t = useT();
  const { locale: ui } = useI18n();
  const ctx = useEventCtx();
  const texts = (value ?? {}) as Record<string, string>;
  return (
    <span className="flex flex-wrap gap-1.5">
      {ctx.locales.map((l) => {
        const done = !!texts[l]?.trim();
        const label = t(done ? SE.written : SE.missing, { language: languageName(l, ui) });
        return (
          <Badge
            key={l}
            tone={done ? "success" : "warning"}
            title={label}
            className="gap-1 font-mono uppercase"
            data-written={done}
          >
            {done ? <Check aria-hidden="true" /> : <Circle aria-hidden="true" />}
            <span aria-hidden="true">{l}</span>
            <span className="sr-only">{label}</span>
          </Badge>
        );
      })}
    </span>
  );
}

/** The event's languages, the default first, each with how much of the content it holds. */
function Languages() {
  const t = useT();
  const f = useFormat();
  const { locale: ui } = useI18n();
  const { org } = useOrg();
  const ctx = useEventCtx();
  // Left out when it cannot be read: the languages show without their bars.
  const progress = useQuery({ ...translationProgressQuery(org.id, ctx.event.id), retry: false });
  return (
    <ul className="grid min-w-0 flex-1 grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-3">
      {ctx.locales.map((l) => {
        const counts = progress.data?.locales.find((x) => x.locale === l)?.counts;
        const name = languageName(l, ui);
        return (
          <li
            key={l}
            className="flex min-w-0 items-center gap-3 rounded-md border px-3.5 py-3"
            data-testid={`language-${l}`}
          >
            <span
              aria-hidden="true"
              className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary font-mono text-xs font-medium text-primary-foreground uppercase"
            >
              {l}
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-1.5">
              <span className="flex items-center gap-1.5 font-semibold">
                <span className="truncate">{name}</span>
                {l === ctx.defaultLocale ? (
                  <span title={t(SE.defaultLanguage)} className="inline-flex">
                    <Star aria-hidden="true" className="size-3.5 fill-current" />
                    <span className="sr-only">{t(SE.defaultLanguage)}</span>
                  </span>
                ) : null}
                {counts ? (
                  <span className="ms-auto text-sm font-medium text-muted-foreground tabular-nums">
                    {f.percent(counts.total ? counts.current / counts.total : 1)}
                  </span>
                ) : null}
              </span>
              {counts ? (
                <Progress
                  value={counts.current}
                  max={Math.max(counts.total, 1)}
                  label={name}
                  tone={counts.current < counts.total ? "warning" : "default"}
                />
              ) : null}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** The event's editions, the latest first, each a link to its overview. */
function Editions() {
  const t = useT();
  const f = useFormat();
  const { locale: ui } = useI18n();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const editions = useMemo(
    () => [...ctx.editions].sort((a, b) => (b.startsOn ?? "").localeCompare(a.startsOn ?? "")),
    [ctx.editions],
  );
  if (!editions.length)
    return <p className={cn(CARD, "px-6 py-5 text-sm text-muted-foreground")}>{t(EV.noEdition)}</p>;
  return (
    <ul className={cn(CARD, "divide-y overflow-hidden")}>
      {editions.map((e) => {
        const current = e.id === ctx.currentEdition?.id;
        const days = editionDays(e);
        return (
          <li key={e.id}>
            <Link
              to="/o/$org/e/$event/ed/$edition"
              params={{ org: org.slug, event: ctx.event.slug, edition: e.id }}
              className={cn(
                "flex flex-wrap items-center gap-x-3.5 gap-y-1.5 px-4 py-3.5 transition-colors hover:bg-muted/50 motion-reduce:transition-none",
                "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset",
              )}
              data-testid={`edition-${e.id}`}
            >
              <Dot tone={current ? "success" : "muted"} />
              <span className="flex min-w-36 items-center gap-2.5 font-semibold">
                {pickText(e.name, [ui, ...ctx.locales]) ?? e.startsOn ?? e.id.slice(0, 8)}
                {current ? <Badge tone="primary">{t(SE.current)}</Badge> : null}
              </span>
              <span className="flex min-w-52 flex-1 items-center gap-2 text-sm text-muted-foreground">
                {days ? (
                  <>
                    <CalendarDays aria-hidden="true" className="size-3.5 shrink-0" />
                    {f.dateRange(...days)}
                    <span className="text-xs">
                      {t(DB.dayCount, { count: dayCount(days[0], days[1]) })}
                    </span>
                  </>
                ) : null}
              </span>
              <PhaseBadge edition={e} />
              <CardChevron />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

const dayCount = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;

/** One of the two words the event has for its activities. */
function Word({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex h-8 items-center rounded-md border border-dashed border-border-strong px-3">
      {children}
    </span>
  );
}

export function EventSettingsScreen() {
  const t = useT();
  const { locale: ui } = useI18n();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const venue = isVenue(ctx.event);
  const paths = eventSettingsPaths(org.slug, ctx.event.slug);
  const [editing, setEditing] = useState<Editing>(null);
  const confirmLanguages = useConfirmLanguages();
  useDocumentTitle(t(ES.title));
  const fields = useMemo(() => {
    const event = eventFields(ctx.event, ctx.editions, ctx.locales);
    const pick = (list: FieldDesc[], ...names: string[]) =>
      list.filter((x) => names.includes(x.name));
    return {
      name: pick(event, "name"),
      languages: pick(event, "locales"),
      current: pick(event, "currentEditionId"),
      names: pick(describeEntity(Event.schema), "activityName", "activityNamePlural"),
    };
  }, [ctx.event, ctx.editions, ctx.locales]);
  const manage = can("settings:manage");
  // A translator writes the event's texts in the other languages.
  const texts = manage || can("translations:write");
  const close = (open: boolean) => setEditing(open ? editing : null);
  const edit = (what: Editing) => <EditButton onClick={() => setEditing(what)} />;
  const texted = [ui, ...ctx.locales];
  const one = pickText(ctx.event.activityName, texted);
  const many = pickText(ctx.event.activityNamePlural, texted);
  const venueEdition: EditionResource | undefined = ctx.currentEdition ?? ctx.editions[0];
  const chosen = ctx.editions.find((e) => e.id === ctx.event.currentEditionId);
  return (
    <>
      <PageHeader title={t(ES.title)} description={manage ? undefined : t(EV.readOnly)} />
      <div className="flex flex-col gap-8">
        <Section title={t(SE.event)} testId="settings-event">
          <FactsCard edit={texts ? edit("name") : null}>
            <Fact label={SE.name}>
              {pickText(ctx.event.name, texted) || ctx.event.slug}
              <WrittenIn value={ctx.event.name} />
            </Fact>
            <Fact label={SE.slug} locked>
              <span className="rounded-sm bg-muted px-2.5 py-1 font-mono text-sm font-medium tracking-normal">
                {ctx.event.slug}
              </span>
            </Fact>
            <Fact label={SE.runs} locked>
              <IconTile icon={venue ? Building2 : CalendarDays} />
              {t(venue ? EV.venueLabel : EV.datedLabel)}
            </Fact>
          </FactsCard>
        </Section>

        <Section title={t(SE.languages)} testId="settings-languages">
          <div className={cn(CARD, "flex flex-wrap items-start gap-x-8 gap-y-4 p-4")}>
            <Languages />
            {manage ? <span className="pe-2 pt-1">{edit("languages")}</span> : null}
          </div>
        </Section>

        {venue ? (
          <Section title={t(SE.time)} testId="settings-time">
            <FactsCard edit={manage && venueEdition ? edit("time") : null}>
              <Fact label={DB.timeZone}>
                <IconTile icon={Globe} />
                {venueEdition?.timeZone ?? ctx.timeZone}
              </Fact>
              <Fact label={DB.dayStartsAt}>
                <IconTile icon={Sunrise} />
                <span className="tabular-nums">{venueEdition?.dayStartsAt ?? "00:00"}</span>
              </Fact>
            </FactsCard>
          </Section>
        ) : (
          <Section
            title={t(SE.editions)}
            testId="settings-editions"
            actions={
              manage ? (
                <>
                  {ctx.editions.length ? (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setEditing("current")}
                      data-testid="current-edition"
                    >
                      <span className="font-normal text-muted-foreground">{t(SE.current)}</span>
                      <span>
                        {chosen
                          ? (pickText(chosen.name, texted) ?? chosen.startsOn ?? "")
                          : t(EV.currentAutomatic)}
                      </span>
                      <ChevronsUpDown aria-hidden="true" className="text-muted-foreground" />
                    </Button>
                  ) : null}
                  <Button asChild variant="outline" size="sm">
                    <Link
                      to="/o/$org/e/$event/editions/new"
                      params={{ org: org.slug, event: ctx.event.slug }}
                    >
                      <Plus aria-hidden="true" />
                      {t(EV.newEdition)}
                    </Link>
                  </Button>
                </>
              ) : null
            }
          >
            <Editions />
          </Section>
        )}

        <Section
          title={t(SE.activities)}
          testId="settings-activities"
          actions={
            can("content:write") ? (
              <Button asChild variant="outline" size="sm">
                <Link to={`${paths.activities}/new`}>
                  <Plus aria-hidden="true" />
                  {t(TY.add)}
                </Link>
              </Button>
            ) : null
          }
        >
          <div className={cn(CARD, "overflow-hidden")}>
            <div className="flex flex-wrap items-start gap-x-8 gap-y-5 px-6 py-5">
              <dl className="min-w-0 flex-1">
                <Fact label={TY.names}>
                  <Word>{one ?? t(SE.activity)}</Word>
                  <span aria-hidden="true" className="font-normal text-muted-foreground">
                    /
                  </span>
                  <Word>{many ?? t(SE.activityMany)}</Word>
                  {one || many ? null : <Badge>{t(SE.standard)}</Badge>}
                </Fact>
                <dd className="mt-2 text-sm text-muted-foreground">{t(TY.namesHelp)}</dd>
              </dl>
              {texts ? edit("names") : null}
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t bg-background/60 px-6 py-3">
              <h3 className="ui-label flex items-center gap-2">
                <Shapes aria-hidden="true" className="size-3.5" />
                {t(TY.types)}
              </h3>
              <p className="text-sm text-muted-foreground">{t(TY.typesHelp)}</p>
            </div>
            <TypesList />
          </div>
        </Section>
      </div>

      <EventDialog
        open={editing === "name"}
        onOpenChange={close}
        title={t(SE.event)}
        fields={fields.name}
      />
      <EventDialog
        open={editing === "languages"}
        onOpenChange={close}
        title={t(SE.languages)}
        fields={fields.languages}
        confirmSave={confirmLanguages}
      />
      <EventDialog
        open={editing === "current"}
        onOpenChange={close}
        title={t(SE.currentEdition)}
        fields={fields.current}
      />
      <EventDialog
        open={editing === "names"}
        onOpenChange={close}
        title={t(TY.names)}
        fields={fields.names}
      />
      {venueEdition ? (
        <EditionDialog
          open={editing === "time"}
          onOpenChange={close}
          edition={venueEdition}
          title={t(SE.time)}
        />
      ) : null}
    </>
  );
}

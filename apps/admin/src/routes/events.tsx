/** The organization's events, and the event and edition forms (generated from Event and Edition). */
import { msg } from "@openodeon/i18n";
import { Edition, Event } from "@openodeon/schema";
import type { EditionResource } from "@openodeon/sdk";
import { Button, Card, cn, Dialog, EmptyState, Field } from "@openodeon/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Navigate, useNavigate } from "@tanstack/react-router";
import { CalendarDays, Plus } from "lucide-react";
import { useContext, useMemo } from "react";
import { api } from "../api/client.ts";
import { useOrg } from "../auth/session.tsx";
import { allEditionsQuery, contentKeys, eventsQuery } from "../content/queries.ts";
import { usageQuery } from "./queries.ts";
import {
  currentEdition,
  editionDays,
  eventLocales,
  isVenue,
  listAll,
  pickText,
  useEventCtx,
  useOptionalEventCtx,
} from "../content/context.tsx";
import { E, EntityEditor } from "../content/editor.tsx";
import type { Resource } from "../content/resources.ts";
import { describeEntity, describeZodField, type FieldDesc } from "../forms/describe.ts";
import { outsideEdition } from "../forms/edition-days.ts";
import { FieldRow, type CustomRow, type Values } from "../forms/schema-form.tsx";
import { M, type FormErrors } from "../forms/validate.ts";
import { EditLocale, useLabel } from "../forms/widget.ts";
import { browserTimeZone } from "../forms/time.ts";
import { useFormat } from "../i18n/format.ts";
import { languageName, useI18n, useT } from "../i18n/i18n.tsx";
import {
  Loading,
  LoadError,
  PageHeader,
  PrimaryActionButton,
  useDocumentTitle,
} from "../shell/page.tsx";
import { ES, EventSettingsTabs } from "../event-settings/tabs.tsx";
import { PR, useContactUrl } from "../shell/products.tsx";
import { CardChevron } from "./link-card.tsx";

const EV = {
  title: msg("admin.events.title", "Events"),
  none: msg("admin.events.none", "No event yet."),
  noneHelp: msg("admin.events.none_help", "Create the first event, then its first edition."),
  new: msg("admin.events.new", "New event"),
  editions: msg(
    "admin.events.editions",
    "{count, plural, =0 {No edition} one {# edition} other {# editions}}",
  ),
  noEdition: msg("admin.events.no_edition", "No edition yet."),
  createEdition: msg("admin.events.create_edition", "Create the first edition"),
  settings: msg("admin.events.settings", "Event settings"),
  newEdition: msg("admin.events.new_edition", "New edition"),
  firstEdition: msg(
    "admin.events.first_edition",
    "This event has no edition yet. Create one to add content.",
  ),
  editionSettings: msg("admin.events.edition_settings", "Edition settings"),
  editionNameHelp: msg(
    "admin.events.edition_name_help",
    "What tells this edition apart from the others, like 2027 or Summer 2027.",
  ),
  editionNameSameTitle: msg(
    "admin.events.edition_name_same.title",
    "Name the edition like the event?",
  ),
  editionNameSameBody: msg(
    "admin.events.edition_name_same.body",
    "The event and this edition would both be called {event}, and they are shown together. A year or a date, like 2027, tells its editions apart.",
  ),
  languages: msg("admin.events.languages", "Languages: {list}"),
  zone: msg("admin.events.zone", "Time zone: {zone}"),
  readOnly: msg("admin.events.read_only", "Only owners and admins change event settings."),
  slugHelp: msg(
    "admin.events.slug_help",
    "The event's short name in web addresses and in the API, like summer-fest: lowercase letters, digits and dashes.",
  ),
  slugHelpNew: msg(
    "admin.events.slug_help_new",
    "The event's short name in web addresses and in the API, like summer-fest: lowercase letters, digits and dashes. The event's address on this install is made from it, and it cannot be changed afterwards, so choose the name you want people to see.",
  ),
  defaultLocaleHelp: msg(
    "admin.events.default_locale_help",
    "The language texts are written in first. Visitors read it when a text has no translation in their language.",
  ),
  enabledLocalesHelp: msg(
    "admin.events.enabled_locales_help",
    "Every language the content is published in, the default language included.",
  ),
  removeLanguagesTitle: msg("admin.events.remove_languages.title", "Remove {languages}?"),
  removeLanguagesBody: msg(
    "admin.events.remove_languages.body",
    "Texts already written in {languages} stay stored, but the admin no longer shows them and they cannot be edited until the language is added back.",
  ),
  changeDefaultTitle: msg(
    "admin.events.change_default.title",
    "Change the default language to {language}?",
  ),
  changeDefaultBody: msg(
    "admin.events.change_default.body",
    "{language} becomes the language texts are written in first, and the one visitors read when a text has no translation in theirs. Texts not yet written in {language} show as missing until they are.",
  ),
  sessionsOutsideTitle: msg(
    "admin.events.sessions_outside.title",
    "{count, plural, one {# session is outside these dates} other {# sessions are outside these dates}}",
  ),
  sessionsOutsideBody: msg(
    "admin.events.sessions_outside.body",
    "{count, plural, one {It keeps its day and time and stays} other {They keep their day and time and stay}} in the edition, outside its new dates ({first} to {last}). Save the dates and move {count, plural, one {the session} other {the sessions}} afterwards, or keep editing.",
  ),
  saveAnyway: msg("admin.events.save_anyway", "Save anyway"),
  currentAutomatic: msg("admin.events.current_edition.automatic", "Automatic, by dates"),
  venueEditionHelp: msg(
    "admin.events.venue_edition_help",
    "A venue's programme runs all year: its shows are dated in this time zone, and its days start at this local time.",
  ),
  datedLabel: msg("admin.events.dated.label", "Dated editions"),
  datedHelp: msg(
    "admin.events.dated.help",
    "Runs on set dates, with a new edition each time: festivals, conferences, match days. The apps count down to it and move through before, during and after.",
  ),
  venueLabel: msg("admin.events.venue.label", "Year-round venue"),
  venueHelp: msg(
    "admin.events.venue.help",
    "Open all year with a rolling programme and no fixed dates: concert halls, clubs, theatres. Its programme is organised into seasons, not editions.",
  ),
};

/** Help the event form adds to fields the schema describes without any. */
const LOCALE_HELP: Record<string, typeof EV.slugHelp> = {
  defaultLocale: EV.defaultLocaleHelp,
  enabledLocales: EV.enabledLocalesHelp,
};

/**
 * The event form's fields. The current edition is a choice among the event's editions, with
 * "automatic" for none; a new event has no edition to choose, nor has a venue, so neither has such
 * a field. How it runs is chosen once: a stored event shows it read-only. A new event also has its
 * venue edition's settings (`edition`), which `kindRow` shows for a venue only.
 */
function eventFields(
  event: { perpetual: boolean } | undefined,
  editions: readonly EditionResource[],
  locales: readonly string[],
): FieldDesc[] {
  const fields = describeEntity(Event.schema).flatMap((f): FieldDesc[] => {
    // Chosen once: the event's address on the install is made from it, and neither changes.
    if (f.name === "slug") {
      return [event ? { ...f, help: EV.slugHelp, readOnly: true } : { ...f, help: EV.slugHelpNew }];
    }
    // What the event calls its activities is set in the Activities tab, beside their types.
    if (f.name === "activityName" || f.name === "activityNamePlural") return [];
    if (f.name === "perpetual") return [event ? { ...f, readOnly: true } : f];
    if (f.name === "currentEditionId") {
      if (!editions.length || isVenue(event as never)) return [];
      const options = editions.map((e) => ({
        value: e.id,
        label: { text: pickText(e.name, locales) ?? e.startsOn ?? e.id },
      }));
      return [{ ...f, kind: "enum", options, emptyLabel: EV.currentAutomatic }];
    }
    if (f.name !== "locales") return [f];
    return [
      {
        ...f,
        fields: f.fields?.map((s) =>
          LOCALE_HELP[s.name] ? { ...s, help: LOCALE_HELP[s.name] } : s,
        ),
      },
    ];
  });
  if (event) return fields;
  const shape = Edition.schema.shape;
  const edition: FieldDesc = {
    name: "edition",
    kind: "object",
    label: EV.settings,
    translatable: false,
    required: false,
    multiple: false,
    fields: [
      describeZodField("timeZone", shape.timeZone)!,
      describeZodField("dayStartsAt", shape.dayStartsAt)!,
    ],
  };
  return [...fields, edition];
}

/**
 * How a new event runs, as dated editions or as a year-round venue (`perpetual`), and for a venue
 * the settings of the edition made with it: its time zone (the browser's to start with) and the
 * local time its days start at.
 */
function kindRow(fields: FieldDesc[], locales: string[]): CustomRow {
  const perpetual = fields.find((f) => f.name === "perpetual")!;
  const edition = fields.find((f) => f.name === "edition");
  return {
    covers: ["perpetual", "edition"],
    validate: (values): FormErrors =>
      values.perpetual === true && !(values.edition as Values | undefined)?.timeZone
        ? { edition: { message: M.required } }
        : {},
    render: ({ values, set, errors, disabled }) => (
      <KindFields
        perpetual={perpetual}
        edition={edition}
        values={values}
        set={set}
        errors={errors}
        disabled={disabled}
        locales={locales}
      />
    ),
  };
}

const RUN_OPTIONS = [
  { value: false, label: EV.datedLabel, help: EV.datedHelp },
  { value: true, label: EV.venueLabel, help: EV.venueHelp },
] as const;

function KindFields({
  perpetual,
  edition,
  values,
  set,
  errors,
  disabled,
  locales,
}: {
  perpetual: FieldDesc;
  edition: FieldDesc | undefined;
  values: Values;
  set: (name: string, value: unknown) => void;
  errors: FormErrors;
  disabled: boolean;
  locales: string[];
}) {
  const t = useT();
  const label = useLabel();
  const locale = useContext(EditLocale) ?? locales[0] ?? "";
  const current = (values.edition ?? {}) as Values;
  const selected = values.perpetual === true;
  const locked = disabled || !!perpetual.readOnly;
  return (
    <>
      <Field
        group
        label={label(perpetual.label)}
        help={perpetual.help ? label(perpetual.help) : undefined}
        error={errors.perpetual ? t(errors.perpetual.message) : undefined}
      >
        <div className="flex flex-col gap-2">
          {RUN_OPTIONS.map((o) => (
            <label
              key={String(o.value)}
              className={cn(
                "flex gap-3 rounded-lg border p-3",
                selected === o.value ? "border-primary ring-1 ring-primary" : "border-input",
                locked ? "opacity-70" : "cursor-pointer hover:bg-muted/40",
              )}
            >
              <input
                type="radio"
                name="perpetual"
                className="mt-1 shrink-0"
                checked={selected === o.value}
                disabled={locked}
                onChange={() => {
                  set("perpetual", o.value);
                  set("edition", o.value && edition ? { timeZone: browserTimeZone() } : undefined);
                }}
              />
              <span className="flex flex-col gap-0.5">
                <span className="text-sm font-medium">{t(o.label)}</span>
                <span className="text-[0.8125rem] leading-snug text-muted-foreground">
                  {t(o.help)}
                </span>
              </span>
            </label>
          ))}
        </div>
      </Field>
      {edition && values.perpetual === true ? (
        <fieldset className="flex flex-col gap-5 border-t pt-5">
          <legend className="float-start mb-1 text-sm text-muted-foreground">
            {t(EV.venueEditionHelp)}
          </legend>
          {edition.fields!.map((f) => (
            <FieldRow
              key={f.name}
              field={f}
              value={current[f.name]}
              onChange={(v) => set("edition", { ...current, [f.name]: v })}
              error={f.name === "timeZone" ? errors.edition : undefined}
              locales={locales}
              locale={locale}
              disabled={disabled}
            />
          ))}
        </fieldset>
      ) : null}
    </>
  );
}

type Locales = { defaultLocale?: string; enabledLocales?: string[] } | undefined;

export function EventsPage() {
  const t = useT();
  const f = useFormat();
  const { locale } = useI18n();
  const { org, can } = useOrg();
  useDocumentTitle(t(EV.title));
  const events = useQuery(eventsQuery(org.id));
  const editions = useQuery(allEditionsQuery(org.id));
  const canManage = can("settings:manage");
  // Under the usage screen's key. Without a limit on events (every self-hosted install), nothing
  // changes; at it, the way to a new event is the way to more of them.
  const usage = useQuery({ ...usageQuery(org.id), enabled: canManage });
  const eventLimit = usage.data?.limits.events ?? null;
  const atLimit = eventLimit !== null && usage.data!.usage.events >= eventLimit;
  // The cards show their current edition and its dates: both lists load before they show.
  if (events.isLoading || editions.isLoading) return <Loading shape="cards" />;
  if (events.error) return <LoadError error={events.error} retry={() => events.refetch()} />;
  const list = events.data ?? [];
  // Without the editions (their list failed), the cards fall back to the slugs and say nothing
  // about editions.
  const editionsKnown = Boolean(editions.data);
  return (
    <>
      <PageHeader
        title={t(EV.title)}
        primaryAction={
          canManage && !atLimit ? (
            <PrimaryActionButton asChild>
              <Link to="/o/$org/events/new" params={{ org: org.slug }}>
                <Plus aria-hidden="true" />
                <span>{t(EV.new)}</span>
              </Link>
            </PrimaryActionButton>
          ) : null
        }
      />
      {canManage && atLimit ? <EventsUsedUp /> : null}
      {list.length === 0 ? (
        <EmptyState icon={<CalendarDays />} title={t(EV.none)} description={t(EV.noneHelp)} />
      ) : (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {list.map((e) => {
            const eds = (editions.data ?? []).filter((x) => x.eventId === e.id);
            // The current edition, as the server names it; else the latest.
            const latest = currentEdition(e, eds) ?? eds[0];
            const days = latest && editionDays(latest);
            // A venue's one edition is the event: its card speaks of no edition.
            const venue = isVenue(e);
            const name = pickText(e.name, [locale, ...eventLocales(e)]) || e.slug;
            return (
              <li key={e.id}>
                {/* The title's link covers the card; the edition link of an event without one
                    sits above it. */}
                <Card
                  className={cn(
                    "group relative flex h-full items-start gap-3 p-4",
                    "transition-colors hover:bg-muted motion-reduce:transition-none",
                    "has-[[data-card-link]:focus-visible]:ring-2 has-[[data-card-link]:focus-visible]:ring-ring has-[[data-card-link]:focus-visible]:ring-offset-2 has-[[data-card-link]:focus-visible]:ring-offset-background",
                  )}
                >
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <Link
                      to={latest ? "/o/$org/e/$event/ed/$edition" : "/o/$org/e/$event"}
                      params={{ org: org.slug, event: e.slug, edition: latest?.id ?? "" }}
                      data-card-link=""
                      className="text-base font-semibold break-words outline-none after:absolute after:inset-0 after:rounded-lg after:content-['']"
                    >
                      {name}
                    </Link>
                    {name !== e.slug ? (
                      <p className="font-mono text-xs text-muted-foreground">{e.slug}</p>
                    ) : null}
                    {days ? (
                      <p className="text-sm text-muted-foreground">{f.dateRange(...days)}</p>
                    ) : latest || venue ? null : editionsKnown ? (
                      <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
                        {t(EV.noEdition)}
                        {canManage ? (
                          <Link
                            to="/o/$org/e/$event/editions/new"
                            params={{ org: org.slug, event: e.slug }}
                            className="relative z-10 font-medium text-foreground underline-offset-4 hover:underline focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                          >
                            {t(EV.createEdition)}
                          </Link>
                        ) : null}
                      </p>
                    ) : null}
                    <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                      {eds.length && !venue ? (
                        <span>{t(EV.editions, { count: eds.length })}</span>
                      ) : null}
                      {latest ? <span>{t(EV.zone, { zone: latest.timeZone })}</span> : null}
                      <span>
                        {t(EV.languages, {
                          list: f.list(eventLocales(e).map((l) => languageName(l, locale))),
                        })}
                      </span>
                    </p>
                  </div>
                  <CardChevron className="mt-1" />
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

/** In place of "New event" when the organization has as many events as its plan allows. */
function EventsUsedUp() {
  const t = useT();
  const { org } = useOrg();
  const href = useContactUrl({ org: org.slug });
  return (
    <p className="mb-4 text-sm text-muted-foreground" data-testid="events-used-up">
      {t(PR.eventsUsed)}
      {href ? (
        <>
          {" "}
          <a href={href} className="font-medium text-foreground underline-offset-4 hover:underline">
            {t(PR.moreEvents)}
          </a>
        </>
      ) : null}
    </p>
  );
}

export function EventFormPage({ eventSlug }: { eventSlug?: string }) {
  const t = useT();
  const f = useFormat();
  const { locale: adminLocale } = useI18n();
  const { org, can } = useOrg();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const events = useQuery(eventsQuery(org.id));
  const ctx = useOptionalEventCtx();
  const ctxEvent = eventSlug ? ctx?.event : undefined;
  const ctxEditions = eventSlug ? ctx?.editions : undefined;
  const ctxLocales = ctx?.locales;
  const fields = useMemo(
    () => eventFields(ctxEvent, ctxEditions ?? [], ctxLocales ?? []),
    [ctxEvent, ctxEditions, ctxLocales],
  );
  const custom = useMemo(
    () => ({ perpetual: kindRow(fields, ctxLocales ?? []) }),
    [fields, ctxLocales],
  );
  // Removing a language hides its texts from every editor, and a new default language changes
  // what counts as missing: neither shows on this form, so both are confirmed before saving.
  const confirmLanguages = (values: Values, stored: Resource | undefined) => {
    const before = stored?.locales as Locales;
    const after = values.locales as Locales;
    if (!before || !after) return null;
    const names = (tags: string[]) => f.list(tags.map((l) => languageName(l, adminLocale)));
    const removed = (before.enabledLocales ?? []).filter(
      (l) => !(after.enabledLocales ?? []).includes(l),
    );
    const newDefault =
      after.defaultLocale && after.defaultLocale !== before.defaultLocale
        ? languageName(after.defaultLocale, adminLocale)
        : null;
    if (!removed.length && !newDefault) return null;
    return {
      title: removed.length
        ? t(EV.removeLanguagesTitle, { languages: names(removed) })
        : t(EV.changeDefaultTitle, { language: newDefault! }),
      body: [
        ...(removed.length ? [t(EV.removeLanguagesBody, { languages: names(removed) })] : []),
        ...(newDefault ? [t(EV.changeDefaultBody, { language: newDefault })] : []),
      ],
      confirmLabel: t(E.save),
    };
  };
  const event = eventSlug ? events.data?.find((e) => e.slug === eventSlug) : undefined;
  useDocumentTitle(eventSlug ? t(EV.settings) : t(EV.new));
  if (eventSlug && events.isLoading) return <Loading shape="form" />;
  if (events.error) return <LoadError error={events.error} retry={() => events.refetch()} />;
  const locales = event ? eventLocales(event) : [];
  return (
    <>
      <PageHeader
        title={eventSlug ? t(EV.settings) : t(EV.new)}
        description={can("settings:manage") ? undefined : t(EV.readOnly)}
        // A new event is made from the list of events; an event's settings are an entry of the
        // event's own section, not a page under that list.
        back={eventSlug ? undefined : { to: `/o/${org.slug}`, label: t(EV.title) }}
      />
      {eventSlug ? <EventSettingsTabs current="general" /> : null}
      <EntityEditor
        entityName="Event"
        schemaVersion={Event.schemaVersion}
        schema={Event.schema}
        fields={fields}
        resource={event as unknown as Resource | undefined}
        base={{
          orgId: org.id,
          locales: { defaultLocale: "en", enabledLocales: ["en"] },
        }}
        locales={locales}
        defaultLocale={locales[0] ?? "en"}
        canWrite={can("settings:manage")}
        custom={custom}
        confirmSave={confirmLanguages}
        create={({ orgId: _o, ...body }) =>
          api.events.create(body as never) as unknown as Promise<Resource>
        }
        update={(id, patch, ifMatch) =>
          api.events.update(id, patch as never, { ifMatch }) as unknown as Promise<Resource>
        }
        reload={(id) => api.events.get(id) as unknown as Promise<Resource>}
        onSaved={async (saved, created) => {
          await qc.invalidateQueries({ queryKey: contentKeys.events(org.id) });
          if (created) await qc.invalidateQueries({ queryKey: contentKeys.editions(org.id) });
          const slug = String(saved.slug);
          // A venue's edition is made with it: the event's page leads to it. A dated event
          // goes on to its first edition.
          if (created)
            await navigate({
              to: saved.perpetual ? "/o/$org/e/$event" : "/o/$org/e/$event/editions/new",
              params: { org: org.slug, event: slug },
            });
        }}
      />
    </>
  );
}

/**
 * The form of an edition, or of a new one without `edition`: the page's below, and the dialog's the
 * overview opens.
 */
function EditionEditor({
  edition,
  bare,
  onSaved,
}: {
  edition: EditionResource | undefined;
  bare?: boolean;
  onSaved?: (saved: Resource, created: boolean) => void | Promise<void>;
}) {
  const t = useT();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const qc = useQueryClient();
  const venue = isVenue(ctx.event);
  // The event's name as the admin reads it; an event without one goes by its slug.
  const eventTitle = pickText(ctx.event.name, ctx.locales) || ctx.event.slug;
  // An edition is one run of the event: its name says which, and the form says so. Its dates are
  // required, but for a venue's, which has none.
  const fields = useMemo(
    () =>
      describeEntity(Edition.schema).flatMap((x): FieldDesc[] => {
        if (x.name === "startsOn" || x.name === "endsOn") {
          return venue ? [] : [{ ...x, required: true }];
        }
        if (x.name === "name") return venue ? [] : [{ ...x, help: EV.editionNameHelp }];
        return [x];
      }),
    [venue],
  );
  const f = useFormat();
  // Sessions keep their day when the edition's dates change: say how many the new dates leave out.
  // An edition named like its event is asked about too.
  const confirmDates = async (values: Values, stored: Resource | undefined) => {
    const days = (v: Values) => ({
      startsOn: String(v.startsOn ?? ""),
      endsOn: String(v.endsOn ?? ""),
      timeZone: String(v.timeZone ?? ""),
      dayStartsAt: typeof v.dayStartsAt === "string" ? v.dayStartsAt : undefined,
    });
    // The event's own name, given to the edition now (not one it already had): asked once more.
    const names = (v: unknown) =>
      Object.values((v ?? {}) as Record<string, string>).map((x) => x.trim().toLocaleLowerCase());
    const eventNames = names(ctx.event.name);
    const had = names(stored?.name);
    const sameName = names(values.name).some((n) => n && eventNames.includes(n) && !had.includes(n))
      ? {
          title: t(EV.editionNameSameTitle),
          body: [t(EV.editionNameSameBody, { event: eventTitle })],
          confirmLabel: t(EV.saveAnyway),
        }
      : null;
    if (!stored) return sameName;
    const before = days(stored);
    const after = days(values);
    if (JSON.stringify(before) === JSON.stringify(after)) return sameName;
    const sessions = await listAll(api.sessions.list as never, { edition: stored.id });
    const count = sessions.filter((s) => outsideEdition(s, after)).length;
    if (!count) return sameName;
    // Both at once: the sessions' question, with the name's under it.
    return {
      title: t(EV.sessionsOutsideTitle, { count }),
      body: [
        t(EV.sessionsOutsideBody, {
          count,
          first: f.date(after.startsOn),
          last: f.date(after.endsOn),
        }),
        ...(sameName?.body ?? []),
      ],
      confirmLabel: t(EV.saveAnyway),
    };
  };
  return (
    <EntityEditor
      entityName="Edition"
      schemaVersion={Edition.schemaVersion}
      schema={Edition.schema}
      fields={fields}
      resource={edition as unknown as Resource | undefined}
      bare={bare}
      // A new edition is in the zone of the current one, else the browser's.
      base={{
        eventId: ctx.event.id,
        timeZone: ctx.currentEdition?.timeZone ?? browserTimeZone(),
      }}
      locales={ctx.locales}
      defaultLocale={ctx.defaultLocale}
      canWrite={can("settings:manage")}
      canTranslate={can("translations:write")}
      confirmSave={venue ? undefined : confirmDates}
      create={({ eventId: _, ...body }) =>
        api.editions.create(body as never, {
          event: ctx.event.id,
        }) as unknown as Promise<Resource>
      }
      update={(id, patch, ifMatch) =>
        api.editions.update(id, patch as never, { ifMatch }) as unknown as Promise<Resource>
      }
      reload={(id) => api.editions.get(id) as unknown as Promise<Resource>}
      onSaved={async (saved, created) => {
        await qc.invalidateQueries({ queryKey: contentKeys.editions(org.id) });
        await onSaved?.(saved, created);
      }}
    />
  );
}

/** An edition's settings in a dialog, opened from its overview. It closes once saved. */
export function EditionDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const { edition } = useEventCtx();
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t(EV.editionSettings)} size="lg">
      {open ? (
        <EditionEditor edition={edition ?? undefined} bare onSaved={() => onOpenChange(false)} />
      ) : null}
    </Dialog>
  );
}

/**
 * A new edition, or a venue's one edition. A venue has one, without dates and named like the event:
 * its form is a tab of the event's settings, with the time zone and the day start.
 */
export function EditionFormPage() {
  const t = useT();
  const { org } = useOrg();
  const ctx = useEventCtx();
  const navigate = useNavigate();
  const venue = isVenue(ctx.event);
  const title = venue ? t(ES.title) : t(EV.newEdition);
  useDocumentTitle(title);
  return (
    <>
      <PageHeader title={title} />
      {venue ? <EventSettingsTabs current="edition" /> : null}
      <EditionEditor
        edition={venue ? (ctx.currentEdition ?? ctx.editions[0]) : undefined}
        onSaved={async (saved, created) => {
          if (created) {
            await navigate({
              to: "/o/$org/e/$event/ed/$edition",
              params: { org: org.slug, event: ctx.event.slug, edition: saved.id },
            });
          }
        }}
      />
    </>
  );
}

/** An event without an edition yet. */
export function EventHomePage() {
  const t = useT();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const current = ctx.currentEdition ?? ctx.editions[0];
  if (current) {
    return (
      <Navigate
        to="/o/$org/e/$event/ed/$edition"
        params={{ org: org.slug, event: ctx.event.slug, edition: current.id }}
        replace
      />
    );
  }
  return (
    <>
      <PageHeader title={<span>{ctx.event.slug}</span>} />
      <EmptyState
        icon={<CalendarDays />}
        title={t(EV.firstEdition)}
        action={
          can("settings:manage") ? (
            <Button asChild>
              <Link
                to="/o/$org/e/$event/editions/new"
                params={{ org: org.slug, event: ctx.event.slug }}
              >
                <Plus aria-hidden="true" />
                {t(EV.newEdition)}
              </Link>
            </Button>
          ) : null
        }
      />
    </>
  );
}

/**
 * What is on in a session, as one part of its form: its activities in order, its participants with
 * their billing, and its label, which combine; at least one is given. Under them, the session's
 * row as lists show it: the title derived as every client derives it (`sessionTitle`), and what
 * else it names.
 */
import { Alert, Button } from "@openodeon/ui";
import { useNavigate } from "@tanstack/react-router";
import { Copy } from "lucide-react";
import { useContext, useMemo } from "react";
import { useWrite } from "../api/write.ts";
import { api } from "../api/client.ts";
import { sessionAside, sessionTitle, useEventCtx, useLookup } from "../content/context.tsx";
import type { Resource } from "../content/resources.ts";
import type { FieldDesc } from "../forms/describe.ts";
import { FieldRow, type CustomRow } from "../forms/schema-form.tsx";
import { EditLocale, useLabel, type WidgetProps } from "../forms/widget.ts";
import { OrderedRelation } from "../forms/widgets/relations.tsx";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import { ParticipantRows } from "./participants.tsx";
import { WO } from "./strings.ts";

/** The covered fields: `activityIds`, `participants` and `label`, as the schema describes them. */
export function whatIsOnRow(fields: FieldDesc[], locales: string[]): CustomRow {
  const byName = new Map(fields.map((f) => [f.name, f]));
  return {
    covers: ["activityIds", "participants", "label"],
    render: (args) => (
      <WhatIsOn
        {...args}
        activities={byName.get("activityIds")!}
        billing={byName.get("participants")!.item!.fields!.find((f) => f.name === "billing")!}
        label={byName.get("label")!}
        locales={locales}
      />
    ),
  };
}

/** The session's activities, added from those of the event, the edition's first. */
function AddActivities(props: WidgetProps) {
  const t = useT();
  return <OrderedRelation {...props} addLabel={t(WO.addActivity)} />;
}

function WhatIsOn({
  values,
  set,
  errors,
  disabled,
  activities,
  billing,
  label: labelField,
  locales,
}: Parameters<CustomRow["render"]>[0] & {
  activities: FieldDesc;
  billing: FieldDesc;
  label: FieldDesc;
  locales: string[];
}) {
  const t = useT();
  const f = useFormat();
  const label = useLabel();
  const ctx = useEventCtx();
  const locale = useContext(EditLocale) ?? locales[0] ?? "";
  const acts = useLookup("activity");
  const people = useLookup("participant");
  const parts = Array.isArray(values.participants)
    ? (values.participants as { participantId: string; billing: string }[])
    : [];
  const nothing = errors.activityIds;
  const billingOptions = (billing.options ?? []).map((o) => ({
    value: o.value,
    label: label(o.label),
  }));
  // The row in the locale being edited, then the others.
  const shownIn = [locale, ...ctx.locales.filter((l) => l !== locale)];
  const title = sessionTitle(values, acts.byId, people.byId, shownIn);
  const aside = sessionAside(values, title, acts.byId, people.byId, shownIn, f.list);
  const said = [
    aside.label ?? "",
    aside.activities.length ? f.list(aside.activities) : "",
    aside.withNames.length ? t(WO.withNames, { names: f.list(aside.withNames) }) : "",
  ].filter(Boolean);
  return (
    <fieldset className="flex min-w-0 flex-col gap-5 border-b pb-6">
      <legend className="float-start mb-1 flex w-full flex-col gap-1">
        <span className="text-base font-semibold">{t(WO.heading)}</span>
        <span className="text-sm text-muted-foreground">{t(WO.help)}</span>
      </legend>
      {nothing ? (
        <div data-testid="what-is-on-error">
          <Alert tone="danger">{t(WO.nothing)}</Alert>
        </div>
      ) : null}
      <FieldRow
        field={{ ...activities, label: WO.activities, help: WO.activitiesHelp }}
        value={values.activityIds}
        onChange={(v) => set("activityIds", v)}
        error={undefined}
        locales={locales}
        locale={locale}
        disabled={disabled}
        widget={AddActivities}
      />
      <div className="flex flex-col gap-1.5" role="group" aria-label={t(WO.participants)}>
        <span className="text-sm font-medium">{t(WO.participants)}</span>
        <span className="text-xs text-muted-foreground">{t(WO.participantsHelp)}</span>
        <ParticipantRows
          rows={parts.map((p) => ({ participantId: p.participantId, choice: p.billing }))}
          onChange={(rows) =>
            set(
              "participants",
              rows.length
                ? rows.map((r) => ({ participantId: r.participantId, billing: r.choice }))
                : undefined,
            )
          }
          choices={billingOptions}
          choiceLabel={(name) => t(WO.billingOf, { name })}
          addLabel={t(WO.addParticipant)}
          disabled={disabled}
          newChoice={parts.some((p) => p.billing === "headliner") ? "support" : "headliner"}
        />
      </div>
      <FieldRow
        field={{ ...labelField, help: WO.labelHelp }}
        value={values.label}
        onChange={(v) => set("label", v)}
        error={errors.label}
        locales={locales}
        locale={locale}
        disabled={disabled}
      />
      <div className="flex flex-col gap-1.5" data-testid="session-preview">
        <span className="text-sm font-medium">{t(WO.preview)}</span>
        <div className="rounded-md border bg-muted/40 px-3 py-2 text-sm">
          {title ? (
            <>
              <span className="block font-medium">{title}</span>
              {said.length ? (
                <span className="block text-xs text-muted-foreground">{said.join(" · ")}</span>
              ) : null}
            </>
          ) : (
            <span className="text-muted-foreground">{t(WO.previewEmpty)}</span>
          )}
        </div>
      </div>
    </fieldset>
  );
}

/** Copies a session as a draft (`POST /sessions/{id}/duplicate`) and opens the copy. */
export function DuplicateSession({
  session,
  base,
  onDone,
}: {
  session: Resource;
  base: string;
  onDone: () => Promise<void>;
}) {
  const t = useT();
  const navigate = useNavigate();
  const duplicate = useWrite({
    run: () => api.sessions.duplicate(session.id),
    done: t(WO.duplicated),
    after: async (copy) => {
      await onDone();
      await navigate({ to: `${base}/c/sessions/${copy.id}` });
    },
  });
  return (
    <Button variant="outline" disabled={duplicate.isPending} onClick={() => duplicate.mutate()}>
      <Copy aria-hidden="true" />
      {t(WO.duplicate)}
    </Button>
  );
}

/** A session's list cells: what is on, in words ("Activity, 2 of 5", "2 participants"). */
export function useWhatIsOn(sessions: readonly Resource[]) {
  const t = useT();
  const order = useMemo(() => {
    // Each activity's sessions, in time order, for "2 of 5".
    const by = new Map<string, string[]>();
    const sorted = [...sessions].sort((a, b) =>
      String(a.startsAt ?? a.day ?? "~").localeCompare(String(b.startsAt ?? b.day ?? "~")),
    );
    for (const s of sorted) {
      const first = (s.activityIds as string[] | undefined)?.[0];
      if (first) by.set(first, [...(by.get(first) ?? []), s.id]);
    }
    return by;
  }, [sessions]);
  return (s: Resource): string => {
    const ids = (s.activityIds as string[] | undefined) ?? [];
    const parts = (s.participants as unknown[] | undefined) ?? [];
    if (ids.length > 1) return t(WO.activityCount, { count: ids.length });
    if (ids.length === 1) {
      const list = order.get(ids[0]!) ?? [];
      const n = list.indexOf(s.id) + 1;
      return list.length > 1 && n > 0
        ? t(WO.activityOf, { n, count: list.length })
        : t(WO.activity);
    }
    if (parts.length) return t(WO.participantCount, { count: parts.length });
    return t(WO.labelOnly);
  };
}

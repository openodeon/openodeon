/**
 * Usage statistics, a tab of the app's settings: the app
 * document's `measurement`, chosen from its four values in a table that says what the app does
 * with each and for whom. The field is part of the app document, so the tab sits in the app's
 * layout, edits its draft and reaches phones with the next publish. The settings' top bar holds no
 * Publish (their other tabs are saved apart from the draft), so the tab says so beside its field,
 * with the app's published state and Publish (`AppPublishRow`). `app:write` changes it.
 */
import { msg, type MessageDescriptor } from "@openodeon/i18n";
import {
  App,
  APP_MEASUREMENT_DEFAULT,
  APP_MEASUREMENTS,
  type AppMeasurement,
} from "@openodeon/schema";
import { Alert, Table, TBody, Td, Th, THead, Tr } from "@openodeon/ui";
import { useId } from "react";
import { describeEntity } from "../../forms/describe.ts";
import { useLabel } from "../../forms/widget.ts";
import { useT } from "../../i18n/i18n.tsx";
import { PageHeader, useDocumentTitle } from "../../shell/page.tsx";
import { useAppActions, useAppDraft, useOpenApp } from "../draft/context.tsx";
import { useAppAccess } from "../shell/access.ts";
import { AppPublishRow } from "../shell/header.tsx";
import { ShareApp } from "./share-app.tsx";
import { AppSettingsTabs, AS, Panel } from "./shared.tsx";

export const AM = {
  fieldHelp: msg(
    "admin.app.settings.measurement.help",
    "Counting stores data on the phone, which the law of some countries allows without asking and others only after a yes. You know where the event is and who its visitors are, so you choose.",
  ),
  colValue: msg("admin.app.settings.measurement.col.value", "Choice"),
  colApp: msg("admin.app.settings.measurement.col.app", "What the app does"),
  colFor: msg("admin.app.settings.measurement.col.for", "For"),
  app: {
    choice: msg(
      "admin.app.settings.measurement.app.choice",
      "Counts, and its settings screen has a switch to turn counting off.",
    ),
    always: msg("admin.app.settings.measurement.app.always", "Counts, with no switch."),
    ask: msg(
      "admin.app.settings.measurement.app.ask",
      "Asks once at first launch and counts only after a yes. The switch is in its settings.",
    ),
    off: msg("admin.app.settings.measurement.app.off", "Counts nothing."),
  } satisfies Record<AppMeasurement, MessageDescriptor>,
  for: {
    choice: msg(
      "admin.app.settings.measurement.for.choice",
      "The default. What France and the United Kingdom require.",
    ),
    always: msg(
      "admin.app.settings.measurement.for.always",
      "A country whose law asks for no way to object.",
    ),
    ask: msg(
      "admin.app.settings.measurement.for.ask",
      "A country with no exemption for audience measurement, Germany for one.",
    ),
    off: msg("admin.app.settings.measurement.for.off", "An event that wants no counts."),
  } satisfies Record<AppMeasurement, MessageDescriptor>,
  always: msg(
    "admin.app.settings.measurement.always",
    "“Always counted” is your call, to make with your own legal counsel. openodeon does not check which law applies to your event.",
  ),
  alwaysChosen: msg(
    "admin.app.settings.measurement.always_chosen",
    "The app counts without a way to turn it off. Make sure your counsel has confirmed that the law where the event is allows this.",
  ),
  publish: msg(
    "admin.app.settings.measurement.publish",
    "Phones get the change with the next publish of the app. Installs, their platforms and favorites are counted whatever the choice.",
  ),
  readOnly: msg(
    "admin.app.settings.measurement.read_only",
    "Your role can read this setting but not change it.",
  ),
};

/** The field as the app document's schema describes it: its label and its four values' labels. */
const FIELD = describeEntity(App.schema).find((f) => f.name === "measurement")!;

export function AppMeasurementScreen() {
  const t = useT();
  const label = useLabel();
  const app = useAppDraft();
  const actions = useAppActions();
  const disabled = useAppAccess() !== "edit";
  const name = useId();
  useOpenApp();
  useDocumentTitle(t(AS.tabStatistics));
  const value = (
    APP_MEASUREMENTS.includes(app.measurement as AppMeasurement)
      ? app.measurement
      : APP_MEASUREMENT_DEFAULT
  ) as AppMeasurement;
  const valueLabel = (v: AppMeasurement) =>
    label(FIELD.options?.find((o) => o.value === v)?.label) || v;
  return (
    <>
      <PageHeader title={t(AS.title)} actions={<ShareApp />} />
      <AppSettingsTabs current="statistics" />
      <div className="flex max-w-3xl flex-col gap-5">
        {disabled ? <Alert tone="info">{t(AM.readOnly)}</Alert> : null}
        <Panel title={label(FIELD.label)} description={t(AM.fieldHelp)} testId="app-measurement">
          <fieldset disabled={disabled} className="min-w-0">
            <legend className="sr-only">{label(FIELD.label)}</legend>
            <Table>
              <THead>
                <Tr>
                  <Th scope="col">{t(AM.colValue)}</Th>
                  <Th scope="col">{t(AM.colApp)}</Th>
                  <Th scope="col">{t(AM.colFor)}</Th>
                </Tr>
              </THead>
              <TBody>
                {APP_MEASUREMENTS.map((v) => (
                  <Tr key={v} data-selected={v === value}>
                    <Td className="align-top">
                      <label className="flex min-w-44 items-start gap-2 py-0.5 font-medium">
                        <input
                          type="radio"
                          name={name}
                          value={v}
                          checked={v === value}
                          disabled={disabled}
                          onChange={() => actions.update({ measurement: v })}
                          className="mt-0.5 size-4 accent-primary"
                        />
                        {valueLabel(v)}
                      </label>
                    </Td>
                    <Td className="align-top text-muted-foreground">{t(AM.app[v])}</Td>
                    <Td className="align-top text-muted-foreground">{t(AM.for[v])}</Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          </fieldset>
          {value === "always" ? <Alert tone="warning">{t(AM.alwaysChosen)}</Alert> : null}
          <p className="text-sm">{t(AM.always)}</p>
          <AppPublishRow>{t(AM.publish)}</AppPublishRow>
        </Panel>
      </div>
    </>
  );
}

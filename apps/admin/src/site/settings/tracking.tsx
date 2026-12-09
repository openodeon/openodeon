/**
 * Tracking, a tab of the site's settings: the site's own usage statistics, the
 * analytics and advertising tools of the site, the text of the consent banner and the privacy
 * policy it links to.
 *
 * A tracker is a tool and the identifier its vendor gives, never a script: the site loads the
 * vendor's own script from the vendor. A value that is not of the tool's shape stays in its field
 * with its error and never reaches the draft, so the draft holds trackers that work.
 */
import { msg, type MessageDescriptor } from "@openodeon/i18n";
import { newBlockId } from "@openodeon/document";
import {
  consentCategories,
  normalizeTrackerHost,
  normalizeTrackerValue,
  Site,
  TRACKER_KIND_LIST,
  TRACKER_KINDS,
  trackerSchema,
  TRACKERS_MAX,
  type LinkTarget,
  type Tracker,
  type TrackerConsent,
  type TrackerKind,
  type TrackerKindInfo,
  SITE_MEASUREMENT_DEFAULT,
} from "@openodeon/schema";
import { Badge, Button, Field, Input, Select, Switch } from "@openodeon/ui";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { z } from "zod";
import { describeZodField, type FieldDesc } from "../../forms/describe.ts";
import { validateEntity } from "../../forms/validate.ts";
import { useT } from "../../i18n/i18n.tsx";
import { useDraftActions, useOpenDocument, useSiteDraft } from "../draft/context.tsx";
import { OutdatedScope } from "../shell/outdated.tsx";
import { SiteFieldProvider } from "../shell/field-context.tsx";
import { LinkAdder, LinkEditor } from "./links.tsx";
import {
  ContentLocaleBar,
  SiteDocHistory,
  ScreenTitle,
  Section,
  SettingsTabs,
  SiteGate,
  SS,
  TranslatableText,
  useSitePermissions,
} from "./shared.tsx";

const TITLE = msg("admin.site.settings.tracking.title", "Tracking");

export const TK = {
  measurement: msg("admin.site.settings.tracking.measurement", "Usage statistics"),
  measurementHelp: msg(
    "admin.site.settings.tracking.measurement_help",
    "The site counts page views, visitors per day, where visitors came from, ticket clicks and partner logos seen and clicked, for the event's Insights. It sets no cookie and stores nothing in the browser, so no banner asks for it. Only totals per day are kept.",
  ),
  measurementOn: msg("admin.site.settings.tracking.measurement_on", "Count visits to the website"),
  trackers: msg("admin.site.settings.tracking.trackers", "Analytics and advertising tools"),
  trackersHelp: msg(
    "admin.site.settings.tracking.trackers_help",
    "Choose a tool and type the identifier it gives you. The site loads the tool's own script, and only after the visitor agrees when the tool needs it. Previews are never counted.",
  ),
  none: msg("admin.site.settings.tracking.none", "No tool yet. The site sets no cookie."),
  add: msg("admin.site.settings.tracking.add", "Add a tool"),
  addButton: msg("admin.site.settings.tracking.add_button", "Add"),
  remove: msg("admin.site.settings.tracking.remove", "Remove {name}"),
  full: msg(
    "admin.site.settings.tracking.full",
    "{count, plural, one {A site holds at most # tool.} other {A site holds at most # tools.}}",
  ),
  example: msg("admin.site.settings.tracking.example", "For example {example}"),
  invalid: msg(
    "admin.site.settings.tracking.invalid",
    "This is not an identifier of {name}. It looks like {example}.",
  ),
  hostRequired: msg(
    "admin.site.settings.tracking.host_required",
    "Type the host of your {name}, like stats.example.org.",
  ),
  hostInvalid: msg(
    "admin.site.settings.tracking.host_invalid",
    "Type a host name, like stats.example.org.",
  ),
  hostOptional: msg(
    "admin.site.settings.tracking.host_optional",
    "Only when you run {name} yourself. Empty: {host}.",
  ),
  consentNone: msg("admin.site.settings.tracking.consent.none", "No consent needed"),
  consentAnalytics: msg(
    "admin.site.settings.tracking.consent.analytics",
    "Asks: audience measurement",
  ),
  consentMarketing: msg("admin.site.settings.tracking.consent.marketing", "Asks: advertising"),
  consentBoth: msg("admin.site.settings.tracking.consent.both", "Asks: both"),
  open: msg(
    "admin.site.settings.tracking.open",
    "A tag manager runs tags this site cannot check. With one, the site's pages allow inline scripts and scripts from any https address, which the other tools do not need. The tags inside it must respect Google's consent mode themselves.",
  ),
  banner: msg("admin.site.settings.tracking.banner", "Consent banner"),
  bannerHelp: msg(
    "admin.site.settings.tracking.banner_help",
    "Shown until the visitor answers, and again after six months. Refusing is as easy as accepting, and nothing that needs consent loads before the answer. A browser that sends Global Privacy Control is never asked about advertising.",
  ),
  bannerUnused: msg(
    "admin.site.settings.tracking.banner_unused",
    "No tool of this site needs consent, so no banner shows.",
  ),
  policyMissing: msg(
    "admin.site.settings.tracking.policy_missing",
    "The banner asks visitors to agree: link the page that says what they agree to.",
  ),
  addPolicy: msg("admin.site.settings.tracking.add_policy", "Link the privacy policy"),
  removePolicy: msg("admin.site.settings.tracking.remove_policy", "Remove the link"),
};

const CONSENT: Record<TrackerConsent, MessageDescriptor> = {
  none: TK.consentNone,
  analytics: TK.consentAnalytics,
  marketing: TK.consentMarketing,
  both: TK.consentBoth,
};

const shape = Site.schema.shape;
const CONSENT_TEXT: FieldDesc = describeZodField("consentText", shape.consentText)!;
const PRIVACY_LINK: FieldDesc = describeZodField("privacyLink", shape.privacyLink)!;
const fieldLabel = (name: "value" | "host") =>
  describeZodField(name, trackerSchema.shape[name])!.label as MessageDescriptor;

const info = (kind: TrackerKind): TrackerKindInfo => TRACKER_KINDS[kind];

/** What is wrong with what was typed for a tracker, per field; empty when it can be stored. */
export function trackerProblems(
  kind: TrackerKind,
  value: string,
  host: string,
): { value?: "invalid"; host?: "required" | "invalid" } {
  const k = info(kind);
  const out: { value?: "invalid"; host?: "required" | "invalid" } = {};
  if (!k.pattern.test(value)) out.value = "invalid";
  if (k.host && host) {
    if (!trackerSchema.safeParse({ id: "x", kind, value: k.example, host }).success) {
      out.host = "invalid";
    }
  } else if (k.host === "required") out.host = "required";
  return out;
}

export function TrackingScreen() {
  return (
    <SiteGate title={TITLE}>
      <SiteFieldProvider>
        <TrackingForm />
      </SiteFieldProvider>
    </SiteGate>
  );
}

function TrackingForm() {
  const t = useT();
  const site = useSiteDraft();
  const actions = useDraftActions();
  const { canWrite } = useSitePermissions();
  useOpenDocument("site");
  const trackers = (site.trackers ?? []) as Tracker[];
  const privacyLink = site.privacyLink as LinkTarget | undefined;
  const asks = consentCategories(trackers).length > 0;
  const setTrackers = (next: Tracker[]) =>
    actions.updateSite({ trackers: next.length ? next : null });
  const check = (value: unknown) =>
    validateEntity(z.object({ consentText: shape.consentText }), "Site", [CONSENT_TEXT], {
      consentText: value,
    }).consentText;

  return (
    <section aria-labelledby="site-screen-title" className="flex flex-col gap-4">
      <ScreenTitle title={TITLE} headingTitle={SS.title} />
      <SiteDocHistory />
      <SettingsTabs current="tracking" />
      {!canWrite ? <p className="text-sm text-muted-foreground">{t(SS.readOnly)}</p> : null}
      <OutdatedScope doc={typeof site.id === "string" ? { entityType: "site", id: site.id } : null}>
        <div className="flex max-w-3xl flex-col gap-5">
          <Section title={t(TK.measurement)} description={t(TK.measurementHelp)}>
            <label className="flex items-center gap-3 text-sm">
              <Switch
                checked={
                  typeof site.measurement === "boolean"
                    ? site.measurement
                    : SITE_MEASUREMENT_DEFAULT
                }
                disabled={!canWrite}
                onCheckedChange={(on) => actions.updateSite({ measurement: on })}
                data-testid="site-measurement"
              />
              {t(TK.measurementOn)}
            </label>
          </Section>
          <Section title={t(TK.trackers)} description={t(TK.trackersHelp)}>
            {trackers.length ? (
              <ul className="flex flex-col gap-3">
                {trackers.map((tracker, i) => (
                  <TrackerRow
                    key={tracker.id}
                    tracker={tracker}
                    disabled={!canWrite}
                    onChange={(next) => setTrackers(trackers.map((x, j) => (j === i ? next : x)))}
                    onRemove={() => setTrackers(trackers.filter((_, j) => j !== i))}
                  />
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">{t(TK.none)}</p>
            )}
            {trackers.some((x) => info(x.kind).open) ? (
              <p className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm">
                {t(TK.open)}
              </p>
            ) : null}
            {trackers.length >= TRACKERS_MAX ? (
              <p className="text-sm text-muted-foreground">{t(TK.full, { count: TRACKERS_MAX })}</p>
            ) : canWrite ? (
              <AddTracker onAdd={(tracker) => setTrackers([...trackers, tracker])} />
            ) : null}
          </Section>
          <Section title={t(TK.banner)} description={t(TK.bannerHelp)}>
            {!asks ? <p className="text-sm text-muted-foreground">{t(TK.bannerUnused)}</p> : null}
            <ContentLocaleBar texts={[site.consentText]} />
            <TranslatableText
              field={CONSENT_TEXT}
              value={site.consentText}
              check={check}
              onChange={(v) => actions.updateSite({ consentText: v ?? null })}
            />
            <Field label={t(PRIVACY_LINK.label as MessageDescriptor)} group>
              {privacyLink ? (
                <div className="flex flex-col gap-2">
                  <LinkEditor
                    field={{ ...PRIVACY_LINK, required: false }}
                    value={privacyLink}
                    disabled={!canWrite}
                    onChange={(link) => link && actions.updateSite({ privacyLink: link })}
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    className="self-start text-muted-foreground"
                    disabled={!canWrite}
                    onClick={() => actions.updateSite({ privacyLink: null })}
                  >
                    <Trash2 aria-hidden="true" />
                    {t(TK.removePolicy)}
                  </Button>
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {asks ? <p className="text-sm text-warning">{t(TK.policyMissing)}</p> : null}
                  <div>
                    <LinkAdder
                      label={t(TK.addPolicy)}
                      disabled={!canWrite}
                      onAdd={(link) => actions.updateSite({ privacyLink: link })}
                    />
                  </div>
                </div>
              )}
            </Field>
          </Section>
        </div>
      </OutdatedScope>
    </section>
  );
}

/** The identifier and, for a tool that can run on the organizer's own host, the host. */
function TrackerFields({
  kind,
  value,
  host,
  shown,
  disabled,
  onChange,
}: {
  kind: TrackerKind;
  value: string;
  host: string;
  /** Whether errors show: not before anything was typed into an empty row. */
  shown: boolean;
  disabled: boolean;
  onChange: (value: string, host: string) => void;
}) {
  const t = useT();
  const k = info(kind);
  const problems = shown ? trackerProblems(kind, value, host) : {};
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field
        label={t(fieldLabel("value"))}
        help={t(TK.example, { example: k.example })}
        error={problems.value ? t(TK.invalid, { name: k.name, example: k.example }) : undefined}
      >
        <Input
          value={value}
          disabled={disabled}
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => onChange(e.target.value, host)}
          onBlur={() => onChange(normalizeTrackerValue(kind, value), host)}
        />
      </Field>
      {k.host ? (
        <Field
          label={t(fieldLabel("host"))}
          help={
            k.host === "optional"
              ? t(TK.hostOptional, { name: k.name, host: k.vendorHost ?? "" })
              : undefined
          }
          error={
            problems.host === "required"
              ? t(TK.hostRequired, { name: k.name })
              : problems.host === "invalid"
                ? t(TK.hostInvalid)
                : undefined
          }
        >
          <Input
            value={host}
            disabled={disabled}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => onChange(value, e.target.value)}
            onBlur={() => onChange(value, normalizeTrackerHost(host))}
          />
        </Field>
      ) : null}
    </div>
  );
}

const stored = (id: string, kind: TrackerKind, value: string, host: string): Tracker => ({
  id,
  kind,
  value,
  ...(info(kind).host && host ? { host } : {}),
});
const complete = (kind: TrackerKind, value: string, host: string) => {
  const problems = trackerProblems(kind, value, host);
  return !problems.value && !problems.host;
};

function TrackerRow({
  tracker,
  disabled,
  onChange,
  onRemove,
}: {
  tracker: Tracker;
  disabled: boolean;
  onChange: (tracker: Tracker) => void;
  onRemove: () => void;
}) {
  const t = useT();
  const k = info(tracker.kind);
  // What is typed and not stored: a value the tool's shape refuses stays here with its error.
  const [typed, setTyped] = useState<{ value: string; host: string } | null>(null);
  const value = typed?.value ?? tracker.value;
  const host = typed?.host ?? tracker.host ?? "";
  return (
    <li className="flex flex-col gap-3 rounded-md border p-3" data-tracker={tracker.kind}>
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-sm font-semibold">{k.name}</h4>
        <Badge tone={k.consent === "none" ? "success" : "neutral"}>{t(CONSENT[k.consent])}</Badge>
        <Button
          variant="ghost"
          size="icon"
          className="ms-auto text-muted-foreground"
          disabled={disabled}
          aria-label={t(TK.remove, { name: k.name })}
          onClick={onRemove}
        >
          <Trash2 aria-hidden="true" />
        </Button>
      </div>
      <TrackerFields
        kind={tracker.kind}
        value={value}
        host={host}
        shown
        disabled={disabled}
        onChange={(nextValue, nextHost) => {
          if (complete(tracker.kind, nextValue, nextHost)) {
            setTyped(null);
            onChange(stored(tracker.id, tracker.kind, nextValue, nextHost));
          } else setTyped({ value: nextValue, host: nextHost });
        }}
      />
    </li>
  );
}

function AddTracker({ onAdd }: { onAdd: (tracker: Tracker) => void }) {
  const t = useT();
  const [kind, setKind] = useState<TrackerKind | "">("");
  const [value, setValue] = useState("");
  const [host, setHost] = useState("");
  const reset = () => {
    setKind("");
    setValue("");
    setHost("");
  };
  return (
    <form
      className="flex flex-col gap-3 border-t pt-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!kind) return;
        const v = normalizeTrackerValue(kind, value);
        const h = normalizeTrackerHost(host);
        if (!complete(kind, v, h)) {
          setValue(v);
          setHost(h);
          return;
        }
        onAdd(stored(newBlockId(), kind, v, h));
        reset();
      }}
    >
      <Field label={t(TK.add)}>
        <Select
          value={kind}
          className="max-w-sm"
          onChange={(e) => {
            setKind(e.target.value as TrackerKind | "");
            setValue("");
            setHost("");
          }}
        >
          <option value="" />
          {TRACKER_KIND_LIST.map((id) => (
            <option key={id} value={id}>
              {info(id).name}
            </option>
          ))}
        </Select>
      </Field>
      {kind ? (
        <>
          <p className="text-sm text-muted-foreground">{t(CONSENT[info(kind).consent])}</p>
          <TrackerFields
            kind={kind}
            value={value}
            host={host}
            shown={value !== "" || host !== ""}
            disabled={false}
            onChange={(v, h) => {
              setValue(v);
              setHost(h);
            }}
          />
          <div>
            <Button
              type="submit"
              size="sm"
              disabled={
                !complete(kind, normalizeTrackerValue(kind, value), normalizeTrackerHost(host))
              }
            >
              <Plus aria-hidden="true" />
              {t(TK.addButton)}
            </Button>
          </div>
        </>
      ) : null}
    </form>
  );
}

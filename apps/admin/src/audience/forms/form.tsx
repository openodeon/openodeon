/**
 * One form, in four tabs by what is done there. Build: what the visitor fills in and sees, beside
 * its live preview. Settings: how the form behaves and is presented, then, for roles that read
 * submissions (`forms:read`), who is told and how long submissions are kept. Results: what its
 * submissions say, for the same roles (results.tsx); the submissions themselves are handled in
 * the inbox of every form (inbox.tsx). Audit log: who changed the form and when, for roles that
 * read the audit log (`audit:read`).
 *
 * Two bars hold everything that is not the form, and neither scrolls away. The shell's top bar:
 * the form's name, then its state, a button that opens what changes it (publish, schedule,
 * delete) and says what the state means for a save, in how many places the form is shown (the
 * places open from it), "Share" (its link and QR code), and saving. Under it, one bar of the screen: the tabs,
 * then the language being edited while Build or Settings shows.
 * A new form starts from a template (new-form.tsx), which can be chosen again until the form is
 * saved, and exists once it is saved.
 *
 * Build and Settings are one editor of one stored item (`EntityEditor`: the values, the checks,
 * the save, the "changed elsewhere" flow, the language being edited, what each role may change)
 * with a body of its own (builder.tsx) drawn in the two tabs: one draft, one save bar, one
 * question before leaving. The editor stays on the page while Results or the audit log shows, so
 * its unsaved edits are there on the way back. Each tab is marked while it holds some. The
 * notifications are another stored item, saved from their own card (settings.tsx).
 *
 * The tab is in the address (`?tab=build|settings|results|audit`), each change of it a step of the
 * browser's history. Without a tab in the address the screen opens on Build.
 *
 * A form belongs to no product: this screen works the same for an event without a website or an
 * app.
 */
import { msg } from "@openodeon/i18n";
import { Form } from "@openodeon/schema";
import { Button, ConfirmDialog, Tabs, TabsContent, TabsList, TabsTrigger } from "@openodeon/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { Eye, LayoutTemplate, Share2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { A as AUDIT, EntityAuditLog } from "../../audit/audit.tsx";
import { api } from "../../api/client.ts";
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";
import { useLatest } from "../../shell/latest.ts";
import { formKeys } from "./queries.ts";
import { EntityEditor } from "../../content/editor.tsx";
import type { Resource, ResourceApi } from "../../content/resources.ts";
import { StatusActions } from "../../content/status.tsx";
import { FormBar } from "../../forms/save-bar.tsx";
import type { Values } from "../../forms/schema-form.tsx";
import { translatorFor, useT } from "../../i18n/i18n.tsx";
import { useSetSearch } from "../../insights/insights.tsx";
import { LG } from "../../shell/leave-guard.tsx";
import {
  Loading,
  LoadError,
  PageHeader,
  TopBarActions,
  useDocumentTitle,
} from "../../shell/page.tsx";
import { useAudiencePaths } from "../paths.ts";
import { FORM_FIELDS, FormBuilder, NARROW_ONLY, type EditorTab } from "./builder.tsx";
import { FL } from "./forms.tsx";
import { missingTexts, type FormElement } from "./model.ts";
import { TemplateChooser } from "./new-form.tsx";
import { FormSettingsCard } from "./settings.tsx";
import { SH, ShareDialog } from "./share.tsx";
import { ShownOn } from "./shown-on.tsx";
import { FB, FP } from "./strings.ts";
import { ResultsTab } from "./results.tsx";
import { buildTemplate, type FormTemplate } from "./templates.ts";

const FS = {
  title: msg("admin.forms.form.title", "Form"),
  newTitle: msg("admin.forms.form.new", "New form"),
  tabBuild: msg("admin.forms.tab.build", "Build"),
  tabSettings: msg("admin.forms.tab.settings", "Settings"),
  tabResults: msg("admin.forms.tab.results", "Results"),
};

type Tab = EditorTab | "results" | "audit";

const ops = () => api.forms as unknown as ResourceApi;

/** The mark of a tab that holds edits not saved yet. */
function UnsavedMark() {
  const t = useT();
  return (
    <span
      role="img"
      aria-label={t(FB.unsavedTab)}
      title={t(FB.unsavedTab)}
      data-testid="form-tab-unsaved"
      className="ms-1.5 inline-block size-1.5 rounded-full bg-warning align-middle"
    />
  );
}

export function FormScreen({ formId }: { formId: string }) {
  const t = useT();
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const paths = useAudiencePaths();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { tab?: string };
  const setSearch = useSetSearch("push");
  const id = formId === "new" ? null : formId;
  const itemKey = formKeys.item(org.id, id);
  const q = useQuery({ queryKey: itemKey, queryFn: () => ops().get(id!), enabled: id !== null });
  const item = id ? q.data : undefined;
  const name = item ? String(item.name ?? "") : "";
  useDocumentTitle(id ? name || t(FS.title) : t(FS.newTitle));
  const readSubmissions = can("forms:read");
  const tabs: Tab[] = [
    "build",
    "settings",
    ...(id && readSubmissions ? ["results" as const] : []),
    ...(id && can("audit:read") ? ["audit" as const] : []),
  ];
  const tab: Tab = tabs.find((x) => x === search.tab) ?? "build";
  // The tab asked for last: the tabs ask twice for one click (the press, then the focus), and the
  // address has not changed yet between the two.
  const asked = useRef(tab);
  useEffect(() => {
    asked.current = tab;
  }, [tab]);
  const go = (next: Tab) => {
    if (next === asked.current) return;
    asked.current = next;
    setSearch({ tab: next });
  };
  /** Which tabs of the editor hold edits that are not saved. */
  const [unsaved, setUnsaved] = useState({ build: false, settings: false });
  const onUnsaved = useCallback(
    (next: { build: boolean; settings: boolean }) =>
      setUnsaved((was) =>
        was.build === next.build && was.settings === next.settings ? was : next,
      ),
    [],
  );
  const dirty = unsaved.build || unsaved.settings;
  const editorDirty = useLatest(dirty);
  const editorAsks = useCallback(() => editorDirty.current, [editorDirty]);
  /** The card of notifications holds edits that are not saved. */
  const [privateDirty, setPrivateDirty] = useState(false);
  // The card is read the first time the Settings tab shows, and stays from then on.
  const [settingsSeen, setSettingsSeen] = useState(false);
  if (tab === "settings" && !settingsSeen) setSettingsSeen(true);
  /** The preview is open over the page: where it has no room beside the form, or enlarged. */
  const [previewing, setPreviewing] = useState(false);
  const [sharing, setSharing] = useState(false);
  /** The end of the screen's bar, where the editor puts the language being edited. */
  const [bar, setBar] = useState<HTMLElement | null>(null);
  /** A new form: the template picked, written in the event's default language. */
  const [start, setStart] = useState<{ prefill: Values; closes: boolean } | null>(null);
  const [choosing, setChoosing] = useState(false);
  /** Asking before going back to the templates from a form that was changed. */
  const [leaving, setLeaving] = useState(false);
  const again = () => {
    setStart(null);
    setUnsaved({ build: false, settings: false });
    setLeaving(false);
  };
  const choose = async (template: FormTemplate) => {
    setChoosing(true);
    try {
      const write = await translatorFor(ctx.defaultLocale);
      setStart({
        prefill: buildTemplate(template, write, ctx.defaultLocale),
        closes: template.closes === true,
      });
    } finally {
      setChoosing(false);
    }
  };

  const refresh = async (saved: Resource | null) => {
    if (saved) qc.setQueryData(formKeys.item(org.id, saved.id), saved);
    else await qc.invalidateQueries({ queryKey: itemKey });
    await qc.invalidateQueries({ queryKey: formKeys.lists(org.id) });
  };

  const back = { to: paths.forms, label: t(FL.title) };
  if (id && q.isLoading) return <Loading shape="form" />;
  if (id && q.error)
    return (
      <>
        <PageHeader back={back} title={t(FS.title)} />
        <LoadError error={q.error} retry={() => void q.refetch()} />
      </>
    );

  const canWrite = can("content:write");
  const translateOnly = !canWrite && can("translations:write");
  const picking = !id && canWrite && !start;
  const editor = (
    <EntityEditor
      entityName={Form.name}
      schemaVersion={Form.schemaVersion}
      schema={Form.schema}
      fields={FORM_FIELDS}
      resource={item}
      {...(start ? { prefill: start.prefill } : {})}
      locales={ctx.locales}
      defaultLocale={ctx.defaultLocale}
      canWrite={canWrite}
      canTranslate={can("translations:write")}
      missingIn={(values, locale) =>
        missingTexts(
          (Array.isArray(values.fields) ? values.fields : []) as FormElement[],
          locale,
          ctx.defaultLocale,
        )
      }
      body={(body) => (
        <FormBuilder
          body={body}
          item={item}
          canWrite={canWrite}
          translateOnly={translateOnly}
          closes={start?.closes === true}
          tab={tab === "build" || tab === "settings" ? tab : null}
          onTab={go}
          onUnsaved={onUnsaved}
          previewing={previewing}
          onPreviewing={setPreviewing}
        />
      )}
      create={(values) => ops().create({ fields: [], ...values }, { event: ctx.event.id })}
      update={(itemId, patch, ifMatch) => ops().update(itemId, patch, { ifMatch })}
      reload={(itemId) => ops().get(itemId)}
      onSaved={async (saved, created) => {
        await refresh(saved);
        if (created) await navigate({ to: paths.form(saved.id), replace: true });
      }}
      chrome={{ bar, shown: tab === "build" || tab === "settings" }}
      tools={
        tab === "build" ? (
          // Beside the fields from the width the builder says; before it, behind this button.
          <Button
            variant="outline"
            size="sm"
            className={NARROW_ONLY}
            onClick={() => setPreviewing(true)}
          >
            <Eye aria-hidden="true" />
            {t(FP.toggle)}
          </Button>
        ) : null
      }
    />
  );

  return (
    <>
      <PageHeader back={back} title={id ? name || t(FS.title) : t(FS.newTitle)} />
      {id && item ? (
        <TopBarActions>
          <StatusActions
            item={item}
            name={name || t(FS.title)}
            ops={ops()}
            hasStatus
            canPublish={can("content:publish")}
            canDelete={canWrite && (item.status !== "published" || can("content:publish"))}
            canRestore={canWrite}
            timeZone={ctx.timeZone}
            publishBody={t(FB.publishBody)}
            menu={{ note: t(item.status === "published" ? FB.liveAtOnce : FB.draft) }}
            onDone={async (next, action) => {
              if (action === "delete") {
                await refresh(null);
                await navigate({ to: paths.forms });
              } else await refresh(next);
            }}
          />
          <ShownOn formId={id} />
          <Button variant="outline" size="sm" onClick={() => setSharing(true)}>
            <Share2 aria-hidden="true" />
            <span>{t(SH.button)}</span>
          </Button>
        </TopBarActions>
      ) : null}
      {!id && start ? (
        <TopBarActions>
          <Button
            variant="outline"
            size="sm"
            onClick={() => (dirty ? setLeaving(true) : again())}
            data-testid="form-choose-template"
          >
            <LayoutTemplate aria-hidden="true" />
            <span>{t(FB.chooseTemplate)}</span>
          </Button>
        </TopBarActions>
      ) : null}
      {picking ? (
        <TemplateChooser onChoose={(template) => void choose(template)} busy={choosing} />
      ) : (
        <Tabs value={tab} onValueChange={(next) => go(next as Tab)} className="min-w-0">
          {/* Flush under the top bar, and held there: the tabs, then what the editor adds. */}
          {/* As tall with the tabs alone (Results, the audit log) as with the language beside them. */}
          <FormBar className="-mt-5 min-h-12 items-end gap-y-0 py-0">
            {/* The bar is as tall as the tabs: their focus ring is drawn inside them. */}
            <TabsList className="flex-nowrap border-b-0 [&>button]:-outline-offset-2">
              <TabsTrigger value="build">
                {t(FS.tabBuild)}
                {unsaved.build ? <UnsavedMark /> : null}
              </TabsTrigger>
              <TabsTrigger value="settings">
                {t(FS.tabSettings)}
                {unsaved.settings || privateDirty ? <UnsavedMark /> : null}
              </TabsTrigger>
              {tabs.includes("results") ? (
                <TabsTrigger value="results">{t(FS.tabResults)}</TabsTrigger>
              ) : null}
              {tabs.includes("audit") ? (
                <TabsTrigger value="audit">{t(AUDIT.tab)}</TabsTrigger>
              ) : null}
            </TabsList>
            <div ref={setBar} className="flex flex-wrap items-center gap-2 py-1.5 empty:hidden" />
          </FormBar>
          {/* One editor under Build and Settings, kept while Results or the audit log shows: its
              edits are not lost, and leaving the screen with some still asks. */}
          <div hidden={tab !== "build" && tab !== "settings"} className="pt-4">
            {editor}
          </div>
          {id && readSubmissions && settingsSeen ? (
            <FormSettingsCard
              formId={id}
              shown={tab === "settings"}
              onDirtyChange={setPrivateDirty}
              editorAsks={editorAsks}
            />
          ) : null}
          {id && item && tabs.includes("results") ? (
            <TabsContent value="results" className="min-w-0">
              <ResultsTab form={item} />
            </TabsContent>
          ) : null}
          {id && tabs.includes("audit") ? (
            <TabsContent value="audit" className="min-w-0">
              <EntityAuditLog entityId={id} />
            </TabsContent>
          ) : null}
        </Tabs>
      )}
      {item ? <ShareDialog form={item} open={sharing} onOpenChange={setSharing} /> : null}
      <ConfirmDialog
        open={leaving}
        onOpenChange={setLeaving}
        title={t(FB.chooseTemplateTitle)}
        description={t(FB.chooseTemplateBody)}
        confirmLabel={t(FB.chooseTemplate)}
        cancelLabel={t(LG.stay)}
        destructive
        onConfirm={again}
      />
    </>
  );
}

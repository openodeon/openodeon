/**
 * The generic editor of one stored item: the generated form, the locale switcher, the checks before
 * saving, create or merge-patch update with `If-Match`, and the "changed elsewhere" flow when the
 * server answers `version_mismatch`.
 */
import { msg } from "@openodeon/i18n";
import { Alert, Button, cn, ConfirmDialog, Dialog, useToast } from "@openodeon/ui";
import { useStore } from "@tanstack/react-form";
import { Check, Loader2, Plus, Undo2 } from "lucide-react";
import { useEffect, useEffectEvent, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { errorCode, OdeonApiError } from "../api/client.ts";
import { newUuid } from "../api/uuid.ts";
import type { FieldDesc } from "../forms/describe.ts";
import { clean, mergePatch, slugify } from "../forms/patch.ts";
import { FormBar, SaveBar, SubmitButton } from "../forms/save-bar.tsx";
import {
  F,
  filledIn,
  LocaleSwitcher,
  SchemaFormFields,
  useSchemaForm,
  type CustomRow,
  type Values,
} from "../forms/schema-form.tsx";
import { M, validateEntity, withoutErrorsOf, type FormErrors } from "../forms/validate.ts";
import { EditLocale, FormEntity } from "../forms/widget.ts";
import { InvalidJson } from "../forms/widgets/basic.tsx";
import { errorMessage } from "../i18n/errors.ts";
import { languageName, useI18n, useT } from "../i18n/i18n.tsx";
import { useByContent } from "../shell/by-content.ts";
import { LeaveGuard } from "../shell/leave-guard.tsx";
import { PrimaryActionButton, TopBarActions } from "../shell/page.tsx";
import type { Resource } from "./resources.ts";

export const E = {
  save: msg("admin.editor.save", "Save"),
  create: msg("admin.editor.create", "Create"),
  saving: msg("admin.editor.saving", "Saving…"),
  saved: msg("admin.editor.saved", "Saved."),
  created: msg("admin.editor.created", "Created."),
  fix: msg("admin.editor.fix", "Some fields need attention before saving."),
  unsaved: msg("admin.editor.unsaved", "You have unsaved changes."),
  discard: msg("admin.editor.discard", "Discard changes"),
  readOnly: msg("admin.editor.read_only", "Your role can view this item but not change it."),
  noCreate: msg("admin.editor.no_create", "Your role cannot add items here."),
  conflictTitle: msg("admin.editor.conflict.title", "Changed elsewhere"),
  conflictBody: msg(
    "admin.editor.conflict.body",
    "Someone else saved this item after you opened it. Reload it to see their version (your changes are lost), or overwrite it with yours.",
  ),
  reload: msg("admin.editor.conflict.reload", "Reload their version"),
  overwrite: msg("admin.editor.conflict.overwrite", "Overwrite with mine"),
  reloaded: msg("admin.editor.conflict.reloaded", "Reloaded the latest version."),
  keepEditing: msg("admin.editor.conflict.keep", "Keep editing"),
  serverField: msg("admin.editor.server_field", "{message} Field: {field}."),
};

/**
 * The reading width of a form's fields. The bars above and under them (the language being edited,
 * saving) run the width of the page instead, so their lines end where the page does.
 */
const FORM_WIDTH = "w-full max-w-3xl";
/** A bar of the page as a row of a dialog's form: in the flow, without its ground and its line. */
const BARE_BAR =
  "static mx-0 border-0 bg-transparent px-0 shadow-none backdrop-blur-none after:hidden sm:mx-0 sm:px-0";

export interface EntityEditorProps {
  entityName: string;
  schemaVersion: number;
  schema: { safeParse: (v: unknown) => { success: boolean; error?: unknown } } & object;
  fields: FieldDesc[];
  /** The stored item; absent when creating. */
  resource?: Resource;
  /** Values of a new item (owner ids, defaults). Merged into the document that is checked. */
  base?: Values;
  /**
   * What a new item's form starts with, beyond its defaults: values the person may still change
   * or clear (a session's time picked in the calendar).
   */
  prefill?: Values;
  locales: string[];
  defaultLocale: string;
  canWrite: boolean;
  /** A translator may change translatable fields outside the default locale. */
  canTranslate?: boolean;
  /**
   * In a dialog: the fields without a surface of their own, and the bars as rows of the form
   * instead of bars of the page.
   */
  bare?: boolean;
  /**
   * Whether a locale without its own value counts as one to translate (default). False where a
   * locale without one shows the default locale's on purpose (a banner's image and link).
   */
  countMissing?: boolean;
  custom?: Record<string, CustomRow>;
  /**
   * Draws the fields in place of the generated form, for a screen laid out by hand (the form
   * builder). The editor still holds the values, checks them and saves them.
   */
  body?: (args: EditorBody) => ReactNode;
  /**
   * Texts to translate that the fields' own count cannot see, in a locale: those inside a field
   * that is not translatable itself (the labels of a form's fields).
   */
  missingIn?: (values: Values, locale: string) => number;
  create?: (values: Values) => Promise<Resource>;
  /** `stored` is the version the patch is from: what an item made of several resources splits by. */
  update: (id: string, patch: Values, ifMatch: string, stored: Resource) => Promise<Resource>;
  /** Reads the item again (for the conflict flow). */
  reload: (id: string) => Promise<Resource>;
  onSaved?: (r: Resource, created: boolean) => void | Promise<void>;
  /** Rendered in the top bar after the language being edited: what works on the form (a preview). */
  tools?: ReactNode;
  /** Rendered next to the save button (status actions). */
  actions?: ReactNode;
  /**
   * For a screen that lays out its own bars and whose page does not scroll (the form builder):
   * the language being edited and `tools` are drawn in `bar`, an element of the screen, saving
   * and dropping the edits at the end of the shell's top bar, and the page holds the fields
   * alone. `actions` is not drawn. While `shown` is false (the screen shows something else and
   * keeps the editor) neither place gets anything.
   */
  chrome?: { bar: HTMLElement | null; shown: boolean };
  /** Rendered above the fields. */
  header?: ReactNode;
  /** Form values of a stored item; by default its described fields. */
  toValues?: (r: Resource) => Values;
  /** The request body of form values; by default the values themselves. */
  toBody?: (values: Values) => Values;
  /** Checks other than the entity's zod schema (custom collection items). */
  validate?: (values: Values) => FormErrors;
  /** Shows a server error with its details (the items a schema change would break); null for the default. */
  renderServerError?: (err: unknown) => ReactNode;
  /**
   * Asked once the checks pass, before sending: what to confirm when saving has a consequence the
   * form does not show (a language removed, sessions left outside new dates), or null to save
   * directly. `stored` is the item as it was read; absent when creating.
   */
  confirmSave?: (
    values: Values,
    stored: Resource | undefined,
  ) => SaveConfirmation | null | Promise<SaveConfirmation | null>;
}

/** What `body` draws from. */
export interface EditorBody {
  values: Values;
  /** Sets a field, as its widget would. */
  set: (name: string, value: unknown) => void;
  errors: FormErrors;
  /** The locale translatable texts are edited in. */
  locale: string;
  canEdit: (field: FieldDesc, locale: string) => boolean;
  /** How many saves the checks have stopped: a new number is the moment to show what is wrong. */
  refused: number;
  /** The names of the fields that hold edits not saved yet. */
  changed: string[];
}

/** What the editor asks before saving: the dialog's title, its paragraphs and its confirm button. */
export interface SaveConfirmation {
  title: string;
  body: string[];
  confirmLabel: string;
}

/** The form values of an item: its described fields only. */
export function valuesOf(fields: FieldDesc[], r: Resource | Values | undefined): Values {
  const v: Values = {};
  for (const f of fields) if (r && r[f.name] !== undefined) v[f.name] = r[f.name];
  return v;
}

/** Defaults of a new item: the first option of required choices, `false` for a required toggle. */
export function defaultsOf(fields: FieldDesc[]): Values {
  const v: Values = {};
  for (const f of fields) {
    if (f.required && f.kind === "enum" && f.options?.length) v[f.name] = f.options[0]!.value;
    if (f.required && f.kind === "boolean") v[f.name] = false;
  }
  return v;
}

export function EntityEditor(props: EntityEditorProps) {
  const {
    fields,
    resource,
    locales,
    defaultLocale,
    canWrite,
    canTranslate,
    entityName,
    schema,
    base,
    custom,
  } = props;
  const t = useT();
  const { locale: ui } = useI18n();
  const toast = useToast();
  /** Takes away the "fix these fields" toast of the last save, which the next save answers. */
  const dismissFix = useRef<(() => void) | null>(null);
  const translatorOnly = !canWrite && !!canTranslate;
  const [locale, setLocale] = useState(() =>
    translatorOnly ? (locales.find((l) => l !== defaultLocale) ?? defaultLocale) : defaultLocale,
  );
  const [errors, setErrors] = useState<FormErrors>({});
  const [refused, setRefused] = useState(0);
  const [serverError, setServerError] = useState<unknown>(null);
  const [conflict, setConflict] = useState(false);
  const [version, setVersion] = useState<Resource | undefined>(resource);
  /** Set when the next version comes from outside: the edits in the form are kept on top of it. */
  const fromOutside = useRef(false);
  /** Set once an item is created, until the form restarts from it: leaving is not a loss then. */
  const settled = useRef(false);
  // A newer version from outside (publish, schedule) replaces the one being edited.
  const onResource = useEffectEvent(() => {
    if (
      resource &&
      resource.updatedAt !== version?.updatedAt &&
      Date.parse(resource.updatedAt) > Date.parse(version?.updatedAt ?? "")
    ) {
      fromOutside.current = true;
      setVersion(resource);
    }
  });
  useEffect(() => onResource(), [resource]);
  const names = useMemo(() => fields.map((f) => f.name), [fields]);
  const toValues = props.toValues ?? ((r: Resource) => valuesOf(fields, r));
  const toBody = props.toBody ?? ((v: Values) => v);
  // Callers pass `base`, `prefill` and `toValues` as new objects on every render.
  const baseValues = useByContent(base);
  const prefill = useByContent(props.prefill);
  const initial = useMemo(
    () =>
      version
        ? toValues(version)
        : { ...defaultsOf(fields), ...valuesOf(fields, baseValues), ...valuesOf(fields, prefill) },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `toValues` is new on every render and reads only the fields
    [version, fields, baseValues, prefill],
  );
  /** The patch from a stored version to form values, over the request body's fields. */
  const patchFrom = (stored: Resource, values: Values) => {
    const before = toBody(clean(toValues(stored)));
    const after = toBody(values);
    return mergePatch(before, after, [...new Set([...Object.keys(before), ...Object.keys(after)])]);
  };
  const formRef = useRef<HTMLFormElement>(null);
  const formId = useId();
  /** The question `confirmSave` asked, and what answers it. */
  const [asking, setAsking] = useState<{
    question: SaveConfirmation;
    answer: (ok: boolean) => void;
  } | null>(null);
  const confirmed = (question: SaveConfirmation) =>
    new Promise<boolean>((answer) => setAsking({ question, answer }));

  /** What the page does after a save. The item is saved by then: no failure here is the save's. */
  const followed = async (saved: Resource, created: boolean) => {
    try {
      await props.onSaved?.(saved, created);
    } catch (err) {
      reportError(err);
    }
  };

  const save = async (values: Values) => {
    dismissFix.current?.();
    dismissFix.current = null;
    setServerError(null);
    const json = Object.entries(values).find(([, v]) => v instanceof InvalidJson);
    // Only the described fields: custom rows may keep UI state (a session's timing mode) beside them.
    const cleaned = clean(
      Object.fromEntries(
        Object.entries(values).filter(([k, v]) => names.includes(k) && !(v instanceof InvalidJson)),
      ),
    );
    const doc: Values = version
      ? { ...version, ...Object.fromEntries(names.map((n) => [n, cleaned[n]])) }
      : {
          position: 0,
          status: "draft",
          ...base,
          ...cleaned,
          id: newUuid(),
          schemaVersion: props.schemaVersion,
        };
    for (const k of Object.keys(doc)) if (doc[k] === undefined) delete doc[k];
    const errs = props.validate
      ? props.validate(cleaned)
      : validateEntity(schema as never, entityName, fields, doc, version);
    for (const row of Object.values(custom ?? {})) Object.assign(errs, row.validate?.(values));
    if (json) errs[json[0]] = { message: M.json };
    setErrors(errs);
    if (Object.keys(errs).length) {
      setRefused((n) => n + 1);
      const firstLocale = Object.values(errs).find((e) => e.locale)?.locale;
      if (firstLocale && locales.includes(firstLocale)) setLocale(firstLocale);
      dismissFix.current = toast({ title: t(E.fix), tone: "danger", duration: 4000 });
      requestAnimationFrame(() =>
        formRef.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus(),
      );
      return;
    }
    try {
      const question = await props.confirmSave?.(cleaned, version);
      if (question && !(await confirmed(question))) return;
      if (!version) {
        const created = await props.create!({ ...base, ...toBody(cleaned) });
        settled.current = true;
        setVersion(created);
        toast({ title: t(E.created), tone: "success" });
        await followed(created, true);
        return;
      }
      const patch = patchFrom(version, cleaned);
      if (!Object.keys(patch).length) return;
      const updated = await props.update(version.id, patch, version.updatedAt, version);
      setVersion(updated);
      toast({ title: t(E.saved), tone: "success" });
      await followed(updated, false);
    } catch (err) {
      if (errorCode(err) === "version_mismatch") {
        setConflict(true);
        return;
      }
      setServerError(err);
      if (err instanceof OdeonApiError && typeof err.details.field === "string") {
        const field = err.details.field.split(".")[0]!;
        if (names.includes(field)) setErrors({ [field]: { message: M.invalid } });
      }
    }
  };

  const form = useSchemaForm(initial, save);
  // A new version from the server (save, reload) becomes the form's starting point. When it came
  // from outside (publish, schedule), the fields being edited keep what was typed.
  const startedFrom = useRef(initial);
  useEffect(() => {
    const mine = form.state.values as Values;
    const keep = fromOutside.current
      ? Object.keys(mergePatch(startedFrom.current, mine, names))
      : [];
    fromOutside.current = false;
    startedFrom.current = initial;
    form.reset(initial);
    for (const n of keep) form.setFieldValue(n, mine[n]);
    settled.current = false;
  }, [initial, form, names]);
  const values = useStore(form.store, (s) => s.values) as Values;
  const submitting = useStore(form.store, (s) => s.isSubmitting);
  const changed = useMemo(
    () => Object.keys(mergePatch(initial, values, names)),
    [initial, values, names],
  );
  const dirty = changed.length > 0;

  // Leaving with edits asks first (LeaveGuard).
  const unsaved = () =>
    !settled.current &&
    Object.keys(mergePatch(startedFrom.current, form.state.values as Values, names)).length > 0;

  const translatable = fields.filter((f) => f.translatable);
  const missing = (l: string) =>
    props.countMissing === false && l !== defaultLocale
      ? 0
      : translatable.filter(
          (f) =>
            (l === defaultLocale ? f.required : filledIn(values[f.name], defaultLocale)) &&
            !filledIn(values[f.name], l),
        ).length + (props.missingIn?.(values, l) ?? 0);

  const canEdit = (f: FieldDesc, l: string) =>
    canWrite || (!!canTranslate && f.translatable && l !== defaultLocale);
  const editable = canWrite || (!!canTranslate && translatable.length > 0);

  const reloadLatest = async () => {
    if (!version) return;
    const latest = await props.reload(version.id);
    setVersion(latest);
    setErrors({});
    toast({ title: t(E.reloaded), tone: "info" });
  };
  const overwrite = async () => {
    if (!version) return;
    const mine = clean(
      Object.fromEntries(Object.entries(values).filter(([k]) => names.includes(k))),
    );
    const latest = await props.reload(version.id);
    // Only what was changed here since the version that was opened: the rest stays theirs.
    const patch = patchFrom(version, mine);
    try {
      const updated = Object.keys(patch).length
        ? await props.update(latest.id, patch, latest.updatedAt, latest)
        : latest;
      setVersion(updated);
      toast({ title: t(E.saved), tone: "success" });
      await followed(updated, false);
    } catch (err) {
      if (errorCode(err) === "version_mismatch") setConflict(true);
      else setServerError(err);
    }
  };

  // A new item gets its address from its title or its name until someone types one: an article or a
  // page per language, an event, a collection or a form once. Only where the address is required:
  // a participant or a place gets none here, the server makes one that is free, which a slug made
  // from the name in the browser could not promise.
  const slugTyped = useRef(new Set<string>());
  const suggestSlug = (changed: string) => {
    if (version) return;
    const slug = fields.find(
      (f) => f.kind === "slug" && f.required && (f.name === "slug" || f.name === "key"),
    );
    // A title that is per language leads a per-language address; one address follows the name
    // (a form has a title of its own page, per language, and a key that follows its name).
    const source =
      fields.find(
        (f) => f.name === "title" && f.kind === "text" && f.translatable === slug?.translatable,
      ) ?? fields.find((f) => f.name === "name" && f.kind === "text");
    if (!slug || !source) return;
    // One address per language when it is translatable, else one for the item.
    const typedKey = slug.translatable ? locale : "";
    if (changed === slug.name) slugTyped.current.add(typedKey);
    if (changed !== source.name || slugTyped.current.has(typedKey)) return;
    const now = form.state.values as Values;
    const from = now[source.name];
    const text =
      typeof from === "string"
        ? from
        : (((from ?? {}) as Record<string, string>)[locale] ??
          Object.values((from ?? {}) as Record<string, string>)[0] ??
          "");
    const made = slugify(text);
    // What was said about the address was said about the one before.
    setErrors((errs) => {
      const rest = withoutErrorsOf(errs, slug.name);
      return Object.keys(rest).length === Object.keys(errs).length ? errs : rest;
    });
    if (!slug.translatable) {
      form.setFieldValue(slug.name, (made || undefined) as never);
      return;
    }
    if (!source.translatable) return;
    const { [locale]: _old, ...others } = (now[slug.name] ?? {}) as Record<string, string>;
    form.setFieldValue(slug.name, (made ? { ...others, [locale]: made } : others) as never);
  };

  /** What was said about a field stops being true once it is edited; the next save checks again. */
  const onFieldChange = (n: string) => {
    setErrors((errs) => {
      const rest = withoutErrorsOf(errs, n);
      return Object.keys(rest).length === Object.keys(errs).length ? errs : rest;
    });
    if (
      serverError instanceof OdeonApiError &&
      typeof serverError.details.field === "string" &&
      serverError.details.field.split(".")[0] === n
    )
      setServerError(null);
    suggestSlug(n);
  };

  const serverText = serverError
    ? serverError instanceof OdeonApiError && typeof serverError.details.field === "string"
      ? t(E.serverField, {
          message: errorMessage(t, serverError),
          field: serverError.details.field,
        })
      : errorMessage(t, serverError)
    : null;

  const chrome = props.chrome;
  const switcher = translatable.length ? (
    <LocaleSwitcher locales={locales} value={locale} onChange={setLocale} missing={missing} />
  ) : null;
  const serverAlert =
    serverError && props.renderServerError?.(serverError) ? (
      props.renderServerError(serverError)
    ) : serverText ? (
      <Alert tone="danger" className={FORM_WIDTH}>
        {serverText}
      </Alert>
    ) : null;

  // Reached by address only: the lists show no "New" to a role that cannot write.
  if (!version && !canWrite) return <Alert tone="info">{t(E.noCreate)}</Alert>;
  return (
    <form
      ref={formRef}
      id={formId}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
      className="flex flex-col gap-6"
    >
      {props.header ? <div className={FORM_WIDTH}>{props.header}</div> : null}
      {!editable ? (
        <Alert tone="info" className={FORM_WIDTH}>
          {t(E.readOnly)}
        </Alert>
      ) : null}
      {translatorOnly ? (
        <Alert tone="info" className={FORM_WIDTH}>
          {t(F.translatorOnly, { locale: languageName(defaultLocale, ui) })}
        </Alert>
      ) : null}
      {/* The language being edited and what acts on the item (publish, delete). Nothing to show
          on a form without a translatable field and without such actions (a new event). */}
      {chrome ? (
        <>
          {chrome.shown && chrome.bar
            ? createPortal(
                <>
                  {switcher}
                  {props.tools}
                </>,
                chrome.bar,
              )
            : null}
          {chrome.shown && editable ? (
            // Outside the form in the page, so each button names the form it belongs to.
            <TopBarActions
              primary={
                <>
                  {dirty && version ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => form.reset(initial)}
                      data-testid="editor-discard"
                    >
                      <Undo2 aria-hidden="true" />
                      <span>{t(E.discard)}</span>
                    </Button>
                  ) : null}
                  <PrimaryActionButton
                    type="submit"
                    form={formId}
                    disabled={submitting || (!!version && !dirty)}
                    aria-busy={submitting}
                    data-testid="editor-save"
                  >
                    {submitting ? (
                      <Loader2 className="animate-spin" aria-hidden="true" />
                    ) : version ? (
                      <Check aria-hidden="true" />
                    ) : (
                      <Plus aria-hidden="true" />
                    )}
                    <span>{submitting ? t(E.saving) : version ? t(E.save) : t(E.create)}</span>
                  </PrimaryActionButton>
                </>
              }
            />
          ) : null}
          {dirty && version ? (
            <p className="sr-only" role="status">
              {t(E.unsaved)}
            </p>
          ) : null}
          {/* Above the fields: the page does not scroll to an answer under them. */}
          {serverAlert}
        </>
      ) : (translatable.length && locales.length > 1) || props.actions || props.tools ? (
        <FormBar className={props.bare ? BARE_BAR : undefined}>
          {switcher}
          {props.tools}
          <div className="ms-auto flex flex-wrap items-center justify-end gap-2">
            {props.actions}
          </div>
        </FormBar>
      ) : null}
      {props.body ? (
        <FormEntity.Provider value={entityName}>
          <EditLocale.Provider value={locale}>
            {/* eslint-disable-next-line react/refs -- `set` runs on a change, not in this render */}
            {props.body({
              values,
              set: (name, v) => {
                form.setFieldValue(name, v as never);
                onFieldChange(name);
              },
              errors,
              locale,
              canEdit,
              refused,
              changed,
            })}
          </EditLocale.Provider>
        </FormEntity.Provider>
      ) : (
        // The fields sit on one surface, the way the panels of a settings screen do.
        <div className={cn(FORM_WIDTH, !props.bare && "rounded-lg border bg-surface p-4 sm:p-6")}>
          <FormEntity.Provider value={entityName}>
            <SchemaFormFields
              form={form}
              fields={fields}
              errors={errors}
              onFieldChange={onFieldChange}
              locales={locales}
              locale={locale}
              canEdit={canEdit}
              custom={custom}
            />
          </FormEntity.Provider>
        </div>
      )}
      {/* Above the bar it answers: where the eyes are after pressing Save. */}
      {chrome ? null : serverAlert}
      {editable && !chrome ? (
        <SaveBar
          // A new item has nothing saved to go back to.
          dirty={dirty && !!version}
          unsaved={t(E.unsaved)}
          discard={t(E.discard)}
          onDiscard={() => form.reset(initial)}
          className={props.bare ? cn(BARE_BAR, "pb-0") : undefined}
        >
          <SubmitButton
            pending={submitting}
            creating={!version}
            disabled={submitting || (!!version && !dirty)}
          >
            {submitting ? t(E.saving) : version ? t(E.save) : t(E.create)}
          </SubmitButton>
        </SaveBar>
      ) : null}
      <Dialog
        open={conflict}
        onOpenChange={setConflict}
        title={t(E.conflictTitle)}
        description={t(E.conflictBody)}
        footer={
          <>
            <Button variant="outline" onClick={() => setConflict(false)}>
              {t(E.keepEditing)}
            </Button>
            <Button
              variant="secondary"
              onClick={async () => {
                setConflict(false);
                await reloadLatest();
              }}
            >
              {t(E.reload)}
            </Button>
            <Button
              variant="destructive"
              onClick={async () => {
                setConflict(false);
                await overwrite();
              }}
            >
              {t(E.overwrite)}
            </Button>
          </>
        }
      />
      <ConfirmDialog
        open={asking !== null}
        // Closing without confirming (Cancel, Escape) answers no; after a yes this changes nothing.
        onOpenChange={(open) => {
          if (open) return;
          asking?.answer(false);
          setAsking(null);
        }}
        title={asking?.question.title ?? ""}
        description={asking?.question.body[0]}
        confirmLabel={asking?.question.confirmLabel ?? t(E.save)}
        cancelLabel={t(E.keepEditing)}
        onConfirm={() => asking?.answer(true)}
      >
        {asking?.question.body.slice(1).map((p) => (
          <p key={p} className="text-sm text-muted-foreground">
            {p}
          </p>
        ))}
      </ConfirmDialog>
      <LeaveGuard unsaved={unsaved} />
    </form>
  );
}

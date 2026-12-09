/**
 * The keys and queries of the forms and their submissions. A form is content: its lists and items
 * are under the content keys, so what refreshes "forms" there refreshes these too.
 */
import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import { api } from "../../api/client.ts";
import { contentKeys } from "../../content/queries.ts";

export const formKeys = {
  /** Every list of forms, of every event. */
  lists: (orgId: string) => contentKeys.list(orgId, "forms"),
  /** The forms list of an event. */
  list: (orgId: string, eventId: string) => contentKeys.list(orgId, "forms", eventId),
  /** Every form of an event, those in the trash too, for the inbox; under the forms list's key. */
  inbox: (orgId: string, eventId: string) => contentKeys.list(orgId, "forms", eventId, "inbox"),
  /** One form; `null` for a form not created yet, which is never read. */
  item: (orgId: string, id: string | null) => contentKeys.item(orgId, "forms", id),
  settings: (orgId: string, formId: string) => [orgId, "form-settings", formId] as const,
  usage: (orgId: string, formId: string) => [orgId, "form-usage", formId] as const,
  link: (orgId: string, formId: string | undefined, key: string) =>
    [orgId, "form-link", formId, key] as const,
  /** The event's look the preview draws a form with, in every language. */
  previewLook: (orgId: string, eventId: string) => [orgId, "form-preview-look", eventId] as const,
  previewLookIn: (orgId: string, eventId: string, locale: string) =>
    [orgId, "form-preview-look", eventId, locale] as const,
};

/** What only the organizers see of a form: who is told, and how long submissions are kept. */
export const formSettingsQuery = (orgId: string, formId: string) =>
  queryOptions({
    queryKey: formKeys.settings(orgId, formId),
    queryFn: () => api.formSettings.get(formId),
  });

/** Where a form is shown, labelled in `locale`. */
export const formUsageQuery = (orgId: string, formId: string, locale: string) =>
  queryOptions({
    queryKey: formKeys.usage(orgId, formId),
    queryFn: () => api.forms.listUsage(formId, { locale }),
  });

/**
 * A form's own address. `key` is the form's key, which the address holds: a renamed key reads it
 * again. The share panel and the preview read it under one key.
 */
export const formLinkQuery = (orgId: string, formId: string | undefined, key: string) =>
  queryOptions({
    queryKey: formKeys.link(orgId, formId, key),
    queryFn: () => api.forms.link(formId!),
    enabled: Boolean(formId),
  });

type SubmissionsParams = NonNullable<Parameters<typeof api.formSubmissions.list>[0]>;

export const submissionKeys = {
  /** The lists, the counts, the summaries and the single submissions. */
  all: (orgId: string) => [orgId, "form-submissions"] as const,
  /** Every list that was read, whatever narrows it. */
  lists: (orgId: string) => [orgId, "form-submissions", "list"] as const,
  list: (orgId: string, params: SubmissionsParams) =>
    [orgId, "form-submissions", "list", params] as const,
  one: (orgId: string, id: string | null) => [orgId, "form-submissions", "one", id] as const,
  /** The counts of every event's forms. */
  counts: (orgId: string) => [orgId, "form-submissions", "counts"] as const,
  countsOf: (orgId: string, eventId: string) =>
    [orgId, "form-submissions", "counts", eventId] as const,
  /** Every form's summary, over every range. */
  summaries: (orgId: string) => [orgId, "form-submissions", "summary"] as const,
};

/** The submissions that `params` narrow the list to, fifty at a time. */
export const submissionsQuery = (orgId: string, params: SubmissionsParams) =>
  infiniteQueryOptions({
    queryKey: submissionKeys.list(orgId, params),
    queryFn: ({ pageParam }) =>
      api.formSubmissions.list({
        ...params,
        limit: 50,
        ...(pageParam ? { cursor: pageParam } : {}),
      }),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

/** One submission by id, for one the list on screen does not hold. */
export const submissionQuery = (orgId: string, id: string | null) =>
  queryOptions({
    queryKey: submissionKeys.one(orgId, id),
    queryFn: () => api.formSubmissions.get(id!),
    enabled: Boolean(id),
    retry: false,
  });

/** What a form's submissions add up to over a range of days of `timeZone`. */
export const submissionSummaryQuery = (
  orgId: string,
  formId: string,
  range: { from: string; to: string },
  timeZone: string,
) =>
  queryOptions({
    queryKey: [...submissionKeys.summaries(orgId), formId, range.from, range.to, timeZone] as const,
    queryFn: () => api.forms.summary(formId, { ...range, timeZone }),
    staleTime: 30_000,
  });

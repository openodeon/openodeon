/**
 * Who gets a notification (the notification's `audience`): everyone, or the people who favorited
 * one item picked with the link pickers' search, narrowed by languages, platforms and topics; and
 * how many phones that is now, by platform and by language, from `POST /v1/push/audience` as it
 * changes.
 */
import { msg } from "@openodeon/i18n";
import { LINK_TARGET_ENTITIES, type LinkTargetEntity } from "@openodeon/schema";
import type { PushAudienceSize } from "@openodeon/sdk";
import { Badge, Button, Checkbox, Field, Input, Select, Spinner, cn } from "@openodeon/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Users, X } from "lucide-react";
import { useId, useState } from "react";
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";
import { EntityItemTarget } from "../../editor/widgets/link.tsx";
import { useEntityKindLabel } from "../../editor/widgets/link-data.ts";
import { errorMessage } from "../../i18n/errors.ts";
import { useFormat } from "../../i18n/format.ts";
import { languageName, useI18n, useT } from "../../i18n/i18n.tsx";
import { useDebounced } from "../../lists/debounce.ts";
import { cleanAudience, PLATFORMS, TOPIC, type Audience } from "./model.ts";
import { audienceSizeQuery } from "./queries.ts";
import { NS } from "./strings.tsx";

export const NA = {
  heading: msg("admin.app.notifications.audience", "Who gets it"),
  who: msg("admin.app.notifications.audience.who", "People"),
  favorited: msg("admin.app.notifications.audience.favorited", "Who favorited an item"),
  kind: msg("admin.app.notifications.audience.kind", "Kind of item"),
  languages: msg("admin.app.notifications.audience.languages", "Languages"),
  languagesHelp: msg(
    "admin.app.notifications.audience.languages_help",
    "None ticked: every language. A language takes its regional variants (French takes French (Canada)).",
  ),
  platforms: msg("admin.app.notifications.audience.platforms", "Platforms"),
  topics: msg("admin.app.notifications.audience.topics", "Topics"),
  topicsHelp: msg(
    "admin.app.notifications.audience.topics_help",
    "Only phones that opted into one of these topics in the app. Leave empty for everyone.",
  ),
  addTopic: msg("admin.app.notifications.audience.add_topic", "Add"),
  removeTopic: msg("admin.app.notifications.audience.remove_topic", "Remove {topic}"),
  topicInvalid: msg(
    "admin.app.notifications.audience.topic_invalid",
    "Lowercase letters, digits, dots, dashes and underscores.",
  ),
  count: msg("admin.app.notifications.audience.count", "Reaches now"),
  countHelp: msg(
    "admin.app.notifications.audience.count_help",
    "Phones with the app that allowed notifications. The number is taken again when it is sent.",
  ),
  counting: msg("admin.app.notifications.audience.counting", "Counting…"),
  none: msg(
    "admin.app.notifications.audience.none",
    "No phone matches yet: nothing would be sent.",
  ),
  byLanguage: msg("admin.app.notifications.audience.by_language", "By language"),
  pickItem: msg(
    "admin.app.notifications.audience.pick_item",
    "Choose the item: until then, the count is everyone's.",
  ),
};

/** How many phones an audience reaches now, asked again as it changes (debounced). */
export function useAudienceSize(audience: Audience) {
  const { org } = useOrg();
  const { event } = useEventCtx();
  const clean = useDebounced(JSON.stringify(cleanAudience(audience)), 400);
  return useQuery({
    ...audienceSizeQuery(org.id, event.id, clean),
    placeholderData: keepPreviousData,
  });
}

export function AudienceBuilder({
  value,
  onChange,
  disabled,
  onItemName,
}: {
  value: Audience;
  onChange: (a: Audience) => void;
  disabled: boolean;
  /** The name of the favorited item, once picked, for the confirmation. */
  onItemName?: (name: string | undefined) => void;
}) {
  const t = useT();
  const { locale: ui } = useI18n();
  const ctx = useEventCtx();
  const kindLabel = useEntityKindLabel();
  const whoId = useId();
  // The kind chosen before its item is: kept here, the audience only holds a whole `favorited`.
  const [kind, setKind] = useState<LinkTargetEntity | null>(value.favorited?.kind ?? null);
  const favoriting = kind !== null;
  const toggle = <T extends string>(list: readonly T[] | undefined, x: T, on: boolean): T[] =>
    on ? [...new Set([...(list ?? []), x])] : (list ?? []).filter((y) => y !== x);
  const platforms = value.platforms ?? [];
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start gap-4">
        <Field label={t(NA.who)} id={whoId} className="w-64">
          <Select
            value={favoriting ? "favorited" : "everyone"}
            disabled={disabled}
            onChange={(e) => {
              if (e.target.value === "everyone") {
                setKind(null);
                const { favorited: _gone, ...rest } = value;
                onChange(rest);
              } else setKind("session");
            }}
          >
            <option value="everyone">{t(NS.everyone)}</option>
            <option value="favorited">{t(NA.favorited)}</option>
          </Select>
        </Field>
        {favoriting ? (
          <>
            <Field label={t(NA.kind)} className="w-44">
              <Select
                value={kind}
                disabled={disabled}
                onChange={(e) => {
                  setKind(e.target.value as LinkTargetEntity);
                  const { favorited: _gone, ...rest } = value;
                  onChange(rest);
                }}
              >
                {LINK_TARGET_ENTITIES.map((k) => (
                  <option key={k} value={k}>
                    {kindLabel(k)}
                  </option>
                ))}
              </Select>
            </Field>
            <EntityItemTarget
              key={kind}
              entity={kind}
              id={value.favorited?.id}
              disabled={disabled}
              detailPages={undefined}
              className="min-w-56 flex-1"
              onChange={(id, name) => {
                onItemName?.(name);
                onChange(
                  id
                    ? { ...value, favorited: { kind, id } }
                    : (({ favorited: _gone, ...rest }) => rest)(value),
                );
              }}
            />
          </>
        ) : null}
      </div>
      {favoriting && !value.favorited ? (
        <p className="text-xs text-warning">{t(NA.pickItem)}</p>
      ) : null}
      <div className="flex flex-wrap items-start gap-x-8 gap-y-4">
        {ctx.locales.length > 1 ? (
          <Field label={t(NA.languages)} help={t(NA.languagesHelp)} group className="max-w-sm">
            <div className="flex flex-wrap gap-x-4 gap-y-1.5">
              {ctx.locales.map((l) => (
                <label key={l} className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={value.locales?.includes(l) ?? false}
                    disabled={disabled}
                    onChange={(e) => {
                      const next = toggle(value.locales, l, e.currentTarget.checked);
                      const { locales: _gone, ...rest } = value;
                      onChange(next.length ? { ...rest, locales: next } : rest);
                    }}
                  />
                  {languageName(l, ui)}
                </label>
              ))}
            </div>
          </Field>
        ) : null}
        <Field label={t(NA.platforms)} group>
          <div className="flex flex-wrap gap-x-4 gap-y-1.5">
            {PLATFORMS.map((p) => (
              <label key={p} className="flex items-center gap-2 text-sm">
                <Checkbox
                  // No filter is both: unticking one keeps the other.
                  checked={platforms.length === 0 || platforms.includes(p)}
                  disabled={disabled || (platforms.length === 1 && platforms[0] === p)}
                  onChange={(e) => {
                    const on = e.currentTarget.checked;
                    const current = platforms.length ? platforms : [...PLATFORMS];
                    const next = toggle(current, p, on);
                    const { platforms: _gone, ...rest } = value;
                    onChange(
                      next.length === PLATFORMS.length ? rest : { ...rest, platforms: next },
                    );
                  }}
                />
                {t(NS[p])}
              </label>
            ))}
          </div>
        </Field>
      </div>
      <TopicsField
        value={value.topics ?? []}
        disabled={disabled}
        onChange={(topics) => {
          const { topics: _gone, ...rest } = value;
          onChange(topics.length ? { ...rest, topics } : rest);
        }}
      />
    </div>
  );
}

function TopicsField({
  value,
  onChange,
  disabled,
}: {
  value: string[];
  onChange: (topics: string[]) => void;
  disabled: boolean;
}) {
  const t = useT();
  const [text, setText] = useState("");
  const [error, setError] = useState(false);
  const add = () => {
    const topics = text
      .split(/[\s,]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (!topics.length) return;
    if (topics.some((s) => !TOPIC.test(s))) return setError(true);
    onChange([...new Set([...value, ...topics])].slice(0, 20));
    setText("");
  };
  return (
    <Field
      label={t(NA.topics)}
      help={t(NA.topicsHelp)}
      error={error ? t(NA.topicInvalid) : undefined}
      className="max-w-xl"
    >
      <div className="flex flex-col gap-2">
        {value.length ? (
          <ul className="flex flex-wrap gap-1.5">
            {value.map((topic) => (
              <li key={topic}>
                <Badge tone="primary" className="gap-1 py-0.5 ps-2 pe-1 font-mono">
                  {topic}
                  {disabled ? null : (
                    <button
                      type="button"
                      className="rounded-full p-0.5 hover:bg-background/60"
                      aria-label={t(NA.removeTopic, { topic })}
                      onClick={() => onChange(value.filter((x) => x !== topic))}
                    >
                      <X aria-hidden="true" />
                    </button>
                  )}
                </Badge>
              </li>
            ))}
          </ul>
        ) : null}
        {disabled ? null : (
          <div className="flex gap-2">
            <TopicInput
              value={text}
              onChange={(v) => (setText(v), setError(false))}
              onEnter={add}
            />
            <Button type="button" variant="outline" onClick={add} disabled={!text.trim()}>
              {t(NA.addTopic)}
            </Button>
          </div>
        )}
      </div>
    </Field>
  );
}

function TopicInput({
  value,
  onChange,
  onEnter,
}: {
  value: string;
  onChange: (v: string) => void;
  onEnter: () => void;
}) {
  return (
    <Input
      value={value}
      className="w-56 font-mono"
      placeholder="news" // i18n-ignore: an example topic
      autoCapitalize="off"
      spellCheck={false}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          onEnter();
        }
      }}
    />
  );
}

/** The audience's size now, with its split by platform and language. */
export function AudienceCount({ query }: { query: ReturnType<typeof useAudienceSize> }) {
  const t = useT();
  const f = useFormat();
  const { locale: ui } = useI18n();
  const size: PushAudienceSize | undefined = query.data;
  const loading = query.isFetching;
  return (
    <div
      className="flex flex-col gap-3 rounded-md border bg-muted/40 p-3"
      data-testid="audience-count"
      aria-live="polite"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium text-muted-foreground">{t(NA.count)}</p>
          <p className="flex items-center gap-2 text-2xl font-semibold tabular-nums">
            <Users className="size-5 text-muted-foreground" aria-hidden="true" />
            {size ? (
              <span data-testid="audience-total">{t(NS.phones, { count: size.total })}</span>
            ) : query.error ? (
              "–"
            ) : (
              <Spinner label={t(NA.counting)} />
            )}
          </p>
        </div>
        {loading && size ? <Spinner label={t(NA.counting)} /> : null}
      </div>
      {query.error ? (
        <p className="text-xs text-destructive">{errorMessage(t, query.error)}</p>
      ) : null}
      {size ? (
        <>
          {size.total === 0 ? <p className="text-xs text-warning">{t(NA.none)}</p> : null}
          <SplitBar
            parts={PLATFORMS.map((p) => ({ label: t(NS[p]), value: size.platforms[p] }))}
            format={f.number}
          />
          {Object.keys(size.locales).length ? (
            <div>
              <p className="mb-1 text-xs font-medium text-muted-foreground">{t(NA.byLanguage)}</p>
              <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
                {Object.entries(size.locales)
                  .sort((a, b) => b[1] - a[1])
                  .map(([l, n]) => (
                    <li key={l} className="tabular-nums">
                      <span className="text-muted-foreground">{languageName(l, ui)}</span>{" "}
                      {f.number(n)}
                    </li>
                  ))}
              </ul>
            </div>
          ) : null}
        </>
      ) : null}
      <p className="text-xs text-muted-foreground">{t(NA.countHelp)}</p>
    </div>
  );
}

/** Two shares of a whole side by side, each labelled with its number. */
function SplitBar({
  parts,
  format,
}: {
  parts: { label: string; value: number }[];
  format: (n: number) => string;
}) {
  const total = parts.reduce((s, p) => s + p.value, 0);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        {parts.map((p, i) => (
          <span
            key={p.label}
            className={cn(i === 0 ? "bg-foreground/70" : "bg-success")}
            style={{ width: total ? `${(p.value / total) * 100}%` : "0%" }}
          />
        ))}
      </div>
      <ul className="flex justify-between gap-3 text-xs tabular-nums">
        {parts.map((p, i) => (
          <li key={p.label} className="flex items-center gap-1.5">
            <span
              className={cn("size-2 rounded-full", i === 0 ? "bg-foreground/70" : "bg-success")}
              aria-hidden="true"
            />
            <span className="text-muted-foreground">{p.label}</span> {format(p.value)}
          </li>
        ))}
      </ul>
    </div>
  );
}

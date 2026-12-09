/**
 * A build's log, tailed live (`GET /v1/builds/{id}/logs?cursor=`): lines in monospace that wrap,
 * read again every two seconds until the server says no line will follow. It follows the end while
 * the person is there, stops following once they scroll up, and comes back when they scroll down.
 * The whole log can be copied.
 */
import { msg } from "@openodeon/i18n";
import type { BuildLogPage } from "@openodeon/sdk";
import { Alert, Button, useToast } from "@openodeon/ui";
import { ArrowDown, Copy } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../api/client.ts";
import { useEventCtx } from "../../content/context.tsx";
import { errorMessage } from "../../i18n/errors.ts";
import { useFormat } from "../../i18n/format.ts";
import { useT } from "../../i18n/i18n.tsx";
import { LOG_POLL_MS } from "./model.ts";

export const BLog = {
  heading: msg("admin.app.builds.logs", "Log"),
  empty: msg("admin.app.builds.logs.empty", "No line yet."),
  waiting: msg(
    "admin.app.builds.logs.waiting",
    "Lines appear here once a build machine takes the build.",
  ),
  live: msg("admin.app.builds.logs.live", "Live"),
  ended: msg("admin.app.builds.logs.ended", "Complete"),
  copy: msg("admin.app.builds.logs.copy", "Copy the log"),
  copied: msg("admin.app.builds.logs.copied", "Log copied."),
  follow: msg("admin.app.builds.logs.follow", "Follow the end"),
  lines: msg("admin.app.builds.logs.lines", "{count, plural, one {# line} other {# lines}}"),
};

type Line = BuildLogPage["items"][number];

/** Reads a log page after page, until the server says it is complete (`nextCursor: null`). */
export function useBuildLog(id: string) {
  const [lines, setLines] = useState<Line[]>([]);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const cursor = useRef<string | undefined>(undefined);
  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        // Several pages at once when the agent wrote faster than we read.
        for (;;) {
          const page = await api.builds.listLogs(id, { cursor: cursor.current, limit: 500 });
          if (stop) return;
          if (page.items.length) setLines((l) => [...l, ...page.items]);
          setError(null);
          if (page.nextCursor === null) {
            setDone(true);
            return;
          }
          cursor.current = page.nextCursor;
          if (page.items.length < 500) break;
        }
      } catch (e) {
        if (!stop) setError(e);
      }
      if (!stop) timer = setTimeout(() => void tick(), LOG_POLL_MS);
    };
    void tick();
    return () => {
      stop = true;
      if (timer) clearTimeout(timer);
    };
  }, [id]);
  return { lines, done, error };
}

export function BuildLog({ id }: { id: string }) {
  const t = useT();
  const f = useFormat();
  const toast = useToast();
  const { lines, done, error } = useBuildLog(id);
  const { timeZone } = useEventCtx();
  // Each line's time to the second, in the edition's time zone like the build's timeline.
  const clock = useMemo(
    () => new Intl.DateTimeFormat(f.locale, { timeStyle: "medium", hourCycle: "h23", timeZone }),
    [f.locale, timeZone],
  );
  const box = useRef<HTMLDivElement>(null);
  const [following, setFollowing] = useState(true);
  const toEnd = useCallback(() => {
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);
  useEffect(() => {
    if (following) toEnd();
  }, [lines.length, following, toEnd]);
  const onScroll = () => {
    const el = box.current;
    if (!el) return;
    setFollowing(el.scrollHeight - el.scrollTop - el.clientHeight < 24);
  };
  const copy = async () => {
    await navigator.clipboard?.writeText(lines.map((l) => l.line).join("\n"));
    toast({ title: t(BLog.copied), tone: "success" });
  };
  return (
    <section aria-labelledby="build-log" className="flex flex-col gap-2" data-testid="build-log">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 id="build-log" className="text-base font-semibold">
            {t(BLog.heading)}
          </h2>
          <span className="text-xs text-muted-foreground">
            {t(BLog.lines, { count: lines.length })}
            {" · "}
            {done ? (
              t(BLog.ended)
            ) : (
              <span className="inline-flex items-center gap-1 text-info">
                <span className="size-1.5 animate-pulse rounded-full bg-info" aria-hidden="true" />
                {t(BLog.live)}
              </span>
            )}
          </span>
        </div>
        <div className="flex gap-2">
          {!following ? (
            <Button size="sm" variant="ghost" onClick={() => (setFollowing(true), toEnd())}>
              <ArrowDown aria-hidden="true" />
              {t(BLog.follow)}
            </Button>
          ) : null}
          <Button size="sm" variant="outline" onClick={() => void copy()} disabled={!lines.length}>
            <Copy aria-hidden="true" />
            {t(BLog.copy)}
          </Button>
        </div>
      </div>
      {error ? <Alert tone="danger">{errorMessage(t, error)}</Alert> : null}
      <div
        ref={box}
        onScroll={onScroll}
        tabIndex={0}
        role="log"
        aria-live="off"
        aria-label={t(BLog.heading)}
        className="max-h-[28rem] min-h-40 overflow-y-auto rounded-md border bg-rail p-3 font-mono text-xs leading-5 text-rail-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        {lines.length ? (
          <ol>
            {lines.map((l) => (
              <li key={l.seq} className="flex gap-3">
                <time
                  dateTime={l.at}
                  className="shrink-0 text-rail-muted tabular-nums select-none"
                  title={f.dateTime(l.at)}
                >
                  {clock.format(new Date(l.at))}
                </time>
                <span className="min-w-0 break-words whitespace-pre-wrap">{l.line}</span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-rail-muted">{done ? t(BLog.empty) : t(BLog.waiting)}</p>
        )}
      </div>
    </section>
  );
}

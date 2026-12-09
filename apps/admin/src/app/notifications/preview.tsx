/**
 * How a notification looks on a locked phone, in one locale: an iPhone lock screen and an Android
 * notification shade, each cutting the title and message where phones usually do, with what the
 * phone falls back to when the locale has no text, and character guidance beside them.
 */
import { msg } from "@openodeon/i18n";
import { cn } from "@openodeon/ui";
import { TriangleAlert } from "lucide-react";
import { languageName, useI18n, useT } from "../../i18n/i18n.tsx";
import { useFormat } from "../../i18n/format.ts";
import { overflow, SHOWN, textFor, type Platform } from "./model.ts";
import { NS } from "./strings.tsx";

export const NP = {
  heading: msg("admin.app.notifications.preview", "On a locked phone"),
  now: msg("admin.app.notifications.preview.now", "now"),
  placeholderTitle: msg("admin.app.notifications.preview.placeholder_title", "Title"),
  placeholderBody: msg("admin.app.notifications.preview.placeholder_body", "Message"),
  fallback: msg(
    "admin.app.notifications.preview.fallback",
    "No {language} text yet: phones in {language} get the {source} text shown here.",
  ),
  guide: msg(
    "admin.app.notifications.preview.guide",
    "Phones show about {iosTitle} characters of the title and {iosBody} of the message on an iPhone lock screen, and one line of each in Android's notification shade until it is expanded. Put what matters first.",
  ),
  cut: msg(
    "admin.app.notifications.preview.cut",
    "{part} is {count} characters: {platforms} cut it.",
  ),
  partTitle: msg("admin.app.notifications.preview.part_title", "The title"),
  partBody: msg("admin.app.notifications.preview.part_body", "The message"),
};

export function NotificationPreview({
  title,
  body,
  locale,
  defaultLocale,
  locales,
  appName,
}: {
  title: Record<string, string>;
  body: Record<string, string>;
  locale: string;
  defaultLocale: string;
  locales: readonly string[];
  appName: string;
}) {
  const t = useT();
  const f = useFormat();
  const { locale: ui } = useI18n();
  const ti = textFor(title, locale, defaultLocale, locales);
  const bo = textFor(body, locale, defaultLocale, locales);
  const fellBack = [ti, bo].find((x) => x && x.locale !== locale);
  const shown = { title: ti?.text ?? "", body: bo?.text ?? "" };
  const cuts = (["title", "body"] as const)
    .map((part) => ({ part, platforms: overflow(shown[part], part) }))
    .filter((c) => c.platforms.length);
  return (
    <section
      aria-label={t(NP.heading)}
      className="flex flex-col gap-3"
      data-testid="notification-preview"
    >
      <h2 className="text-sm font-semibold">{t(NP.heading)}</h2>
      {fellBack ? (
        <p className="text-xs text-warning">
          {t(NP.fallback, {
            language: languageName(locale, ui),
            source: languageName(fellBack.locale, ui),
          })}
        </p>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
        <Phone
          platform="ios"
          appName={appName}
          title={shown.title}
          body={shown.body}
          locale={fellBack?.locale ?? locale}
        />
        <Phone
          platform="android"
          appName={appName}
          title={shown.title}
          body={shown.body}
          locale={fellBack?.locale ?? locale}
        />
      </div>
      <p className="text-xs text-muted-foreground">
        {t(NP.guide, { iosTitle: f.number(SHOWN.ios.title), iosBody: f.number(SHOWN.ios.body) })}
      </p>
      {cuts.map((c) => (
        <p key={c.part} className="flex items-start gap-1.5 text-xs text-warning" role="note">
          <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
          {t(NP.cut, {
            part: t(c.part === "title" ? NP.partTitle : NP.partBody),
            count: f.number([...shown[c.part]].length),
            platforms: f.list(c.platforms.map((p) => t(NS[p]))),
          })}
        </p>
      ))}
    </section>
  );
}

function Phone({
  platform,
  appName,
  title,
  body,
  locale,
}: {
  platform: Platform;
  appName: string;
  title: string;
  body: string;
  locale: string;
}) {
  const t = useT();
  const initial = [...(appName.trim() || "A")][0]!.toUpperCase();
  const label = t(NS[platform]);
  if (platform === "ios") {
    return (
      <figure className="flex flex-col gap-1.5">
        <figcaption className="text-xs font-medium text-muted-foreground">{label}</figcaption>
        <div
          className="rounded-2xl bg-gradient-to-b from-slate-700 via-slate-800 to-slate-900 p-3 pt-4"
          data-testid="preview-ios"
        >
          <div className="mb-3 text-center font-light text-white/90 tabular-nums">
            <span className="text-3xl leading-none">9:41</span>
          </div>
          <div
            lang={locale}
            className="flex gap-2.5 rounded-2xl bg-white/80 p-2.5 text-slate-900 shadow-sm backdrop-blur"
          >
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary text-sm font-semibold text-primary-foreground">
              {initial}
            </span>
            <div className="min-w-0 flex-1 text-[13px] leading-[1.25]">
              <div className="flex items-baseline gap-2">
                <p
                  className={cn(
                    "min-w-0 flex-1 truncate font-semibold",
                    !title && "text-slate-400",
                  )}
                >
                  {title || t(NP.placeholderTitle)}
                </p>
                <span className="shrink-0 text-[11px] text-slate-500">{t(NP.now)}</span>
              </div>
              <p className={cn("line-clamp-4 break-words", !body && "text-slate-400")}>
                {body || t(NP.placeholderBody)}
              </p>
            </div>
          </div>
        </div>
      </figure>
    );
  }
  return (
    <figure className="flex flex-col gap-1.5">
      <figcaption className="text-xs font-medium text-muted-foreground">{label}</figcaption>
      <div
        className="rounded-2xl bg-slate-200 p-3 pt-4 dark:bg-slate-800"
        data-testid="preview-android"
      >
        <div className="mb-3 flex justify-between px-1 text-[11px] font-medium text-slate-600 tabular-nums dark:text-slate-300">
          <span>9:41</span>
          <span aria-hidden="true">▾</span>
        </div>
        <div
          lang={locale}
          className="rounded-3xl bg-white p-3 text-slate-900 shadow-sm dark:bg-slate-700 dark:text-slate-50"
        >
          <div className="mb-1 flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-300">
            <span className="flex size-4 items-center justify-center rounded-full bg-primary text-[9px] font-semibold text-primary-foreground">
              {initial}
            </span>
            <span className="truncate">{appName}</span>
            <span aria-hidden="true">·</span>
            <span>{t(NP.now)}</span>
          </div>
          <p className={cn("truncate text-[13px] font-semibold", !title && "text-slate-400")}>
            {title || t(NP.placeholderTitle)}
          </p>
          <p
            className={cn(
              "truncate text-[13px] text-slate-600 dark:text-slate-200",
              !body && "text-slate-400",
            )}
          >
            {body || t(NP.placeholderBody)}
          </p>
        </div>
      </div>
    </figure>
  );
}

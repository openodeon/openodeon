/**
 * Link targets as the app resolves them (`ResolvedLink.resolve`, `Navigation/Router.swift`). A
 * link that does not resolve is null and renders nothing.
 *
 * - `screen`: the screen is in the app. In the phone frame it opens that screen.
 * - `entity`: the item is in its feed. The app opens its detail screen; the frame draws none, so
 *   the link is drawn and leads nowhere.
 * - `form`: the form is in the `forms` feed (it is public). The app opens a screen with the form;
 *   the frame draws none, so the link is drawn and leads nowhere.
 * - `url`: an http or https address, which the app opens in its in-app browser. With the
 *   install's logo.dev key it carries the logo of its site.
 * - `email`, `phone`: always.
 * - `page`: never. A block of the app does not lead to a page of the website.
 *
 * Without a label a link shows the screen's title, the item's name, the form's title (else the
 * event's name), the address's host, the email address or the number.
 */
import { linkLogoUrl, type LinkTargetEntity, type LinkTargetItem } from "@openodeon/schema";
import { APP_SCREEN_PATH } from "../preview-messages.ts";
import type { FeedName } from "../types.ts";
import type { AppContext } from "./contract.ts";
import type { IconName } from "./icons.tsx";

export interface AppLink {
  label: string;
  /** `route`: a screen of the app. `browser`: a web page in the in-app browser. `external`: mail, phone. */
  kind: "route" | "browser" | "external";
  /** Where the frame's link leads: a screen's path, or the address. Absent for a detail screen. */
  href?: string;
  /** The icon a row shows at its trailing edge. */
  icon: IconName;
  /**
   * A web address's: the logo of its site, which a row shows before the label. Absent
   * without the install's logo.dev key, and where pictures are placeholders.
   */
  logo?: string;
}

const ENTITY_FEED: Record<LinkTargetEntity, FeedName> = {
  participant: "participants",
  activity: "activities",
  place: "places",
  article: "articles",
  session: "sessions",
};

/** The path of a screen with the picks of `params` in its query. */
export function screenHref(
  screenId: string,
  params: Record<string, string | undefined> = {},
): string {
  const query = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") query.set(k, v);
  const search = query.toString();
  return `${APP_SCREEN_PATH}${encodeURIComponent(screenId)}${search ? `?${search}` : ""}`;
}

/** This screen with `params` set over the picks it already holds: a day tab, a view switch. */
export function selfHref(ctx: AppContext, params: Record<string, string | undefined>): string {
  return screenHref(ctx.screen?.id ?? "", { ...Object.fromEntries(ctx.query), ...params });
}

function host(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export function resolveAppLink(
  ctx: AppContext,
  link: LinkTargetItem | null | undefined,
): AppLink | null {
  if (!link) return null;
  const label = link.label || undefined;
  switch (link.kind) {
    case "screen": {
      const screen = ctx.snapshot.screens.find((s) => s.id === link.screenId);
      return screen
        ? {
            label: label ?? screen.title,
            kind: "route",
            href: screenHref(screen.id),
            icon: "chevronForward",
          }
        : null;
    }
    case "entity": {
      const feed = link.entity ? ENTITY_FEED[link.entity] : undefined;
      if (!feed || !link.id) return null;
      const item = ctx.data.get(feed, link.id) as { name?: string; title?: string } | undefined;
      return item
        ? { label: label ?? item.name ?? item.title ?? "", kind: "route", icon: "chevronForward" }
        : null;
    }
    case "form": {
      const form = link.formId ? ctx.data.get("forms", link.formId) : undefined;
      return form
        ? {
            label: label ?? (form.title || ctx.snapshot.event.name || ""),
            kind: "route",
            icon: "chevronForward",
          }
        : null;
    }
    case "url": {
      if (!link.url || !/^https?:\/\//i.test(link.url)) return null;
      const logo =
        ctx.media === "live"
          ? linkLogoUrl(ctx.snapshot.logoDevToken, link.url, { dark: ctx.tokens.dark })
          : null;
      return {
        label: label ?? host(link.url),
        kind: "browser",
        href: link.url,
        icon: "arrowUpForward",
        ...(logo ? { logo } : {}),
      };
    }
    case "email":
      return link.email
        ? {
            label: label ?? link.email,
            kind: "external",
            href: `mailto:${link.email}`,
            icon: "envelope",
          }
        : null;
    case "phone":
      return link.phone
        ? {
            label: label ?? link.phone,
            kind: "external",
            href: `tel:${link.phone.replace(/[^+0-9]/g, "")}`,
            icon: "phone",
          }
        : null;
    default:
      return null;
  }
}

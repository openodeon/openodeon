/**
 * What a notification opens when tapped (the notification's `link`): nothing (the app), a session,
 * an artist, a place or an article found by search, a screen of the live app, or a web address,
 * chosen in the link picker. Links carry no label: the notification's own text is what the person
 * reads.
 */
import { msg } from "@openodeon/i18n";
import type { LinkTarget, LinkTargetKind } from "@openodeon/schema";
import { Field } from "@openodeon/ui";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useOrg } from "../../auth/session.tsx";
import { useEventCtx } from "../../content/context.tsx";
import { appLiveScreensQuery } from "../queries.ts";
import {
  EditorFieldProvider,
  useEditorField,
  type EditorFieldContext,
} from "../../editor/widgets/context.ts";
import { LinkRow } from "../../editor/widgets/link.tsx";
import { useT } from "../../i18n/i18n.tsx";
import type { PushLink } from "./model.ts";

export const NK = {
  opens: msg("admin.app.notifications.link", "Opens"),
  opensHelp: msg(
    "admin.app.notifications.link_help",
    "What the app shows when the notification is tapped.",
  ),
  app: msg("admin.app.notifications.link.app", "The app"),
  noLive: msg(
    "admin.app.notifications.link.no_live",
    "The app is not published yet: only screens of the published app can be opened.",
  ),
  screenGone: msg(
    "admin.app.notifications.link.screen_gone",
    "This screen is not in the published app any more: phones will open the app instead.",
  ),
};

/** The screens of the app's live version, with their titles, for a `screen` link. */
export function useLiveScreens() {
  const { org } = useOrg();
  const { event } = useEventCtx();
  return useQuery(appLiveScreensQuery(org.id, event.id));
}

/** What this screen offers: an item, a screen of the published app, a web address. */
const KINDS: readonly LinkTargetKind[] = ["entity", "screen", "url"];

export function NotificationLinkPicker({
  value,
  onChange,
  disabled,
}: {
  value: PushLink | undefined;
  onChange: (l: PushLink | undefined) => void;
  disabled: boolean;
}) {
  const t = useT();
  const base = useEditorField();
  const screens = useLiveScreens();
  // The picker and the row read the screens a link can open from the field context: here those of
  // the published app, the only ones a phone has.
  const context = useMemo<EditorFieldContext>(
    () => ({
      locales: base.locales,
      defaultLocale: base.defaultLocale,
      locale: base.defaultLocale,
      access: "edit",
      surface: "app",
      screens: screens.data ?? [],
    }),
    [base.locales, base.defaultLocale, screens.data],
  );
  return (
    <EditorFieldProvider value={context}>
      <Field label={t(NK.opens)} help={t(NK.opensHelp)} className="max-w-xl">
        <div data-testid="notification-link">
          <LinkRow
            link={value as LinkTarget | undefined}
            kinds={KINDS}
            editable={!disabled}
            // Without a link the notification opens the app, which is a choice too.
            placeholder={t(NK.app)}
            changeWhenEmpty
            // Not said while the screens are still being read.
            screenGone={screens.data ? t(NK.screenGone) : ""}
            empty={screens.data === null ? { screen: t(NK.noLive) } : undefined}
            onPick={(link) => onChange(link as PushLink)}
            onRemove={() => onChange(undefined)}
          />
        </div>
      </Field>
    </EditorFieldProvider>
  );
}

/**
 * The outdated translations of the app's texts, marked in the app screens' field rows as
 * the site editor marks them: the app document's paths (`name`, `screens:<id>:title`,
 * `screens:<id>:blocks:<block id>:heading`, `tabs:<id>:label`), read again after the draft saves,
 * and the controls' maintenance message, read again after each write of the controls. The default
 * app (never written) has no translation units, so nothing is marked.
 */
import type { ReactNode } from "react";
import { OutdatedProvider } from "../../editor/widgets/translation-path.tsx";
import { useOutdatedUnitsOf } from "../../site/shell/outdated.tsx";
import { useAppDraft, useAppSaveState } from "../draft/context.tsx";
import { useAppPaths } from "./paths.ts";

/** Marks the outdated translations of the app document in the fields inside. */
export function AppOutdatedScope({ children }: { children: ReactNode }) {
  const app = useAppDraft();
  const save = useAppSaveState();
  const paths = useAppPaths();
  const units = useOutdatedUnitsOf(app.id ? { entityType: "app", id: app.id } : null, {
    saveStatus: save.status,
    translations: paths.translations,
  });
  return <OutdatedProvider units={units}>{children}</OutdatedProvider>;
}

/** Marks the outdated translation of the maintenance message in the fields inside. */
export function ControlsOutdatedScope({
  version,
  children,
}: {
  /** The controls' `updatedAt`: null before their first write, when there is nothing to mark. */
  version: string | null;
  children: ReactNode;
}) {
  const paths = useAppPaths();
  const units = useOutdatedUnitsOf(version ? { entityType: "app_controls" } : null, {
    version,
    translations: paths.translations,
  });
  return <OutdatedProvider units={units}>{children}</OutdatedProvider>;
}

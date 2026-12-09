/** The lazy pages: the helper that makes one, and the pages the routes of several areas show. */
import { lazy, type ComponentType } from "react";

// Pages load with their route, so the first load carries only the shell.
export const page = <K extends string>(
  load: () => Promise<Record<K, ComponentType<any>>>,
  name: K,
) => lazy(() => load().then((m) => ({ default: m[name] })));
export const EditionFormPage = page(() => import("./events.tsx"), "EditionFormPage");
export const EventFormPage = page(() => import("./events.tsx"), "EventFormPage");

/** How the editor answers an edit: a short message over the map, and a refused edit said. */
import { useToast } from "@openodeon/ui";
import { useCallback } from "react";
import { errorMessage } from "../../i18n/errors.ts";
import { useT } from "../../i18n/i18n.tsx";
import { MapEditError } from "../model.ts";
import { MS } from "../strings.ts";

export function useFeedback() {
  const t = useT();
  const toast = useToast();
  const notify = useCallback(
    (text: string, tone: "info" | "danger" = "info") =>
      toast({ title: text, tone: tone === "danger" ? "danger" : "info" }),
    [toast],
  );

  const run = useCallback(
    (fn: () => void): boolean => {
      try {
        fn();
        return true;
      } catch (err) {
        if (err instanceof MapEditError) {
          notify(
            err.code === "too_many_points"
              ? t(MS.tooManyPoints)
              : errorMessage(t, Object.assign(err, { status: 409 })),
            "danger",
          );
          return false;
        }
        throw err;
      }
    },
    [notify, t],
  );
  return { notify, run };
}

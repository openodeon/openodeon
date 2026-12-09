/**
 * The state of the import screens: the list with the start of a new import, and one import with
 * its working mapping and what is done to it (save, preview, apply, another target, a new file).
 */
import type { ImportMapping } from "@openodeon/sdk";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { api } from "../api/client.ts";
import { useWrite } from "../api/write.ts";
import { useOrg } from "../auth/session.tsx";
import { invalidateLookups, useEventCtx } from "../content/context.tsx";
import type { useT } from "../i18n/i18n.tsx";
import { useBasePath } from "../routes/content.tsx";
import { useDocumentTitle } from "../shell/page.tsx";
import { toDraft, toMapping, type Draft } from "./draft.ts";
import type { ImportTarget } from "./fields.ts";
import { useResourceLabel } from "./labels.ts";
import { importKeys, importQuery, importsQuery } from "./queries.ts";
import { IM } from "./strings.ts";

/** The list of imports and the start of a new one, from a file or the file of an earlier import. */
export function useNewImport(t: ReturnType<typeof useT>) {
  const { org, can } = useOrg();
  const ctx = useEventCtx();
  const base = useBasePath();
  const navigate = useNavigate();
  const resourceLabel = useResourceLabel();
  useDocumentTitle(t(IM.title));
  const [target, setTarget] = useState<ImportTarget>("sessions");
  const [reuse, setReuse] = useState("");
  const list = useQuery({ ...importsQuery(org.id, ctx.event.id), enabled: can("import:run") });
  const create = useWrite({
    run: async (src: { file: File } | { fileId: string }) => {
      const fileId =
        "fileId" in src
          ? src.fileId
          : (
              await api.files.upload(src.file, {
                headers: { "content-type": src.file.type || "text/plain" },
              })
            ).id;
      return api.imports.create(
        { ...(ctx.edition ? { editionId: ctx.edition.id } : {}), target, fileId },
        { event: ctx.event.id },
      );
    },
    invalidates: [importKeys.list(org.id, ctx.event.id)],
    after: (imp) => navigate({ to: `${base}/import/${imp.id}` }),
    failure: "inline",
  });
  return { can, base, resourceLabel, target, setTarget, reuse, setReuse, list, create };
}

/** One import: its working mapping, and what is done to it. */
export function useImport(id: string, t: ReturnType<typeof useT>) {
  const qc = useQueryClient();
  const { org, can } = useOrg();
  const base = useBasePath();
  const resourceLabel = useResourceLabel();
  const key = importKeys.item(org.id, id);
  const q = useQuery(importQuery(org.id, id));
  const imp = q.data;
  useDocumentTitle(t(IM.title));
  const [draft, setDraft] = useState<Draft | null>(null);
  const [dirty, setDirty] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [onlyErrors, setOnlyErrors] = useState(false);
  // The working copy follows the stored mapping until it is edited.
  useEffect(() => {
    if (imp && !dirty) setDraft(toDraft(imp.mapping));
  }, [imp, dirty]);
  // When an import finishes, lists and pickers show its items.
  const status = imp?.status;
  useEffect(() => {
    if (!status) return;
    // The list of imports shows each one's status.
    void qc.invalidateQueries({ queryKey: importKeys.all(org.id), refetchType: "none" });
    if (status === "applied") void invalidateLookups(qc, org.id);
  }, [status, qc, org.id]);
  const set = (next: Draft) => {
    setDraft(next);
    setDirty(true);
  };
  // A mapping's and a preview's failure show above their buttons.
  const save = useWrite({
    run: async (d: Draft) => {
      const r = await api.imports.putMapping(id, toMapping(d));
      qc.setQueryData(key, r);
      setDirty(false);
      return r;
    },
    done: t(IM.mappingSaved),
    failure: "inline",
  });
  const preview = useWrite({
    run: async () => {
      if (dirty && draft) {
        const r = await api.imports.putMapping(id, toMapping(draft));
        qc.setQueryData(key, r);
        setDirty(false);
        if (r.mappingProblems.length) return r;
      }
      return api.imports.preview(id);
    },
    after: (r) => qc.setQueryData(key, r),
    failure: "inline",
  });
  const apply = useWrite({
    run: () => api.imports.apply(id),
    after: (r) => qc.setQueryData(key, r),
  });
  const retarget = useWrite({
    run: (target: ImportTarget) => api.imports.get(id, { suggest: target }),
    after: (r) => {
      if (r.suggestedMapping) set(toDraft(r.suggestedMapping as ImportMapping));
    },
  });
  const navigate = useNavigate();
  const rerun = useWrite({
    run: async (file: File) => {
      const stored = await api.files.upload(file, {
        headers: { "content-type": file.type || "text/plain" },
      });
      const next = await api.imports.create(
        {
          ...(imp!.editionId ? { editionId: imp!.editionId } : {}),
          target: imp!.mapping.target,
          fileId: stored.id,
        },
        { event: imp!.eventId },
      );
      return api.imports.putMapping(next.id, imp!.mapping);
    },
    done: t(IM.rerunStarted),
    after: (next) => {
      // The list of imports holds the new one; this screen is left for it.
      void qc.invalidateQueries({ queryKey: importKeys.all(org.id) });
      void navigate({ to: `${base}/import/${next.id}` });
    },
  });
  return {
    can,
    base,
    resourceLabel,
    q,
    imp,
    draft,
    dirty,
    set,
    confirm,
    setConfirm,
    onlyErrors,
    setOnlyErrors,
    save,
    preview,
    apply,
    retarget,
    rerun,
  };
}

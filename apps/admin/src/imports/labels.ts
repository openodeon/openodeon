/** The names the import screens show: a resource's label and a problem's text. */
import type { ImportProblem } from "@openodeon/sdk";
import { resourceByKey } from "../content/resources.ts";
import { codeMessage } from "../i18n/errors.ts";
import { useT } from "../i18n/i18n.tsx";
import { IM } from "./strings.ts";

/** A resource's plural label, by import target or related resource name. */
export function useResourceLabel() {
  const t = useT();
  return (name: string) => {
    const r = resourceByKey(name);
    return r ? t(r.many) : name;
  };
}

/** The problems of a mapping about one field, translated. */
export function problemText(t: ReturnType<typeof useT>, p: ImportProblem) {
  const m = codeMessage(t, p.code);
  return p.column ? t(IM.inColumn, { message: m, column: p.column }) : m;
}

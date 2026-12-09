/** List cells generated from field metadata: one renderer per field kind, as for the form. */
import { msg } from "@openodeon/i18n";
import { Check, Minus } from "lucide-react";
import { itemLabel, pickText, type LookupTarget } from "../content/context.tsx";
import type { Resource } from "../content/resources.ts";
import type { FieldDesc } from "../forms/describe.ts";
import { useFormat } from "../i18n/format.ts";
import { useT } from "../i18n/i18n.tsx";
import { useLabel } from "../forms/widget.ts";

export const C = {
  yes: msg("admin.list.yes", "Yes"),
  no: msg("admin.list.no", "No"),
  notScheduled: msg("admin.session.not_scheduled", "Not scheduled yet"),
  dayOnly: msg("admin.session.day_only", "{day}, time to be announced"),
  timing: msg("admin.session.timing", "Timing"),
  timingAll: msg("admin.session.timing.all", "Any timing"),
  timingTimed: msg("admin.session.timing.timed", "With a time"),
  timingDay: msg("admin.session.timing.day", "Day only"),
  timingNone: msg("admin.session.timing.none", "Not scheduled yet"),
};

export interface CellContext {
  locales: string[];
  timeZone: string;
  /** Items of relation targets by id, for labels. */
  lookups: Partial<Record<string, Map<string, Resource>>>;
}

/** Renders a field's value in a list cell. */
export function Cell({
  field,
  item,
  ctx,
}: {
  field: FieldDesc | undefined;
  item: Resource;
  ctx: CellContext;
}) {
  const t = useT();
  const f = useFormat();
  const label = useLabel();
  if (!field) return null;
  const v = item[field.name];
  if (v === undefined || v === null || v === "")
    return <Minus className="size-4 text-muted-foreground" aria-hidden="true" />;
  switch (field.kind) {
    case "text":
    case "slug":
    case "markdown": {
      const s = field.translatable ? pickText(v, ctx.locales) : String(v);
      return (
        <span className={field.kind === "slug" ? "font-mono text-xs" : "line-clamp-2"}>{s}</span>
      );
    }
    case "enum": {
      const o = field.options?.find((x) => x.value === v);
      return o ? label(o.label) : String(v);
    }
    case "datetime":
      return <span className="whitespace-nowrap">{f.dateTime(String(v), ctx.timeZone)}</span>;
    case "date":
      return <span className="whitespace-nowrap">{f.date(String(v))}</span>;
    case "number":
      return (
        <span className="tabular-nums">{typeof v === "number" ? f.number(v) : String(v)}</span>
      );
    case "boolean":
      return v === true ? (
        <span className="inline-flex items-center gap-1">
          <Check className="size-4" aria-hidden="true" />
          {t(C.yes)}
        </span>
      ) : (
        t(C.no)
      );
    case "color":
      return (
        <span className="inline-flex items-center gap-2 font-mono text-xs">
          <span
            className="size-4 rounded-sm border"
            style={{ background: String(v) }}
            aria-hidden="true"
          />
          {String(v)}
        </span>
      );
    case "relation":
    case "media": {
      const target = (field.ref ?? "") as LookupTarget;
      const map = ctx.lookups[target];
      const ids = Array.isArray(v) ? (v as string[]) : [String(v)];
      return (
        <span className="line-clamp-2">
          {f.list(ids.map((id) => itemLabel(target, map?.get(id), ctx.locales, id.slice(0, 8))))}
        </span>
      );
    }
    case "tags": {
      const map = ctx.lookups.tag;
      return (
        <span className="line-clamp-2">
          {f.list(
            (v as string[]).map((id) =>
              itemLabel("tag", map?.get(id), ctx.locales, id.slice(0, 8)),
            ),
          )}
        </span>
      );
    }
    default:
      return (
        <span className="line-clamp-1 font-mono text-xs">
          {typeof v === "string" ? v : JSON.stringify(v)}
        </span>
      );
  }
}

/** A session's time: its start in the edition's zone, its day alone, or not scheduled yet. */
export function SessionWhen({ item, timeZone }: { item: Resource; timeZone: string }) {
  const t = useT();
  const f = useFormat();
  if (typeof item.startsAt === "string") {
    // A narrow column breaks before the end, never inside a date or a time.
    return (
      <span>
        <span className="whitespace-nowrap">{f.dateTime(item.startsAt, timeZone)}</span>
        {typeof item.endsAt === "string" ? (
          <>
            {" "}
            <span className="whitespace-nowrap">– {f.time(item.endsAt, timeZone)}</span>
          </>
        ) : null}
      </span>
    );
  }
  if (typeof item.day === "string") return <span>{t(C.dayOnly, { day: f.date(item.day) })}</span>;
  return <span className="text-muted-foreground">{t(C.notScheduled)}</span>;
}

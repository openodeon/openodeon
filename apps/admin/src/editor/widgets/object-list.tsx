/**
 * A list of objects with stable ids: cards, images, links, ticket
 * types. Rows add, duplicate, remove and reorder by dragging, by keyboard or with buttons; a row
 * folds to its first text. Each item's fields are rendered by the same widgets, so a card's link
 * gets the link picker and its heading is translated in place. A new item is named by the client
 * (`newBlockId`), so a translation follows its item when the list is reordered.
 */
import { newBlockId } from "@openodeon/document";
import { msg } from "@openodeon/i18n";
import { LIST_ITEMS_MAX } from "@openodeon/schema";
import { Button, SortableList, useFieldControl } from "@openodeon/ui";
import { ChevronDown, ChevronRight, Copy, Plus, X } from "lucide-react";
import { useState } from "react";
import { pickText } from "../../content/context.tsx";
import type { FieldDesc } from "../../forms/describe.ts";
import { useT } from "../../i18n/i18n.tsx";
import { useLabel, W, type WidgetProps } from "../../forms/widget.ts";
import { NestedFieldProvider, structureEditable, useEditorField } from "./context.ts";
import { EditorFieldRow } from "./field-row.tsx";
import { PathPart } from "./translation-path.tsx";

export const OL = {
  item: msg("admin.site.editor.list.item", "{label} {n}"),
  duplicate: msg("admin.site.editor.list.duplicate", "Duplicate"),
  expand: msg("admin.site.editor.list.expand", "Show the fields of {item}"),
  collapse: msg("admin.site.editor.list.collapse", "Hide the fields of {item}"),
  full: msg("admin.site.editor.list.full", "A list holds at most {max} items."),
};

type Item = Record<string, unknown> & { id: string };

/** The first text of an item, in the content locale, for its folded row. */
function firstText(item: Item, fields: readonly FieldDesc[], locales: readonly string[]): string {
  for (const f of fields) {
    const v = item[f.name];
    if (f.translatable || typeof v === "string") {
      const s = pickText(v, locales);
      if (s && f.kind !== "media" && f.kind !== "id") return s.split("\n")[0]!;
    }
    if (f.kind === "link") {
      const l = v as { label?: unknown; url?: string; email?: string; phone?: string } | undefined;
      const s = pickText(l?.label, locales) ?? l?.url ?? l?.email ?? l?.phone;
      if (s) return s;
    }
  }
  return "";
}

export function ObjectListWidget({ field, value, onChange, disabled }: WidgetProps) {
  const t = useT();
  const label = useLabel();
  const control = useFieldControl();
  const ctx = useEditorField();
  const items = Array.isArray(value) ? (value as Item[]) : [];
  const fields = (field.item?.fields ?? []).filter((f) => f.name !== "id");
  const max = field.maxItems ?? LIST_ITEMS_MAX;
  const structure = structureEditable(ctx, disabled);
  const [open, setOpen] = useState<Set<string>>(
    () => new Set(items.length === 1 ? [items[0]!.id] : []),
  );
  const locales = [ctx.locale, ...ctx.locales.filter((l) => l !== ctx.locale)];
  const name = (item: Item, index: number) =>
    firstText(item, fields, locales) || t(OL.item, { label: label(field.label), n: index + 1 });
  const toggle = (id: string) =>
    setOpen((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const setItem = (id: string, next: Item) => onChange(items.map((x) => (x.id === id ? next : x)));
  const add = () => {
    const id = newBlockId();
    onChange([...items, { id }]);
    setOpen((s) => new Set(s).add(id));
    // Focus the new row's first field once it renders.
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLElement>(
          `[data-list-item="${id}"] :is(input,textarea,button[aria-haspopup])`,
        )
        ?.focus(),
    );
  };
  return (
    <div className="flex flex-col gap-2" aria-describedby={control["aria-describedby"]}>
      {items.length === 0 ? (
        // The add button says the list is empty; without it (read-only), a line does.
        structure ? null : (
          <p className="text-sm text-muted-foreground">{t(W.noItems)}</p>
        )
      ) : (
        <SortableList<Item>
          items={items}
          getId={(i) => i.id}
          itemLabel={(i) => name(i, items.indexOf(i))}
          disabled={!structure}
          onReorder={(next) => onChange(next)}
          renderItem={({ item, index, handle, moveButtons }) => {
            const expanded = open.has(item.id);
            const title = name(item, index);
            return (
              <div className="rounded-md border bg-surface" data-list-item={item.id}>
                <div className="flex items-center gap-1 px-1.5 py-1">
                  {structure ? handle : null}
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-1.5 rounded-sm px-1 py-1 text-start text-sm hover:bg-muted"
                    aria-expanded={expanded}
                    aria-label={t(expanded ? OL.collapse : OL.expand, { item: title })}
                    onClick={() => toggle(item.id)}
                  >
                    {expanded ? (
                      <ChevronDown
                        className="size-4 shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                    ) : (
                      <ChevronRight
                        className="size-4 shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                    )}
                    <span className="truncate">{title}</span>
                  </button>
                  {structure ? (
                    <>
                      {moveButtons}
                      <button
                        type="button"
                        disabled={items.length >= max}
                        onClick={() => {
                          const copy = { ...structuredClone(item), id: newBlockId() };
                          onChange([...items.slice(0, index + 1), copy, ...items.slice(index + 1)]);
                        }}
                        className="rounded-sm p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
                        aria-label={`${t(OL.duplicate)}: ${title}`}
                      >
                        <Copy className="size-4" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onChange(items.filter((x) => x.id !== item.id))}
                        className="rounded-sm p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                        aria-label={`${t(W.remove)}: ${title}`}
                      >
                        <X className="size-4" aria-hidden="true" />
                      </button>
                    </>
                  ) : null}
                </div>
                {expanded ? (
                  <div className="flex flex-col gap-4 border-t px-2.5 py-3">
                    <NestedFieldProvider value={true}>
                      <PathPart part={item.id}>
                        {fields.map((f) => (
                          <EditorFieldRow
                            key={f.name}
                            field={f}
                            value={item[f.name]}
                            disabled={disabled}
                            onChange={(v) => {
                              const next = { ...item };
                              if (v === undefined) delete next[f.name];
                              else next[f.name] = v;
                              setItem(item.id, next);
                            }}
                          />
                        ))}
                      </PathPart>
                    </NestedFieldProvider>
                  </div>
                ) : null}
              </div>
            );
          }}
        />
      )}
      {structure ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            id={control.id}
            disabled={items.length >= max}
            onClick={add}
          >
            <Plus aria-hidden="true" />
            {t(W.addItem)}
          </Button>
          {items.length >= max ? (
            <span className="text-xs text-muted-foreground">{t(OL.full, { max })}</span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

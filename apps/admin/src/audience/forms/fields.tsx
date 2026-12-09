/**
 * The elements of a form, in order: one card each, closed to a line (its icon, its text in the
 * language being edited, its type, whether it is required, conditional or wrong) and open one at a
 * time (field-card.tsx). A `step` element is a divider that names the step it starts. Elements are
 * added from a menu of types, reordered by dragging, by keyboard (Space on the handle, then the
 * arrows) or with the up and down buttons, duplicated and deleted.
 *
 * A "show only when" rule reads an earlier choice or checkbox. Whatever would leave one pointing
 * nowhere (deleting or moving what it reads, changing its type, removing the answers it names)
 * takes the rule away and says so, with a way back: deleting asks first, the others tell after.
 * A type change that takes choices, bounds or a placeholder away says which, the same way. The way
 * back undoes that one change in the list as it is by then: what was done since stays.
 *
 * What ends the form (the send button, what shows after sending) follows the list as cards the
 * builder draws (`after`): they are not elements, and opening one closes the open element.
 */
import { FORM_FIELDS_MAX, isFormAnswerType, type FormFieldType } from "@openodeon/schema";
import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
  SortableList,
  cn,
  useToast,
} from "@openodeon/ui";
import {
  AlignLeft,
  AtSign,
  Calendar,
  ChevronDown,
  CircleAlert,
  CircleDot,
  Hash,
  ListChecks,
  Phone,
  Plus,
  SeparatorHorizontal,
  Split,
  SquareCheck,
  Text,
  Type,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useEffectEvent, useId, useRef, useState, type ReactNode } from "react";
import { useFormat } from "../../i18n/format.ts";
import { useT } from "../../i18n/i18n.tsx";
import { useLatest } from "../../shell/latest.ts";
import { FieldCard } from "./field-card.tsx";
import {
  changedProps,
  changeType,
  dependentsOf,
  duplicate,
  issuesOf,
  keyFrom,
  newElement,
  removeAt,
  renameKey,
  repairConditions,
  setOptions,
  stepsOf,
  trackSources,
  undoChange,
  withProps,
  type FormElement,
  type Undo,
} from "./model.ts";
import { FF } from "./strings.ts";

export const TYPE_ICONS: Record<FormFieldType, LucideIcon> = {
  text: Type,
  textarea: AlignLeft,
  email: AtSign,
  phone: Phone,
  number: Hash,
  date: Calendar,
  select: CircleDot,
  multiselect: ListChecks,
  checkbox: SquareCheck,
  info: Text,
  step: SeparatorHorizontal,
};

/** The types of the "Add" menu, grouped, in the menu's two columns. */
const ADD_COLUMNS: { label: (typeof FF)["groupText"]; types: FormFieldType[] }[][] = [
  [{ label: FF.groupText, types: ["text", "textarea", "email", "phone", "number", "date"] }],
  [
    { label: FF.groupChoices, types: ["select", "multiselect", "checkbox"] },
    { label: FF.groupLayout, types: ["info", "step"] },
  ],
];

export interface FieldsEditorProps {
  value: readonly FormElement[];
  onChange(next: FormElement[] | undefined): void;
  locale: string;
  defaultLocale: string;
  /** The role may change the form itself. */
  structure: boolean;
  /** The role may change the texts in the language being edited. */
  labels: boolean;
  /** How many saves the checks have stopped: each new one shows what is wrong. */
  refused: number;
  /** A save was stopped because the form has no element. */
  emptyRefused: boolean;
  /** The key of the open element, or null: what the preview outlines. */
  onOpen(key: string | null): void;
  /** A card after the list is open: no element stays open with it. */
  elsewhere?: boolean;
  /** Drawn after the list and its "Add" button: the cards that end the form. */
  after?: ReactNode;
}

let idSeq = 0;
const nextId = () => `ff${++idSeq}`;

/** The rows of a list that came from elsewhere: the ids it had while it is as long, else new ones. */
function rowsOf(fields: readonly FormElement[], signature: string, had: string[] = []) {
  const ids = had.length === fields.length ? had : fields.map(() => nextId());
  return { ids, links: trackSources(fields, ids), signature };
}

/** What takes a change back: the list before it against the list after it, row by row. */
function undoOf(
  before: readonly FormElement[],
  beforeIds: readonly string[],
  after: readonly FormElement[],
  afterIds: readonly string[],
): Undo {
  const undo: Undo = {};
  const props: Record<string, Partial<FormElement>> = {};
  beforeIds.forEach((id, i) => {
    const now = afterIds.indexOf(id);
    if (now < 0) undo.put = { id, element: before[i]!, before: beforeIds[i + 1] ?? null };
    else {
      const lost = changedProps(before[i]!, after[now]!);
      if (Object.keys(lost).length) props[id] = lost;
    }
  });
  if (Object.keys(props).length) undo.props = props;
  if (!undo.put && beforeIds.some((id, i) => afterIds[i] !== id)) undo.order = [...beforeIds];
  return undo;
}

export function FieldsEditor({
  value,
  onChange,
  locale,
  defaultLocale,
  structure,
  labels,
  refused,
  emptyRefused,
  onOpen,
  elsewhere = false,
  after,
}: FieldsEditorProps) {
  const t = useT();
  const f = useFormat();
  const toast = useToast();
  const fields = value as FormElement[];
  const listId = useId();
  const root = useRef<HTMLDivElement>(null);

  // The rows: a stable id for each, by position (what the sortable list and React keys need), and
  // who reads whom, by row. Kept while this editor makes the changes, read again from the keys
  // when the list comes from elsewhere (a save, a discard, another section's button).
  const signature = JSON.stringify(fields);
  const [kept, setKept] = useState(() => rowsOf(fields, signature));
  let held = kept;
  if (kept.signature !== signature) {
    held = rowsOf(fields, signature, kept.ids);
    setKept(held);
  }
  const { ids, links } = held;
  /** The list, its rows and the way to change it as they are now, for a toast that outlives a render. */
  const latest = useLatest({ fields, ids, onChange });
  /** Rows whose key still follows the label: new elements until someone types a key. */
  const autoKey = useRef(new Set<string>());
  /** Rows whose problems show: every row but the new one still being filled in. */
  const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set());
  const noLongerFresh = (id: string) =>
    setFresh((was) => {
      if (!was.has(id)) return was;
      const next = new Set(was);
      next.delete(id);
      return next;
    });
  const [openId, setOpenId] = useState<string | null>(null);
  /** What takes the focus once the list has drawn again. */
  const focusNext = useRef<string | null>(null);
  /** The first input of the card the "Add" menu made, for when the menu has closed. */
  const afterMenu = useRef<string | null>(null);
  const [asking, setAsking] = useState<number | null>(null);

  const issues = issuesOf(fields, defaultLocale);
  const { stepped, step } = stepsOf(fields);
  const openIndex = openId ? ids.indexOf(openId) : -1;
  const openKey = openIndex >= 0 ? (fields[openIndex]?.key ?? null) : null;
  useEffect(() => onOpen(openKey), [openKey, onOpen]);
  useEffect(() => {
    const id = focusNext.current;
    if (!id) return;
    focusNext.current = null;
    document.getElementById(id)?.focus();
  });

  const firstIdOf = (id: string) => `${listId}-${id}-first`;
  const headIdOf = (id: string) => `${listId}-${id}-head`;
  const addId = `${listId}-add`;
  const titleOf = (el: FormElement) =>
    el.label[locale] || el.label[defaultLocale] || t(FF.untitled);

  const emit = (next: FormElement[], nextIds: string[]) => {
    setKept((was) => ({
      ids: nextIds,
      links: trackSources(next, nextIds, was.links),
      signature: JSON.stringify(next),
    }));
    latest.current.onChange(next.length ? next : undefined);
  };
  /** The indexes of the elements whose rule reads the row `id`. */
  const readersOf = (id: string) => ids.flatMap((x, i) => (links.get(x) === id ? [i] : []));
  const open = (id: string | null, focus = true) => {
    // A card left is a card whose problems may be told.
    if (openId) noLongerFresh(openId);
    setOpenId(id);
    if (id && focus) focusNext.current = firstIdOf(id);
  };
  // The list is changed from elsewhere: the open card closes.
  const close = useEffectEvent(() => open(null));
  useEffect(() => {
    if (elsewhere) close();
  }, [elsewhere]);

  /** A toast with the way back: the one change taken back, in the list as it is by then. */
  const tell = (title: string, undo: Undo, more?: string) => {
    const dismiss = toast({
      title,
      tone: "info",
      duration: 10_000,
      description: (
        <>
          {more ? <span className="block">{more}</span> : null}
          <Button
            variant="link"
            size="sm"
            className="h-auto px-0"
            onClick={() => {
              const back = undoChange(latest.current.fields, latest.current.ids, undo);
              emit(back.fields, back.ids);
              // eslint-disable-next-line react/immutability -- pressed once `toast` has answered
              dismiss();
            }}
          >
            {t(FF.undo)}
          </Button>
        </>
      ),
    });
  };
  /** The sentence that names the elements that lost their rule. */
  const clearedText = (result: { fields: FormElement[]; cleared: string[] }) => {
    const names = result.cleared
      .map((key) => result.fields.find((x) => x.key === key))
      .map((el) => (el ? titleOf(el) : ""))
      .filter(Boolean);
    return names.length
      ? t(FF.rulesCleared, { count: names.length, names: f.list(names) })
      : undefined;
  };
  /** Stores a change that may have taken rules away, and says which elements lost theirs. */
  const apply = (result: { fields: FormElement[]; cleared: string[] }, nextIds: string[]) => {
    const undo = undoOf(fields, ids, result.fields, nextIds);
    emit(result.fields, nextIds);
    const said = clearedText(result);
    if (said) tell(said, undo);
  };
  /** Another type: says what the new one does not take, and which rules went with it. */
  const retype = (i: number, type: FormFieldType) => {
    const result = changeType(fields, i, type);
    const undo = undoOf(fields, ids, result.fields, ids);
    const name = titleOf(fields[i]!);
    emit(result.fields, ids);
    const said = clearedText(result);
    if (result.dropped.length) {
      const what = f.list(result.dropped.map((d) => t(FF.dropped[d])));
      tell(t(FF.typeDropped, { name, what }), undo, said);
    } else if (said) tell(said, undo);
  };

  // Only the property changed: everything else of the element stays as it was stored.
  const patch = (i: number, p: Partial<FormElement>) =>
    emit(
      fields.map((x, j) => (j === i ? withProps(x, p) : x)),
      ids,
    );
  const setLabel = (i: number, text: string) => {
    const el = fields[i]!;
    const label = { ...el.label };
    if (text) label[locale] = text;
    else delete label[locale];
    let next = fields.map((x, j) => (j === i ? { ...x, label } : x));
    if (structure && locale === defaultLocale && autoKey.current.has(ids[i]!)) {
      const key = keyFrom(
        text,
        fields.filter((_, j) => j !== i).map((x) => x.key),
        el.type === "step" ? "step" : el.type === "info" ? "text" : "field",
      );
      next = renameKey(next, i, key, readersOf(ids[i]!));
    }
    emit(next, ids);
  };
  /** Puts a new element in the list and opens it; answers the id of its first input. */
  const insert = (el: FormElement, at: number): string => {
    const id = nextId();
    autoKey.current.add(id);
    setFresh((was) => new Set(was).add(id));
    emit(
      [...fields.slice(0, at), el, ...fields.slice(at)],
      [...ids.slice(0, at), id, ...ids.slice(at)],
    );
    open(id);
    return firstIdOf(id);
  };
  const remove = (i: number) => {
    const el = fields[i]!;
    const nextIds = ids.filter((_, j) => j !== i);
    const neighbour = ids[i + 1] ?? ids[i - 1];
    const next = removeAt(fields, i).fields;
    const undo = undoOf(fields, ids, next, nextIds);
    emit(next, nextIds);
    setOpenId(null);
    focusNext.current = neighbour ? headIdOf(neighbour) : addId;
    tell(t(FF.removed, { name: titleOf(el) }), undo);
  };

  const firstWrong = Number(Object.keys(issues)[0] ?? -1);
  const showFirst = () => {
    if (firstWrong < 0) return;
    const id = ids[firstWrong]!;
    setOpenId(id);
    // After the editor's own move to the first field marked wrong on the page.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const page = root.current?.closest("form") ?? root.current;
        const wrong =
          page?.querySelector<HTMLElement>("[aria-invalid=true]") ??
          document.getElementById(firstIdOf(id));
        wrong?.focus();
      }),
    );
  };
  // A save the checks stopped: every problem shows, and the first card that has one opens.
  const seenRefusal = useRef(refused);
  const onRefused = useEffectEvent(() => {
    setFresh(new Set());
    showFirst();
  });
  useEffect(() => {
    if (refused === seenRefusal.current) return;
    seenRefusal.current = refused;
    onRefused();
  }, [refused]);

  const rows = fields.map((el, i) => ({ el, i, id: ids[i]! }));
  const wrong = Object.keys(issues).filter((i) => !fresh.has(ids[Number(i)]!));
  const full = fields.length >= FORM_FIELDS_MAX;

  return (
    <div ref={root} className="flex flex-col gap-3" data-testid="form-fields">
      {refused > 0 && wrong.length ? (
        <Alert
          tone="danger"
          action={
            <Button size="sm" variant="outline" onClick={showFirst}>
              {t(FF.showFirst)}
            </Button>
          }
        >
          <span data-testid="form-fields-summary">{t(FF.summary, { count: wrong.length })}</span>
        </Alert>
      ) : null}
      {!fields.length ? (
        <p
          className={cn(
            "rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground",
            emptyRefused && "border-destructive/50",
          )}
        >
          {t(FF.empty)}
        </p>
      ) : null}
      {!fields.length && emptyRefused ? (
        <p role="alert" className="text-[0.8125rem] font-medium text-destructive">
          {t(FF.none)}
        </p>
      ) : null}
      {stepped && fields[0]?.type !== "step" ? (
        <div className="flex items-center gap-3 ps-1" data-testid="form-step">
          <span className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            {t(FF.step, { n: f.number(1) })}
          </span>
          <span className="h-px flex-1 bg-border" aria-hidden="true" />
          {structure && !full ? (
            <Button variant="ghost" size="sm" onClick={() => insert(newElement("step", fields), 0)}>
              <Plus aria-hidden="true" />
              {t(FF.addStepTitle)}
            </Button>
          ) : null}
        </div>
      ) : null}
      <SortableList
        items={rows}
        getId={(r) => r.id}
        disabled={!structure}
        itemLabel={(r) => titleOf(r.el)}
        className="gap-2"
        onReorder={(next) =>
          apply(
            repairConditions(next.map((r) => r.el)),
            next.map((r) => r.id),
          )
        }
        renderItem={({ item: { el, i, id }, handle, moveButtons }) => {
          const isOpen = id === openId;
          const told = fresh.has(id) ? [] : (issues[i] ?? []);
          const Icon = TYPE_ICONS[el.type];
          const own = el.label[locale];
          const text = own || el.label[defaultLocale];
          const isStep = el.type === "step";
          const panelId = `${listId}-${id}-panel`;
          return (
            <div
              className={cn(
                "rounded-lg border bg-surface transition-[border-color,box-shadow] duration-150",
                isStep && !isOpen && "border-transparent bg-transparent",
                isOpen && "border-border-strong shadow-sm",
                told.length > 0 && "border-destructive/50",
              )}
              data-testid={isStep ? "form-step" : "form-field"}
              data-open={isOpen || undefined}
            >
              <div
                className={cn(
                  "flex min-h-11 items-center gap-1 ps-1.5 pe-1.5",
                  isStep && !isOpen && "ps-0",
                )}
              >
                {structure ? <span className="flex shrink-0 items-center">{handle}</span> : null}
                <button
                  type="button"
                  id={headIdOf(id)}
                  aria-expanded={isOpen}
                  aria-controls={panelId}
                  onClick={() => open(isOpen ? null : id)}
                  className="flex min-w-0 flex-1 items-center gap-2.5 self-stretch rounded-sm py-2 ps-1 text-start"
                >
                  {isStep ? (
                    <>
                      <span className="shrink-0 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                        {t(FF.step, { n: f.number(step[i]!) })}
                      </span>
                      <span
                        className={cn(
                          "min-w-0 truncate text-sm font-medium",
                          !own && "text-muted-foreground",
                        )}
                      >
                        {text || t(FF.untitled)}
                      </span>
                      {isOpen ? null : (
                        <span className="h-px min-w-4 flex-1 bg-border" aria-hidden="true" />
                      )}
                    </>
                  ) : (
                    <>
                      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                      <span
                        className={cn(
                          "min-w-0 truncate text-sm font-medium",
                          !own && "font-normal text-muted-foreground",
                        )}
                      >
                        {text || t(FF.untitled)}
                      </span>
                      <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">
                        {t(FF.types[el.type])}
                      </span>
                    </>
                  )}
                  <span className="ms-auto flex shrink-0 items-center gap-1.5">
                    {el.required && isFormAnswerType(el.type) ? (
                      <>
                        <Badge className="hidden sm:inline-flex">{t(FF.required)}</Badge>
                        <span
                          className="text-sm font-semibold text-destructive sm:hidden"
                          title={t(FF.required)}
                        >
                          <span aria-hidden="true">*</span>
                          <span className="sr-only">{t(FF.required)}</span>
                        </span>
                      </>
                    ) : null}
                    {el.showIf ? (
                      <span title={t(FF.conditional)} data-testid="form-field-conditional">
                        <Split className="size-4 text-muted-foreground" aria-hidden="true" />
                        <span className="sr-only">{t(FF.conditional)}</span>
                      </span>
                    ) : null}
                    {told.length ? (
                      <span title={t(FF.hasIssue)} data-testid="form-field-issue">
                        <CircleAlert className="size-4 text-destructive" aria-hidden="true" />
                        <span className="sr-only">{t(FF.hasIssue)}</span>
                      </span>
                    ) : null}
                  </span>
                </button>
                {structure ? (
                  <span className="flex shrink-0 items-center">{moveButtons}</span>
                ) : null}
                {/* The pointer's way to the same button: the keyboard has the one before it. */}
                <span
                  aria-hidden="true"
                  onClick={() => open(isOpen ? null : id)}
                  className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <ChevronDown
                    className={cn(
                      "size-4 transition-transform duration-150",
                      isOpen && "rotate-180",
                    )}
                  />
                </span>
              </div>
              {isOpen ? (
                <div id={panelId}>
                  <FieldCard
                    fields={fields}
                    index={i}
                    locale={locale}
                    defaultLocale={defaultLocale}
                    structure={structure}
                    labels={labels}
                    issues={told}
                    firstId={firstIdOf(id)}
                    onLabel={(v) => setLabel(i, v)}
                    onPatch={(p) => patch(i, p)}
                    onType={(type) => retype(i, type)}
                    onOptions={(options, edited) =>
                      apply(setOptions(fields, i, options, edited), ids)
                    }
                    onKey={(key) => {
                      autoKey.current.delete(id);
                      emit(renameKey(fields, i, key, readersOf(id)), ids);
                    }}
                    canDuplicate={!full}
                    onDuplicate={() => {
                      const copy = nextId();
                      emit(duplicate(fields, i), [
                        ...ids.slice(0, i + 1),
                        copy,
                        ...ids.slice(i + 1),
                      ]);
                      open(copy);
                    }}
                    onDelete={() =>
                      dependentsOf(fields, el.key).length ? setAsking(i) : remove(i)
                    }
                  />
                </div>
              ) : null}
            </div>
          );
        }}
      />
      <div className="flex flex-wrap items-center gap-3">
        {structure ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button id={addId} variant="outline" disabled={full}>
                <Plus aria-hidden="true" />
                {t(FF.add)}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              // The menu gives the focus back to its button as it closes: the new card keeps it.
              onCloseAutoFocus={(e) => {
                const id = afterMenu.current;
                afterMenu.current = null;
                if (!id) return;
                e.preventDefault();
                document.getElementById(id)?.focus();
              }}
              className="grid max-h-(--radix-dropdown-menu-content-available-height) w-[min(38rem,calc(100vw-2rem))] gap-x-1.5 overflow-y-auto sm:grid-cols-2"
            >
              {ADD_COLUMNS.map((column) => (
                <div key={column[0]!.label.id} className="flex flex-col">
                  {column.map((group) => (
                    <div key={group.label.id} role="group" aria-label={t(group.label)}>
                      <DropdownMenuLabel>{t(group.label)}</DropdownMenuLabel>
                      {group.types.map((type) => {
                        const Icon = TYPE_ICONS[type];
                        return (
                          <DropdownMenuItem
                            key={type}
                            className="items-start gap-3"
                            onSelect={() => {
                              afterMenu.current = insert(newElement(type, fields), fields.length);
                            }}
                          >
                            <Icon className="mt-0.5" aria-hidden="true" />
                            <span className="flex min-w-0 flex-col">
                              <span className="font-medium">{t(FF.types[type])}</span>
                              <span className="text-xs text-pretty text-muted-foreground">
                                {t(FF.about[type])}
                              </span>
                            </span>
                          </DropdownMenuItem>
                        );
                      })}
                    </div>
                  ))}
                </div>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        <span className="text-xs text-muted-foreground" aria-live="polite">
          {full
            ? t(FF.full, { max: f.number(FORM_FIELDS_MAX) })
            : fields.length
              ? t(FF.count, { count: f.number(fields.length), max: f.number(FORM_FIELDS_MAX) })
              : null}
        </span>
      </div>
      {after}
      <ConfirmDialog
        open={asking !== null}
        onOpenChange={(o) => !o && setAsking(null)}
        title={t(FF.removeTitle, {
          name: asking !== null && fields[asking] ? titleOf(fields[asking]) : "",
        })}
        description={t(FF.removeBody, {
          count:
            asking !== null && fields[asking] ? dependentsOf(fields, fields[asking].key).length : 0,
        })}
        confirmLabel={t(FF.remove)}
        cancelLabel={t(FF.keep)}
        destructive
        onConfirm={() => {
          if (asking !== null) remove(asking);
          setAsking(null);
        }}
      />
    </div>
  );
}

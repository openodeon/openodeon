/**
 * The outline of the block editor: a tree of a document's blocks (a page, an app screen), one
 * level deep under a section, with one tab stop.
 *
 * - Up and Down move, Home and End jump, Left and Right close and open a section (or go to its
 *   parent or its first child). Enter selects the block and moves focus to the inspector.
 * - Alt with Up or Down moves the block, Alt with Right puts it into the section above, Alt with
 *   Left takes it out of its section. Space picks it up for dnd-kit's keyboard drag (arrows, then
 *   Space or Enter to drop, Escape to cancel). Delete removes it, with an undo in the toast.
 *   Mod+D duplicates. Shift+F10 or the context menu key opens the row's menu.
 * - The pointer drags rows by their grip, inside the page, inside a section, or from one to the
 *   other. A section never goes into a section.
 * - A flat document (an app screen, `flat`) offers no move into or out of a section, and one whose
 *   blocks are not duplicated (`duplicates` false) offers no duplicate. Without `commandButtons`
 *   the toolbar is the add button alone.
 *
 * Every command is one `moveBlock`, `addBlock` or `removeBlock`, so one undo entry. Rows show the
 * block's name, its heading, its moments, and a mark when it renders nothing in the
 * last render of the preview, all as text.
 */
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { msg } from "@openodeon/i18n";
import { blockRegistry, type Moment, type StoredBlock } from "@openodeon/schema";
import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  Tooltip,
  cn,
  useToast,
} from "@openodeon/ui";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  CopyPlus,
  EyeOff,
  GripVertical,
  ListIndentDecrease,
  ListIndentIncrease,
  MoreHorizontal,
  Plus,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import {
  forwardRef,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEventHandler,
  type ReactNode,
} from "react";
import { useT } from "../i18n/i18n.tsx";
import { useBlockActions } from "./blocks.tsx";
import { PB } from "./preview-bar.tsx";
import { useSelection } from "./state.tsx";
import { useAnnounce } from "./announce.tsx";
import {
  blockInfo,
  blockSummary,
  copyBlock,
  countBlocks,
  PAGE_BLOCKS_MAX,
  PREVIEW_NOT_DRAWN,
} from "./catalog.ts";
import {
  intoSection,
  isSection,
  moveDown,
  moveUp,
  neighbour,
  outOfSection,
  sectionAbove,
  sections,
  visibleRows,
  type Where,
} from "./operations.ts";
import { hiddenAt, missingTranslations, type RenderState } from "./status.ts";
import type { EditAccess } from "./widgets/context.ts";

export const OT = {
  region: msg("admin.site.editor.outline", "Blocks of the page"),
  tree: msg("admin.site.editor.outline.tree", "Blocks"),
  toolbar: msg("admin.site.editor.outline.toolbar", "Block commands"),
  add: msg("admin.site.editor.outline.add", "Add a block"),
  addAfter: msg("admin.site.editor.outline.add_after", "Add a block after"),
  addInside: msg("admin.site.editor.outline.add_inside", "Add a block inside"),
  duplicate: msg("admin.site.editor.outline.duplicate", "Duplicate"),
  moveUp: msg("admin.site.editor.outline.move_up", "Move up"),
  moveDown: msg("admin.site.editor.outline.move_down", "Move down"),
  moveInto: msg("admin.site.editor.outline.move_into", "Move into section"),
  moveOut: msg("admin.site.editor.outline.move_out", "Move out of the section"),
  remove: msg("admin.site.editor.outline.remove", "Delete"),
  actions: msg("admin.site.editor.outline.actions", "Actions for {name}"),
  drag: msg("admin.site.editor.outline.drag", "Drag {name}"),
  empty: msg("admin.site.editor.outline.empty", "This page has no blocks yet."),
  full: msg(
    "admin.site.editor.outline.full",
    "A page holds at most {max} blocks. Remove one to add another.",
  ),
  header: msg("admin.site.editor.outline.header", "Header"),
  footer: msg("admin.site.editor.outline.footer", "Footer"),
  page: msg("admin.site.editor.outline.page", "Page settings"),
  untitled: msg("admin.site.editor.outline.untitled", "No heading"),
  sectionN: msg("admin.site.editor.outline.section_n", "{name} {n}"),
  // Marks
  hiddenNow: msg("admin.site.editor.mark.hidden_now", "Hidden now"),
  hiddenNowLong: msg(
    "admin.site.editor.mark.hidden_now_long",
    "Not shown at the moment previewed: it shows {moments}.",
  ),
  before: msg("admin.site.editor.mark.before", "before"),
  during: msg("admin.site.editor.mark.during", "during"),
  after: msg("admin.site.editor.mark.after", "after"),
  open: msg("admin.site.editor.mark.open", "open"),
  nothing: msg("admin.site.editor.mark.nothing", "Shows nothing"),
  notDrawn: msg("admin.site.editor.mark.not_drawn", "Not in the preview yet"),
  notDrawnLong: msg(
    "admin.site.editor.mark.not_drawn_long",
    "The preview does not draw this block yet. The website and the app do.",
  ),
  promoAll: msg("admin.site.editor.outline.promo_all", "Every banner placed in blocks"),
  promoChosen: msg(
    "admin.site.editor.outline.promo_chosen",
    "{count, plural, one {# banner chosen} other {# banners chosen}}",
  ),
  nothingLong: msg(
    "admin.site.editor.mark.nothing_long",
    "It renders nothing in the preview: no data yet, a link that does not lead anywhere, or nothing filled in.",
  ),
  failed: msg("admin.site.editor.mark.failed", "Error"),
  failedLong: msg("admin.site.editor.mark.failed_long", "The block failed to render."),
  toTranslate: msg(
    "admin.site.editor.mark.to_translate",
    "{count, plural, one {# to translate} other {# to translate}}",
  ),
  // Announcements
  added: msg("admin.site.editor.said.added", "{name} added."),
  duplicated: msg("admin.site.editor.said.duplicated", "{name} duplicated."),
  removed: msg("admin.site.editor.said.removed", "{name} deleted."),
  undo: msg("admin.site.editor.said.undo", "Undo"),
  moved: msg("admin.site.editor.said.moved", "{name} moved: position {position} of {total}."),
  movedInto: msg(
    "admin.site.editor.said.moved_into",
    "{name} moved into {section}: position {position} of {total}.",
  ),
  movedOut: msg(
    "admin.site.editor.said.moved_out",
    "{name} moved out of the section: position {position} of {total}.",
  ),
  cannotMove: msg("admin.site.editor.said.cannot_move", "{name} cannot move further."),
  noSectionInSection: msg(
    "admin.site.editor.said.no_section_in_section",
    "A section cannot go into a section.",
  ),
  dragHelp: msg(
    "admin.site.editor.drag.help",
    "To move a block, press Space, then the arrow keys, then Space to drop it or Escape to cancel. Alt with the arrow keys moves it at once.",
  ),
  dragStart: msg("admin.site.editor.drag.start", "Picked up {name}."),
  dragOver: msg("admin.site.editor.drag.over", "{name} is over {target}."),
  dragEnd: msg("admin.site.editor.drag.end", "{name} was dropped over {target}."),
  dragEndNowhere: msg("admin.site.editor.drag.end_nowhere", "{name} was dropped where it was."),
  dragCancel: msg("admin.site.editor.drag.cancel", "Moving {name} was cancelled."),
};

const MOMENT_WORDS: Record<Moment, keyof typeof OT> = {
  before: "before",
  during: "during",
  after: "after",
  open: "open",
};

/** The block's name in the catalog. */
export function useBlockName() {
  const t = useT();
  return useCallback(
    (block: StoredBlock | undefined) => {
      if (!block) return "";
      const def = blockRegistry.get(block.type);
      return def ? t(def.label) : block.type;
    },
    [t],
  );
}

/** With reduced motion, rows do not slide while one is dragged. */
const reduced = () =>
  typeof window !== "undefined" &&
  !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

const isMac = () => typeof navigator !== "undefined" && /Mac|iP(hone|ad)/.test(navigator.platform);

export interface OutlineProps {
  /** The document the blocks belong to: a page, a screen. */
  docId: string;
  blocks: readonly StoredBlock[];
  access: EditAccess;
  /** The content locale first, then the others: for the rows' text. */
  locales: readonly string[];
  locale: string;
  defaultLocale: string;
  render: RenderState;
  /** Opens the picker for a new block at that place. */
  onAdd(where: Where): void;
  /** Moves focus to the inspector (Enter on a row). */
  onInspect(): void;
  /** A row was chosen with the pointer: an editor showing one pane at a time opens the inspector. */
  onPick?(): void;
  /** A block to focus, set after a command elsewhere (the picker added it). */
  focus: { id: string; n: number } | null;
  /** Rows above the toolbar and below the tree (the site's header, page settings, footer). */
  top?: ReactNode;
  bottom?: ReactNode;
  /** What an empty document says. */
  emptyText?: string;
  /**
   * The toolbar's row of command buttons for the selected block (move, duplicate, delete). True
   * when absent; without it the commands are the row menu's and the keyboard's.
   */
  commandButtons?: boolean;
  /** The document is a flat list (an app screen): no move into or out of a section is offered. */
  flat?: boolean;
  /** Whether a block can be duplicated. True when absent. */
  duplicates?: boolean;
}

export function Outline(props: OutlineProps) {
  const { docId, blocks, access, render, onAdd } = props;
  const t = useT();
  const toast = useToast();
  const announce = useAnnounce();
  const name = useBlockName();
  const actions = useBlockActions();
  const [selection, select] = useSelection();
  const selected = selection && "blockId" in selection ? (selection.blockId ?? null) : null;
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const rows = useMemo(() => visibleRows(blocks, collapsed), [blocks, collapsed]);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const refs = useRef(new Map<string, HTMLElement>());
  const pendingFocus = useRef<string | null>(null);
  const edit = access === "edit";
  const nests = !props.flat;
  const duplicates = props.duplicates ?? true;
  const full = countBlocks(blocks) >= PAGE_BLOCKS_MAX;

  // The row with the tab stop: the focused one, else the selected one, else the first.
  const tabStop =
    (focusId && rows.some((r) => r.block.id === focusId) && focusId) ||
    (selected && rows.some((r) => r.block.id === selected) && selected) ||
    rows[0]?.block.id ||
    null;

  const focusRow = useCallback((id: string | null) => {
    if (!id) return;
    setFocusId(id);
    const el = refs.current.get(id);
    if (el) el.focus();
    else pendingFocus.current = id;
  }, []);
  // A row that was not mounted yet (added, moved into another list) takes focus once it is.
  useEffect(() => {
    const id = pendingFocus.current;
    if (id && refs.current.get(id)) {
      pendingFocus.current = null;
      refs.current.get(id)!.focus();
    }
  });
  const onFocus = useEffectEvent(() => {
    if (props.focus) {
      // A block added into a closed section: open it.
      setCollapsed((c) => {
        const parent = blocks.find((b) => b.children?.some((x) => x.id === props.focus!.id));
        if (!parent || !c.has(parent.id)) return c;
        const n = new Set(c);
        n.delete(parent.id);
        return n;
      });
      focusRow(props.focus.id);
    }
  });
  useEffect(() => onFocus(), [props.focus]);

  const position = (id: string, list = blocks) => {
    const top = list.findIndex((b) => b.id === id);
    if (top >= 0) return { position: top + 1, total: list.length, parent: null };
    for (const b of list) {
      const i = b.children?.findIndex((c) => c.id === id) ?? -1;
      if (i >= 0) return { position: i + 1, total: b.children!.length, parent: b };
    }
    return null;
  };

  /** One move, announced, with the focus kept on the block. */
  const move = (
    block: StoredBlock,
    where: Where | null,
    kind: "move" | "into" | "out" = "move",
  ) => {
    if (!where) {
      announce(t(OT.cannotMove, { name: name(block) }));
      return;
    }
    try {
      actions.moveBlock(docId, block.id, where);
    } catch {
      return;
    }
    const after = position(block.id, nextBlocks(blocks, block, where));
    const values = {
      name: name(block),
      position: after?.position ?? where.position + 1,
      total: after?.total ?? 0,
      section: after?.parent ? sectionName(after.parent) : "",
    };
    announce(t(kind === "into" ? OT.movedInto : kind === "out" ? OT.movedOut : OT.moved, values));
    if (where.parentId)
      setCollapsed((c) => {
        if (!c.has(where.parentId!)) return c;
        const n = new Set(c);
        n.delete(where.parentId!);
        return n;
      });
    pendingFocus.current = block.id;
    setFocusId(block.id);
  };

  const sectionName = (s: StoredBlock) => {
    const text = blockSummary(s, props.locales);
    if (text) return `${name(s)}: ${text}`;
    const i = sections(blocks).findIndex((x) => x.id === s.id);
    return t(OT.sectionN, { name: name(s), n: i + 1 });
  };

  const duplicate = (block: StoredBlock) => {
    if (full) return;
    const at = position(block.id);
    if (!at) return;
    const copy = copyBlock(block);
    actions.addBlock(docId, copy, { parentId: at.parent?.id ?? null, position: at.position });
    announce(t(OT.duplicated, { name: name(block) }));
    select({ blockId: copy.id });
    pendingFocus.current = copy.id;
    setFocusId(copy.id);
  };

  const remove = (block: StoredBlock) => {
    const next = neighbour(blocks, block.id, collapsed);
    try {
      actions.removeBlock(docId, block.id);
    } catch {
      return;
    }
    if (selected === block.id) select(null);
    const text = t(OT.removed, { name: name(block) });
    announce(text);
    toast({
      title: text,
      description: (
        <Button
          size="sm"
          variant="outline"
          className="mt-2"
          onClick={() => {
            if (actions.undo(docId)) {
              select({ blockId: block.id });
              focusRow(block.id);
            }
          }}
        >
          {t(OT.undo)}
        </Button>
      ),
    });
    if (next) focusRow(next);
    else setFocusId(null);
  };

  const addAfter = (block: StoredBlock | null) => {
    if (!block) return onAdd({ parentId: null, position: blocks.length });
    const at = position(block.id)!;
    onAdd({ parentId: at.parent?.id ?? null, position: at.position });
  };
  const addInside = (section: StoredBlock) =>
    onAdd({ parentId: section.id, position: section.children?.length ?? 0 });

  const setOpen = (id: string, open: boolean) =>
    setCollapsed((c) => {
      const n = new Set(c);
      if (open) n.delete(id);
      else n.add(id);
      return n;
    });

  const onKeyDown = (e: KeyboardEvent<HTMLElement>, row: (typeof rows)[number]) => {
    if (dragging || e.target !== e.currentTarget) return;
    const { block } = row;
    const i = rows.findIndex((r) => r.block.id === block.id);
    const mod = isMac() ? e.metaKey : e.ctrlKey;
    const handled = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (e.altKey && edit) {
      if (e.key === "ArrowUp") return (handled(), move(block, moveUp(blocks, block.id)));
      if (e.key === "ArrowDown") return (handled(), move(block, moveDown(blocks, block.id)));
      if (e.key === "ArrowRight" && nests) {
        handled();
        const s = sectionAbove(blocks, block.id);
        return move(block, s ? intoSection(blocks, block.id, s.id) : null, "into");
      }
      if (e.key === "ArrowLeft" && nests)
        return (handled(), move(block, outOfSection(blocks, block.id), "out"));
    }
    if (mod && e.key.toLowerCase() === "d" && edit && duplicates)
      return (handled(), duplicate(block));
    if ((e.key === "F10" && e.shiftKey) || e.key === "ContextMenu")
      return (handled(), setMenuFor(block.id));
    switch (e.key) {
      case "ArrowDown":
        handled();
        return focusRow(rows[i + 1]?.block.id ?? null);
      case "ArrowUp":
        handled();
        return focusRow(rows[i - 1]?.block.id ?? null);
      case "Home":
        handled();
        return focusRow(rows[0]?.block.id ?? null);
      case "End":
        handled();
        return focusRow(rows.at(-1)?.block.id ?? null);
      case "ArrowRight":
        handled();
        if (isSection(block) && block.children?.length) {
          if (collapsed.has(block.id)) return setOpen(block.id, true);
          return focusRow(block.children[0]!.id);
        }
        return;
      case "ArrowLeft":
        handled();
        if (row.parentId) return focusRow(row.parentId);
        if (isSection(block) && !collapsed.has(block.id)) return setOpen(block.id, false);
        return;
      case "Enter":
        handled();
        select({ blockId: block.id });
        return props.onInspect();
      case "Delete":
      case "Backspace":
        if (!edit) return;
        handled();
        return remove(block);
    }
  };

  // Dragging
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      keyboardCodes: { start: ["Space"], cancel: ["Escape"], end: ["Space", "Enter"] },
    }),
  );
  const byId = useMemo(() => {
    const m = new Map<string, StoredBlock>();
    for (const b of blocks) {
      m.set(b.id, b);
      for (const c of b.children ?? []) m.set(c.id, c);
    }
    return m;
  }, [blocks]);
  const label = (id: UniqueIdentifier | undefined) => {
    const s = String(id ?? "");
    if (s.startsWith("drop:")) {
      const sec = byId.get(s.slice(5));
      return sec ? sectionName(sec) : "";
    }
    return name(byId.get(s));
  };
  const onDragEnd = (e: DragEndEvent) => {
    setDragging(false);
    const block = byId.get(String(e.active.id));
    if (!block || !e.over || e.active.id === e.over.id) return;
    const over = String(e.over.id);
    const from = (e.active.data.current?.parentId ?? null) as string | null;
    let where: Where;
    if (over.startsWith("drop:")) {
      where = { parentId: over.slice(5), position: 0 };
    } else {
      const parentId = (e.over.data.current?.parentId ?? null) as string | null;
      const index = (e.over.data.current?.sortable?.index ?? 0) as number;
      if (parentId === from) {
        where = { parentId, position: index };
      } else {
        // Into another list: before the row it is over, or after it past its middle.
        const a = e.active.rect.current.translated;
        const o = e.over.rect;
        const below = a ? a.top + a.height / 2 > o.top + o.height / 2 : false;
        where = { parentId, position: index + (below ? 1 : 0) };
      }
    }
    if (where.parentId && isSection(block)) {
      announce(t(OT.noSectionInSection));
      return;
    }
    const kind = where.parentId === from ? "move" : where.parentId ? "into" : "out";
    move(block, where, kind);
  };

  const rowProps = (row: (typeof rows)[number]) => ({
    row,
    selected: selected === row.block.id,
    tabbable: tabStop === row.block.id,
    edit,
    full,
    name: name(row.block),
    summary:
      row.block.type === "promo@1"
        ? Array.isArray(row.block.props.promoIds) && row.block.props.promoIds.length
          ? t(OT.promoChosen, { count: row.block.props.promoIds.length })
          : t(OT.promoAll)
        : blockSummary(row.block, props.locales),
    render,
    missing: missingTranslations(row.block, props.locale, props.defaultLocale),
    collapsed: collapsed.has(row.block.id),
    menuOpen: menuFor === row.block.id,
    setMenuOpen: (o: boolean) => setMenuFor(o ? row.block.id : null),
    refFor: (el: HTMLElement | null) => {
      if (el) refs.current.set(row.block.id, el);
      else refs.current.delete(row.block.id);
    },
    onFocus: () => setFocusId(row.block.id),
    onClick: () => {
      setFocusId(row.block.id);
      select({ blockId: row.block.id });
      props.onPick?.();
    },
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => onKeyDown(e, row),
    onToggle: () => setOpen(row.block.id, collapsed.has(row.block.id)),
    commands: {
      addAfter: () => addAfter(row.block),
      addInside: () => addInside(row.block),
      duplicate: () => duplicate(row.block),
      moveUp: () => move(row.block, moveUp(blocks, row.block.id)),
      moveDown: () => move(row.block, moveDown(blocks, row.block.id)),
      moveInto: (sectionId: string) =>
        move(row.block, intoSection(blocks, row.block.id, sectionId), "into"),
      moveOut: () => move(row.block, outOfSection(blocks, row.block.id), "out"),
      remove: () => remove(row.block),
    },
    canMoveUp: !!moveUp(blocks, row.block.id),
    canMoveDown: !!moveDown(blocks, row.block.id),
    canMoveOut: !!row.parentId,
    canDuplicate: duplicates,
    sectionsFor: isSection(row.block) || row.parentId ? [] : sections(blocks),
    sectionName,
  });

  const current = selected ? byId.get(selected) : undefined;
  const toolbarTarget = current ?? (focusId ? byId.get(focusId) : undefined);
  const placeRow = (r: StoredBlock, i: number) => {
    const childRows = isSection(r) ? (r.children ?? []) : [];
    const p = rowProps({ block: r, parentId: null, depth: 1 });
    return (
      <SortableRow key={r.id} {...p} index={i}>
        {isSection(r) && !collapsed.has(r.id) ? (
          <SortableContext
            id={r.id}
            items={childRows.map((c) => c.id)}
            strategy={verticalListSortingStrategy}
            disabled={!edit}
          >
            <ul role="group" className="flex flex-col gap-0.5 border-s ms-3.5 ps-1.5">
              {childRows.map((c, k) => (
                <SortableRow
                  key={c.id}
                  {...rowProps({ block: c, parentId: r.id, depth: 2 })}
                  index={k}
                />
              ))}
              {childRows.length === 0 ? <EmptySection sectionId={r.id} edit={edit} /> : null}
            </ul>
          </SortableContext>
        ) : null}
      </SortableRow>
    );
  };

  return (
    <div className="flex min-h-0 flex-col gap-2">
      {props.top}
      {edit ? (
        <div
          role="toolbar"
          aria-label={t(OT.toolbar)}
          aria-orientation="horizontal"
          className="flex flex-col gap-1 border-y py-2"
        >
          <Button
            size="sm"
            variant="outline"
            className="w-full"
            disabled={full}
            onClick={() => addAfter(toolbarTarget ?? null)}
          >
            <Plus aria-hidden="true" />
            {t(OT.add)}
          </Button>
          {props.commandButtons === false ? null : (
            <span className="flex justify-end gap-0.5">
              <ToolButton
                label={t(OT.moveUp)}
                disabled={!toolbarTarget || !moveUp(blocks, toolbarTarget.id)}
                onClick={() =>
                  toolbarTarget && move(toolbarTarget, moveUp(blocks, toolbarTarget.id))
                }
              >
                <ArrowUp />
              </ToolButton>
              <ToolButton
                label={t(OT.moveDown)}
                disabled={!toolbarTarget || !moveDown(blocks, toolbarTarget.id)}
                onClick={() =>
                  toolbarTarget && move(toolbarTarget, moveDown(blocks, toolbarTarget.id))
                }
              >
                <ArrowDown />
              </ToolButton>
              <ToolButton
                label={t(OT.moveInto)}
                disabled={!toolbarTarget || !sectionAbove(blocks, toolbarTarget.id)}
                onClick={() => {
                  const s = toolbarTarget && sectionAbove(blocks, toolbarTarget.id);
                  if (s) move(toolbarTarget, intoSection(blocks, toolbarTarget.id, s.id), "into");
                }}
              >
                <ListIndentIncrease />
              </ToolButton>
              <ToolButton
                label={t(OT.moveOut)}
                disabled={!toolbarTarget || !outOfSection(blocks, toolbarTarget.id)}
                onClick={() =>
                  toolbarTarget &&
                  move(toolbarTarget, outOfSection(blocks, toolbarTarget.id), "out")
                }
              >
                <ListIndentDecrease />
              </ToolButton>
              <ToolButton
                label={t(OT.duplicate)}
                disabled={!toolbarTarget || full}
                onClick={() => toolbarTarget && duplicate(toolbarTarget)}
              >
                <CopyPlus />
              </ToolButton>
              <ToolButton
                label={t(OT.remove)}
                disabled={!toolbarTarget}
                onClick={() => toolbarTarget && remove(toolbarTarget)}
              >
                <Trash2 />
              </ToolButton>
            </span>
          )}
        </div>
      ) : null}
      {full && edit ? (
        <p className="text-xs text-muted-foreground">{t(OT.full, { max: PAGE_BLOCKS_MAX })}</p>
      ) : null}
      {blocks.length === 0 ? (
        <div className="flex flex-col items-start gap-2 rounded-md border border-dashed p-3 text-sm text-muted-foreground">
          {props.emptyText ?? t(OT.empty)}
          {edit ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => onAdd({ parentId: null, position: 0 })}
            >
              <Plus aria-hidden="true" />
              {t(OT.add)}
            </Button>
          ) : null}
        </div>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragStart={() => setDragging(true)}
          onDragCancel={() => setDragging(false)}
          onDragEnd={onDragEnd}
          accessibility={{
            screenReaderInstructions: { draggable: t(OT.dragHelp) },
            announcements: {
              onDragStart: ({ active }) => t(OT.dragStart, { name: label(active.id) }),
              onDragOver: ({ active, over }) =>
                over
                  ? t(OT.dragOver, { name: label(active.id), target: label(over.id) })
                  : undefined,
              onDragEnd: ({ active, over }) =>
                over && over.id !== active.id
                  ? t(OT.dragEnd, { name: label(active.id), target: label(over.id) })
                  : t(OT.dragEndNowhere, { name: label(active.id) }),
              onDragCancel: ({ active }) => t(OT.dragCancel, { name: label(active.id) }),
            },
          }}
        >
          <SortableContext
            id="root"
            items={blocks.map((b) => b.id)}
            strategy={verticalListSortingStrategy}
            disabled={!edit}
          >
            <ul role="tree" aria-label={t(OT.tree)} className="flex flex-col gap-0.5">
              {blocks.map(placeRow)}
            </ul>
          </SortableContext>
        </DndContext>
      )}
      {props.bottom}
    </div>
  );
}

/** The blocks after a move, to say where the block landed. */
function nextBlocks(
  blocks: readonly StoredBlock[],
  block: StoredBlock,
  where: Where,
): StoredBlock[] {
  const without = blocks
    .filter((b) => b.id !== block.id)
    .map((b) => (b.children ? { ...b, children: b.children.filter((c) => c.id !== block.id) } : b));
  if (!where.parentId) {
    without.splice(where.position, 0, block);
    return without;
  }
  return without.map((b) =>
    b.id === where.parentId
      ? {
          ...b,
          children: [
            ...(b.children ?? []).slice(0, where.position),
            block,
            ...(b.children ?? []).slice(where.position),
          ],
        }
      : b,
  );
}

function ToolButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip content={label}>
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label={label}
        disabled={disabled}
        onClick={onClick}
        className="text-muted-foreground hover:text-foreground"
      >
        {children}
      </Button>
    </Tooltip>
  );
}

/** A row of the outline that selects something other than a block. */
export function RegionRow({
  icon,
  label,
  current,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  current: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-current={current ? "true" : undefined}
      onClick={onClick}
      className={cn(
        "flex h-8 items-center gap-2 rounded-md px-2 text-start text-sm text-muted-foreground hover:bg-muted hover:text-foreground [&_svg]:size-4",
        current && "bg-accent text-accent-foreground hover:bg-accent",
      )}
    >
      {icon}
      {label}
    </button>
  );
}

/** Where a block can be dropped into a section that has none. */
function EmptySection({ sectionId, edit }: { sectionId: string; edit: boolean }) {
  const { setNodeRef, isOver } = useDroppable({ id: `drop:${sectionId}`, disabled: !edit });
  return (
    <li
      ref={setNodeRef}
      role="none"
      className={cn(
        "h-7 rounded-md border border-dashed",
        isOver ? "border-primary bg-accent" : "border-border",
      )}
    />
  );
}

interface RowProps {
  row: { block: StoredBlock; parentId: string | null; depth: number };
  index: number;
  selected: boolean;
  tabbable: boolean;
  edit: boolean;
  full: boolean;
  name: string;
  summary: string;
  render: RenderState;
  missing: number;
  collapsed: boolean;
  menuOpen: boolean;
  setMenuOpen(open: boolean): void;
  refFor(el: HTMLElement | null): void;
  onFocus(): void;
  onClick(): void;
  onKeyDown(e: KeyboardEvent<HTMLElement>): void;
  onToggle(): void;
  commands: {
    addAfter(): void;
    addInside(): void;
    duplicate(): void;
    moveUp(): void;
    moveDown(): void;
    moveInto(sectionId: string): void;
    moveOut(): void;
    remove(): void;
  };
  canMoveUp: boolean;
  canMoveDown: boolean;
  canMoveOut: boolean;
  canDuplicate: boolean;
  sectionsFor: StoredBlock[];
  sectionName(s: StoredBlock): string;
  children?: ReactNode;
}

function SortableRow(p: RowProps) {
  const t = useT();
  const { block, parentId, depth } = p.row;
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: block.id, data: { parentId }, disabled: !p.edit });
  const section = isSection(block);
  const info = blockInfo(block.type);
  const Icon = info.icon;
  const hidden = hiddenAt(block, p.render.moment);
  const failed = p.render.errors.has(block.id);
  const notDrawn = PREVIEW_NOT_DRAWN.has(block.type);
  const nothing =
    !notDrawn && !hidden && !failed && p.render.shown !== null && !p.render.shown.has(block.id);
  const momentWords = (block.moments ?? []).map((m) => t(OT[MOMENT_WORDS[m]])).join(", ");
  const marks: string[] = [];
  if (hidden) marks.push(t(OT.hiddenNowLong, { moments: momentWords }));
  if (failed) marks.push(t(OT.failedLong));
  else if (nothing) marks.push(t(OT.nothingLong));
  else if (notDrawn) marks.push(t(OT.notDrawnLong));
  if (p.missing) marks.push(t(OT.toTranslate, { count: p.missing }));
  const label = [p.name, p.summary || null, ...marks].filter(Boolean).join(". ");

  return (
    <li
      ref={(el) => {
        setNodeRef(el);
        p.refFor(el);
      }}
      role="treeitem"
      aria-level={depth}
      aria-selected={p.selected}
      aria-label={label}
      aria-expanded={section ? !p.collapsed : undefined}
      aria-describedby={p.edit ? attributes["aria-describedby"] : undefined}
      data-block-row={block.id}
      tabIndex={p.tabbable ? 0 : -1}
      onFocus={(e) => e.target === e.currentTarget && p.onFocus()}
      onClick={(e) => {
        // A click on this row, not on a child's row or on a menu rendered inside.
        if ((e.target as Element).closest('[role="treeitem"]') === e.currentTarget) p.onClick();
      }}
      onKeyDown={(e) => {
        p.onKeyDown(e);
        if (!e.defaultPrevented && e.target === e.currentTarget && p.edit && e.code === "Space")
          listeners?.onKeyDown?.(e);
      }}
      style={{
        transform: CSS.Translate.toString(transform),
        transition: reduced() ? undefined : transition,
      }}
      className={cn(
        "group/row relative outline-none [&:focus-visible>.row]:ring-2 [&:focus-visible>.row]:ring-ring",
        isDragging && "z-10 opacity-80",
      )}
    >
      <div
        className={cn(
          "row flex min-h-10 items-start gap-1 rounded-md pe-1 text-sm",
          p.selected ? "bg-accent text-accent-foreground" : "hover:bg-muted",
          isDragging && "shadow-lg",
        )}
      >
        {p.edit ? (
          <span
            ref={setActivatorNodeRef}
            onPointerDown={listeners?.onPointerDown as PointerEventHandler | undefined}
            aria-hidden="true"
            title={t(OT.drag, { name: p.name })}
            className="flex cursor-grab touch-none items-start self-stretch rounded-sm px-0.5 pt-3 text-muted-foreground opacity-40 group-hover/row:opacity-100"
          >
            <GripVertical className="size-4" />
          </span>
        ) : (
          <span className="w-1.5" />
        )}
        {section ? (
          <button
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            onClick={(e) => {
              e.stopPropagation();
              p.onToggle();
            }}
            className="mt-[11px] rounded-sm p-0.5 text-muted-foreground hover:text-foreground"
          >
            {p.collapsed ? (
              <ChevronRight className="size-3.5" />
            ) : (
              <ChevronDown className="size-3.5" />
            )}
          </button>
        ) : null}
        {/* A tile as tall as the name and the heading together, centred on them like the grip. */}
        <span
          aria-hidden="true"
          className={cn(
            "me-1.5 mt-1.5 flex size-7 shrink-0 items-center justify-center rounded-md border bg-background",
            p.selected ? "text-foreground" : "text-muted-foreground",
          )}
        >
          <Icon className="size-4" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col py-1 leading-tight" aria-hidden="true">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate font-medium">{p.name}</span>
            {hidden ? <EyeOff className="size-3.5 shrink-0 text-muted-foreground" /> : null}
          </span>
          <span
            className={cn(
              "truncate text-xs",
              p.summary ? "text-muted-foreground" : "italic text-muted-foreground/70",
            )}
          >
            {p.summary || t(OT.untitled)}
          </span>
          {hidden || failed || nothing || notDrawn || p.missing || block.moments?.length ? (
            <span className="mt-1 flex flex-wrap gap-1">
              {hidden ? (
                <Badge tone="warning" className="px-1.5 py-0 text-[11px]">
                  {t(OT.hiddenNow)}
                </Badge>
              ) : (
                // When the block shows, in the words of the preview's moment menu.
                (block.moments ?? []).map((m) => (
                  <Badge key={m} tone="neutral" className="px-1.5 py-0 text-[11px]">
                    {t(PB[m])}
                  </Badge>
                ))
              )}
              {failed ? (
                <Badge tone="danger" className="px-1.5 py-0 text-[11px]">
                  <TriangleAlert />
                  {t(OT.failed)}
                </Badge>
              ) : nothing ? (
                <Badge tone="neutral" className="px-1.5 py-0 text-[11px]">
                  {t(OT.nothing)}
                </Badge>
              ) : notDrawn ? (
                <Badge
                  tone="neutral"
                  className="px-1.5 py-0 text-[11px]"
                  title={t(OT.notDrawnLong)}
                >
                  {t(OT.notDrawn)}
                </Badge>
              ) : null}
              {p.missing ? (
                <Badge tone="warning" className="px-1.5 py-0 text-[11px]">
                  {t(OT.toTranslate, { count: p.missing })}
                </Badge>
              ) : null}
            </span>
          ) : null}
        </span>
        {p.edit ? (
          <span className="mt-2 flex shrink-0 items-center opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 aria-expanded:opacity-100 has-[[aria-expanded=true]]:opacity-100">
            <button
              type="button"
              tabIndex={-1}
              disabled={p.full}
              title={t(section ? OT.addInside : OT.addAfter)}
              aria-label={t(section ? OT.addInside : OT.addAfter)}
              onClick={(e) => {
                e.stopPropagation();
                if (section) p.commands.addInside();
                else p.commands.addAfter();
              }}
              className="rounded-sm p-1 text-muted-foreground hover:bg-background hover:text-foreground disabled:opacity-30"
            >
              <Plus className="size-4" aria-hidden="true" />
            </button>
            <RowMenu {...p} />
          </span>
        ) : null}
      </div>
      {p.children}
    </li>
  );
}

const RowMenuTrigger = forwardRef<HTMLButtonElement, { label: string }>(function RowMenuTrigger(
  { label, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type="button"
      tabIndex={-1}
      aria-label={label}
      title={label}
      onClick={(e) => e.stopPropagation()}
      className="rounded-sm p-1 text-muted-foreground hover:bg-background hover:text-foreground"
      {...rest}
    >
      <MoreHorizontal className="size-4" aria-hidden="true" />
    </button>
  );
});

function RowMenu(p: RowProps) {
  const t = useT();
  const { block } = p.row;
  const section = isSection(block);
  return (
    <DropdownMenu open={p.menuOpen} onOpenChange={p.setMenuOpen}>
      <DropdownMenuTrigger asChild>
        <RowMenuTrigger label={t(OT.actions, { name: p.name })} />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(e) => {
          // Back to the row, which keeps the tree's tab stop.
          e.preventDefault();
          document.querySelector<HTMLElement>(`[data-block-row="${block.id}"]`)?.focus();
        }}
      >
        <DropdownMenuItem disabled={p.full} onSelect={p.commands.addAfter}>
          <Plus aria-hidden="true" />
          {t(OT.addAfter)}
        </DropdownMenuItem>
        {section ? (
          <DropdownMenuItem disabled={p.full} onSelect={p.commands.addInside}>
            <Plus aria-hidden="true" />
            {t(OT.addInside)}
          </DropdownMenuItem>
        ) : null}
        {p.canDuplicate ? (
          <DropdownMenuItem disabled={p.full} onSelect={p.commands.duplicate}>
            <CopyPlus aria-hidden="true" />
            {t(OT.duplicate)}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={!p.canMoveUp} onSelect={p.commands.moveUp}>
          <ArrowUp aria-hidden="true" />
          {t(OT.moveUp)}
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!p.canMoveDown} onSelect={p.commands.moveDown}>
          <ArrowDown aria-hidden="true" />
          {t(OT.moveDown)}
        </DropdownMenuItem>
        {p.sectionsFor.length ? (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <ListIndentIncrease aria-hidden="true" />
              {t(OT.moveInto)}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {p.sectionsFor.map((s) => (
                <DropdownMenuItem key={s.id} onSelect={() => p.commands.moveInto(s.id)}>
                  {p.sectionName(s)}
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        ) : null}
        {p.canMoveOut ? (
          <DropdownMenuItem onSelect={p.commands.moveOut}>
            <ListIndentDecrease aria-hidden="true" />
            {t(OT.moveOut)}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={p.commands.remove}
          className="text-destructive data-[highlighted]:text-destructive"
        >
          <Trash2 aria-hidden="true" />
          {t(OT.remove)}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

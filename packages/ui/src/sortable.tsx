import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ArrowDown, ArrowUp, GripVertical } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "./cn.ts";
import { useUiStrings } from "./strings.tsx";

export interface SortableRenderArgs<T> {
  item: T;
  index: number;
  /** The drag handle: a button that picks the item up with Space or Enter, then the arrow keys. */
  handle: ReactNode;
  /** Up and down buttons, an alternative to dragging. */
  moveButtons: ReactNode;
}

export interface SortableListProps<T> {
  items: T[];
  getId: (item: T) => string;
  /** The new order. */
  onReorder: (items: T[]) => void;
  renderItem: (args: SortableRenderArgs<T>) => ReactNode;
  disabled?: boolean;
  className?: string;
  /** Accessible name of each item's handle, e.g. its title. */
  itemLabel: (item: T) => string;
}

/**
 * A vertical list reordered by dragging, by keyboard (focus a handle, Space, arrows, Space) or with
 * the up and down buttons. Screen reader announcements come from `UiStrings`.
 */
export function SortableList<T>({
  items,
  getId,
  onReorder,
  renderItem,
  disabled,
  className,
  itemLabel,
}: SortableListProps<T>) {
  const s = useUiStrings();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const ids = items.map(getId);
  const pos = (id: string | number | undefined) => ids.indexOf(String(id)) + 1;
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    onReorder(arrayMove(items, ids.indexOf(String(e.active.id)), ids.indexOf(String(e.over.id))));
  };
  const move = (from: number, to: number) => {
    if (to < 0 || to >= items.length) return;
    onReorder(arrayMove(items, from, to));
  };
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={onDragEnd}
      accessibility={{
        screenReaderInstructions: { draggable: s.dragInstructions },
        announcements: {
          onDragStart: ({ active }) => s.dragStart(pos(active.id), ids.length),
          onDragOver: ({ over }) => (over ? s.dragOver(pos(over.id), ids.length) : undefined),
          onDragEnd: ({ over }) => (over ? s.dragEnd(pos(over.id), ids.length) : s.dragCancel()),
          onDragCancel: () => s.dragCancel(),
        },
      }}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy} disabled={disabled}>
        <ul className={cn("flex flex-col gap-1.5", className)}>
          {items.map((item, index) => (
            <SortableRow key={ids[index]} id={ids[index]!} disabled={disabled}>
              {(handleProps) =>
                renderItem({
                  item,
                  index,
                  handle: (
                    <button
                      type="button"
                      {...handleProps}
                      disabled={disabled}
                      aria-label={`${s.dragHandle}: ${itemLabel(item)}`}
                      className="cursor-grab touch-none rounded-sm p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <GripVertical className="size-4" aria-hidden="true" />
                    </button>
                  ),
                  moveButtons: (
                    <span className="inline-flex">
                      <button
                        type="button"
                        disabled={disabled || index === 0}
                        onClick={() => move(index, index - 1)}
                        aria-label={`${s.moveUp}: ${itemLabel(item)}`}
                        className="rounded-sm p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
                      >
                        <ArrowUp className="size-4" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        disabled={disabled || index === items.length - 1}
                        onClick={() => move(index, index + 1)}
                        aria-label={`${s.moveDown}: ${itemLabel(item)}`}
                        className="rounded-sm p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
                      >
                        <ArrowDown className="size-4" aria-hidden="true" />
                      </button>
                    </span>
                  ),
                })
              }
            </SortableRow>
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  );
}

function SortableRow({
  id,
  disabled,
  children,
}: {
  id: string;
  disabled?: boolean;
  children: (handleProps: Record<string, unknown>) => ReactNode;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id,
    disabled,
  });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn("relative", isDragging && "z-10 opacity-80 shadow-lg")}
    >
      {children({ ...attributes, ...listeners, ref: setActivatorNodeRef })}
    </li>
  );
}

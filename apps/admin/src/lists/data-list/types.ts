/** What a screen tells `DataList` about its list: the columns, the filters and the rest. */
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { Resource, ResourceApi } from "../../content/resources.ts";
import type { MediaLike } from "../../media/variants.ts";

export interface Column {
  id: string;
  header: string;
  cell: (item: Resource) => ReactNode;
  className?: string;
  /**
   * One of the facts that tell this list's rows apart (a session's time and place). These stay
   * when the screen gets narrow, and on a phone they are the line under the name. With none
   * marked, the first two columns are.
   */
  summary?: boolean;
}

export interface Filter {
  id: string;
  label: string;
  /**
   * `select` (the default): a choice among `options`, `""` the first, as a pill that opens them.
   * `segmented`: the same, all shown at once. `date`: any day (`YYYY-MM-DD`), or none; it has no
   * options. `toggle`: on or off, `options` being the two values, `""` first.
   */
  kind?: "select" | "segmented" | "date" | "toggle";
  options: { value: string; label: string }[];
  /** A `date` filter: the name of the pill it shares with the date filters beside it ("Dates"). */
  group?: string;
  /** A `toggle`: what it keeps, said when it is pointed at. */
  hint?: string;
  /** Client-side: whether an item passes for a chosen value. Ignored with `server`. */
  test?: (item: Resource, value: string) => boolean;
  /**
   * Server-side: the list parameters a value sends (`{ when: "past" }`), the value `""` included,
   * so a list may open filtered.
   */
  server?: (value: string) => Record<string, string>;
}

export interface DataListProps {
  /** Cache key of this list, e.g. `[orgId, "list", "sessions", editionId]`. */
  queryKey: readonly unknown[];
  ops: ResourceApi;
  /** Owner filters: `{ edition }`, `{ event }`, `{ collection }`. */
  params: Record<string, unknown>;
  sorts: string[];
  /** Starts with the first sort descending: for dated things read newest first. */
  newestFirst?: boolean;
  hasStatus: boolean;
  hasPosition: boolean;
  /** The event's tags, for the tag filter; omit for entities without tags. */
  tags?: { id: string; label: string }[];
  title: (item: Resource) => string;
  /** The heading of the name's column, when it is not a name (a code). */
  titleHeader?: string;
  /** A line under the name, on every width: who an activity is with, what else a session shows. */
  subtitle?: (item: Resource) => ReactNode;
  itemLink: (item: Resource) => string;
  columns: Column[];
  filters?: Filter[];
  newLink?: string;
  canWrite: boolean;
  canPublish: boolean;
  /**
   * Whether items are deleted from this list (default): false for a list of entries, which leave
   * their edition from their item's screen, where what it means is said.
   */
  deletable?: boolean;
  /** What is erased with a deleted item that is deleted forever, said in the question. */
  purgeNote?: string;
  /**
   * Whether the caller may delete this item, when it depends on more than `canWrite`: an item of
   * the event with a published entry needs `content:publish` too (`useMayDelete`).
   */
  mayDelete?: (item: Resource) => boolean;
  timeZone: string;
  emptyHint?: ReactNode;
  /**
   * Whether the list has a search box (default): false for a resource the API does not search.
   * `{ param, label }` sends what is typed as that filter in place of `q` (a code, found exactly).
   */
  search?: boolean | { param: string; label: string };
  /**
   * More of what the selection bar does with the picked rows, after publishing and deleting.
   * Rows are picked for it whatever the caller may publish or delete.
   */
  selectionActions?: (picked: Resource[], clear: () => void) => ReactNode;
  /** The entity's icon: in the empty list, and in place of a missing picture. */
  icon?: LucideIcon;
  /**
   * The media item pictured before each row's name, or its id, for entities that have a picture;
   * the entity's icon when the item has none (or it is not loaded). Without it, names stand alone.
   */
  thumbnail?: (item: Resource) => MediaLike | string | null | undefined;
}

export type Bulk = "publish" | "unpublish" | "schedule" | "delete";

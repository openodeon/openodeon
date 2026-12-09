/** The list's texts, and the label of each sort. */
import { msg } from "@openodeon/i18n";

export const DL = {
  search: msg("admin.list.search_server", "Search"),
  searching: msg("admin.list.searching", "Searching…"),
  status: msg("admin.list.status", "Status"),
  allStatusesShort: msg("admin.list.status.all_short", "All"),
  tag: msg("admin.list.tag", "Tag"),
  allTags: msg("admin.list.tag.all", "All tags"),
  sort: msg("admin.list.sort", "Sort by"),
  ascending: msg("admin.list.sort.ascending", "Ascending"),
  descending: msg("admin.list.sort.descending", "Descending"),
  options: msg("admin.list.options", "Options"),
  showDeleted: msg("admin.list.deleted.show", "Show deleted items"),
  deletedView: msg("admin.list.deleted.showing", "Showing deleted items"),
  leaveDeleted: msg("admin.list.deleted.leave", "Back to the list"),
  clearFilters: msg("admin.list.clear_filters", "Clear"),
  removeFilter: msg("admin.list.remove_filter", "Remove the filter: {name}"),
  noFilterMatch: msg("admin.list.no_filter_match", "Nothing matches these filters."),
  loading: msg("admin.ui.loading", "Loading…"),
  loadMore: msg("admin.list.load_more", "Load more"),
  shown: msg("admin.list.shown", "{count, plural, one {# item shown} other {# items shown}}"),
  matching: msg(
    "admin.list.matching",
    "{count, plural, one {Showing {shown} of # loaded item} other {Showing {shown} of # loaded items}}",
  ),
  empty: msg("admin.list.empty", "Nothing here yet."),
  emptyDeleted: msg("admin.list.empty_deleted", "No deleted items."),
  noMatch: msg("admin.list.no_match", "No loaded item matches."),
  noSearchMatch: msg("admin.list.no_search_match", "Nothing matches “{query}”."),
  noSearchMatchHint: msg(
    "admin.list.no_search_match.hint",
    "Search looks at names and titles in every language. Check the spelling, or try the start of a word.",
  ),
  selectAll: msg("admin.list.select_all", "Select all shown items"),
  select: msg("admin.list.select", "Select {name}"),
  selected: msg("admin.list.selected", "{count, plural, one {# selected} other {# selected}}"),
  clearSelection: msg("admin.list.clear_selection", "Clear the selection"),
  bulkPublishTitle: msg(
    "admin.list.bulk.publish.title",
    "{count, plural, one {Publish # item?} other {Publish # items?}}",
  ),
  bulkUnpublishTitle: msg(
    "admin.list.bulk.unpublish.title",
    "{count, plural, one {Unpublish # item?} other {Unpublish # items?}}",
  ),
  bulkDeleteTitle: msg(
    "admin.list.bulk.delete.title",
    "{count, plural, one {Delete # item?} other {Delete # items?}}",
  ),
  // One item is "it", several are "they": the single item's texts (`ST`) do not fit a selection.
  bulkPublishBody: msg(
    "admin.list.bulk.publish.body",
    "{count, plural, one {It appears on the website and in the apps at their next update.} other {They appear on the website and in the apps at their next update.}}",
  ),
  bulkUnpublishBody: msg(
    "admin.list.bulk.unpublish.body",
    "{count, plural, one {It goes back to draft and disappears from the website and the apps.} other {They go back to draft and disappear from the website and the apps.}}",
  ),
  bulkDeleteBody: msg(
    "admin.list.bulk.delete.body",
    "{count, plural, one {It disappears from the admin, the website and the apps. You can restore it from the deleted items.} other {They disappear from the admin, the website and the apps. You can restore them from the deleted items.}}",
  ),
  bulkPublished: msg(
    "admin.list.bulk.done.publish",
    "{count, plural, one {# item published.} other {# items published.}}",
  ),
  bulkUnpublished: msg(
    "admin.list.bulk.done.unpublish",
    "{count, plural, one {# item back to draft.} other {# items back to draft.}}",
  ),
  bulkDeleted: msg(
    "admin.list.bulk.done.delete",
    "{count, plural, one {# item deleted.} other {# items deleted.}}",
  ),
  bulkScheduled: msg(
    "admin.list.bulk.done.schedule",
    "{count, plural, one {# item scheduled.} other {# items scheduled.}}",
  ),
  publishAt: msg("admin.list.bulk.publish_at", "Publish at…"),
  bulkScheduleTitle: msg(
    "admin.list.bulk.schedule.title",
    "{count, plural, one {Publish # item at a time} other {Publish # items at a time}}",
  ),
  bulkScheduleBody: msg(
    "admin.list.bulk.schedule.body",
    "{count, plural, one {It is published automatically at this time, in the edition's time zone ({zone}).} other {They are published automatically at this time, in the edition's time zone ({zone}).}}",
  ),
  bulkScheduleOffline: msg(
    "admin.list.bulk.schedule.offline",
    "{count, plural, one {# of them is published now: it goes offline until this time.} other {# of them are published now: they go offline until this time.}}",
  ),
  bulkNothing: msg("admin.list.bulk.nothing", "Nothing was changed. {name}: {reason}"),
  bulkFailed: msg(
    "admin.list.bulk.failed",
    "{count, plural, one {# item failed:} other {# items failed:}} {reason}",
  ),
  reorder: msg("admin.list.reorder", "Reorder"),
  reorderHelp: msg(
    "admin.list.reorder.help",
    "Drag the items, or focus a handle and use Space and the arrow keys, or the arrow buttons. Then save the order.",
  ),
  saveOrder: msg("admin.list.reorder.save", "Save the order"),
  cancel: msg("admin.status.cancel", "Cancel"),
  orderSaved: msg("admin.list.reorder.saved", "Order saved."),
  name: msg("admin.list.column.name", "Name"),
  updated: msg("admin.list.column.updated", "Changed"),
  actions: msg("admin.list.column.actions", "Actions"),
  new: msg("admin.list.new", "New"),
  sortPosition: msg("admin.list.sort.position", "Manual order"),
  sortTitle: msg("admin.list.sort.title", "Title"),
  sortCode: msg("admin.list.sort.code", "Code"),
  sortStartsAt: msg("admin.list.sort.starts_at", "Start time"),
  sortStartsOn: msg("admin.list.sort.starts_on", "First day"),
  sortCreatedAt: msg("admin.list.sort.created_at", "Date created"),
  sortUpdatedAt: msg("admin.list.sort.updated_at", "Last changed"),
  untitled: msg("admin.list.untitled", "Untitled"),
  retry: msg("admin.page.retry", "Try again"),
};

export const SORT_LABELS: Record<string, typeof DL.sortPosition> = {
  position: DL.sortPosition,
  name: DL.name,
  title: DL.sortTitle,
  code: DL.sortCode,
  startsAt: DL.sortStartsAt,
  startsOn: DL.sortStartsOn,
  createdAt: DL.sortCreatedAt,
  updatedAt: DL.sortUpdatedAt,
};

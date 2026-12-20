import { msg, type MessageDescriptor } from "@openodeon/i18n";
import { AuthError, OdeonApiError, errorCode } from "../api/client.ts";
import type { T } from "./i18n.tsx";

/**
 * The API answers with codes, never sentences, /api/auth included. Every code the admin can meet
 * has a message here; an unknown one shows the generic message with its code.
 */
const API: Record<string, MessageDescriptor> = {
  network: msg(
    "admin.error.network",
    "The server could not be reached. Check your connection and try again.",
  ),
  internal: msg(
    "admin.error.internal",
    "Something went wrong on the server. Try again in a moment.",
  ),
  unauthenticated: msg("admin.error.unauthenticated", "Your session has ended. Sign in again."),
  no_active_organization: msg(
    "admin.error.no_active_organization",
    "Choose an organization first.",
  ),
  not_a_member: msg("admin.error.not_a_member", "You are no longer a member of this organization."),
  organization_suspended: msg(
    "admin.error.organization_suspended",
    "This organization is suspended: nothing can be changed until it is resumed.",
  ),
  forbidden: msg("admin.error.forbidden", "Your role does not allow this."),
  product_disabled: msg(
    "admin.error.product_disabled",
    "This event's plan does not include this, so it cannot be changed.",
  ),
  support_role: msg(
    "admin.error.support_role",
    "Support access is given by your provider only, and its role cannot be changed.",
  ),
  not_found: msg("admin.error.not_found", "This item does not exist or was deleted."),
  apple_refused: msg(
    "admin.error.apple_refused",
    "Apple refused the request. Check that the App Store Connect API key is still valid and has the App Manager role.",
  ),
  store_refused: msg(
    "admin.error.store_refused",
    "The store is not ready for this build: it does not accept your store account's key, or it does not have the app yet.",
  ),
  build_not_promotable: msg(
    "admin.error.build_not_promotable",
    "This build cannot be sent for review: the store does not have it yet.",
  ),
  build_already_promoted: msg(
    "admin.error.build_already_promoted",
    "This build was already sent for review.",
  ),
  version_mismatch: msg(
    "admin.error.version_mismatch",
    "This item changed elsewhere since you opened it.",
  ),
  invalid_body: msg("admin.error.invalid_body", "Some values are not valid."),
  invalid_query: msg("admin.error.invalid_query", "The request was not valid."),
  invalid_param: msg("admin.error.invalid_param", "The address of this item is not valid."),
  invalid_json: msg("admin.error.invalid_json", "Some values are not valid."),
  invalid_header: msg("admin.error.invalid_header", "The request was not valid."),
  invalid_cursor: msg("admin.error.invalid_cursor", "The list changed while loading. Reload it."),
  invalid_sort: msg("admin.error.invalid_sort", "This list cannot be sorted that way."),
  invalid_limit: msg("admin.error.invalid_limit", "The request was not valid."),
  invalid_locale: msg("admin.error.invalid_locale", "This language is not enabled for the event."),
  invalid_data: msg(
    "admin.error.invalid_data",
    "Some values do not match the collection's fields.",
  ),
  immutable_field: msg("admin.error.immutable_field", "This value cannot be changed once set."),
  id_taken: msg("admin.error.id_taken", "An item with this id already exists."),
  slug_taken: msg("admin.error.slug_taken", "This address is already used by another item."),
  slug_reserved: msg(
    "admin.error.slug_reserved",
    "This address is kept for the website itself or for a language. Choose another one.",
  ),
  locale_conflicts_with_slug: msg(
    "admin.error.locale_conflicts_with_slug",
    "A page already uses this language's code as its address. Rename the page first.",
  ),
  site_not_found: msg("admin.error.site_not_found", "This event has no website yet."),
  site_not_published: msg("admin.error.site_not_published", "The website is not published."),
  version_not_found: msg("admin.error.version_not_found", "This version does not exist."),
  block_not_found: msg(
    "admin.error.block_not_found",
    "This block does not exist any more. Reload the page.",
  ),
  parent_not_found: msg(
    "admin.error.parent_not_found",
    "The section this block should go in does not exist any more.",
  ),
  home_page_missing: msg(
    "admin.error.home_page_missing",
    "Choose a home page that is part of the publish before publishing.",
  ),
  invalid_blocks: msg(
    "admin.error.invalid_blocks",
    "Some blocks are not valid any more. Fix or remove them before publishing.",
  ),
  compile_failed: msg(
    "admin.error.compile_failed",
    "The website could not be built from this draft. Nothing was published.",
  ),
  key_taken: msg("admin.error.key_taken", "Another collection already uses this key."),
  not_deleted: msg(
    "admin.error.not_deleted",
    "Only a deleted item can be deleted forever. Delete it first.",
  ),
  session_tickets_exist: msg(
    "admin.error.session_tickets_exist",
    "This session already sells tickets. Reload to see its tickets.",
  ),
  ticket_settings_exist: msg(
    "admin.error.ticket_settings_exist",
    "This edition already has its ticket settings. Reload to see them.",
  ),
  tickets_exist: msg(
    "admin.error.tickets_exist",
    "This edition already has ticket types, so another edition's cannot be copied into it.",
  ),
  // Check-in.
  automatic_list: msg(
    "admin.error.automatic_list",
    "A session's own check-in list stays while the session sells tickets. Change it instead.",
  ),
  day_outside_edition: msg(
    "admin.error.day_outside_edition",
    "This day is not one of the edition's days.",
  ),
  scan_undone: msg("admin.error.scan_undone", "This scan was already undone."),
  device_revoked: msg(
    "admin.error.device_revoked",
    "This device is revoked. Pair the phone again to use it.",
  ),
  signing_keys_exhausted: msg(
    "admin.error.signing_keys_exhausted",
    "This edition has used all 255 signing keys it can have.",
  ),
  list_not_found: msg("admin.error.list_not_found", "This check-in list does not exist any more."),
  ticket_not_found: msg("admin.error.ticket_not_found", "This ticket does not exist any more."),
  // Orders and codes.
  refund_refused: msg(
    "admin.error.refund_refused",
    "Stripe refused the refund. Its tickets are cancelled and can be refunded again; record it by hand if you return the money another way.",
  ),
  provider_refund_unavailable: msg(
    "admin.error.provider_refund_unavailable",
    "This order has no Stripe payment with room for this refund. If you returned the money another way, record the refund by hand.",
  ),
  order_not_refundable: msg(
    "admin.error.order_not_refundable",
    "Only a paid or cancelled order can be refunded.",
  ),
  nothing_to_refund: msg(
    "admin.error.nothing_to_refund",
    "There is no money left to refund for these tickets. Cancel a free ticket instead.",
  ),
  ticket_refunded: msg("admin.error.ticket_refunded", "A chosen ticket was already refunded."),
  order_not_cancellable: msg(
    "admin.error.order_not_cancellable",
    "Only an order that is paid or waiting for its payment can be cancelled.",
  ),
  ticket_cancelled: msg("admin.error.ticket_cancelled", "This ticket is already cancelled."),
  order_paid: msg("admin.error.order_paid", "This order is already paid."),
  order_cancelled: msg("admin.error.order_cancelled", "This order is cancelled."),
  sold_out: msg(
    "admin.error.sold_out",
    "There are not enough tickets left in a pool these tickets draw from.",
  ),
  dispute_not_won: msg(
    "admin.error.dispute_not_won",
    "The tickets stay blocked until the order's latest dispute is closed and won.",
  ),
  order_not_paid: msg(
    "admin.error.order_not_paid",
    "Only a paid order has a confirmation to send.",
  ),
  order_no_email: msg("admin.error.order_no_email", "This order has no email address to send to."),
  order_anonymized: msg(
    "admin.error.order_anonymized",
    "The buyer's data of this order were erased, so its address cannot be changed.",
  ),
  not_test_order: msg("admin.error.not_test_order", "Only a test order can be deleted."),
  too_many_recipients: msg(
    "admin.error.too_many_recipients",
    "This session has too many ticket holders to mail them from here.",
  ),
  rate_limited: msg("admin.error.rate_limited", "Too many attempts. Try again later."),
  code_exists: msg("admin.error.code_exists", "The edition already has a code with this text."),
  code_invalid: msg(
    "admin.error.code_invalid",
    "This code does not exist in the edition, or cannot be used now.",
  ),
  code_limit: msg(
    "admin.error.code_limit",
    "The code has fewer uses left, or allows fewer tickets per order, than these tickets need.",
  ),
  code_required: msg(
    "admin.error.code_required",
    "A chosen ticket type needs a code that applies to it.",
  ),
  ticket_type_unavailable: msg(
    "admin.error.ticket_type_unavailable",
    "A chosen ticket type cannot be sold for this line: check its session.",
  ),
  session_cancelled: msg("admin.error.session_cancelled", "A chosen session is cancelled."),
  ticket_settings_missing: msg(
    "admin.error.ticket_settings_missing",
    "The edition has no ticket settings yet.",
  ),
  test_mode_unavailable: msg(
    "admin.error.test_mode_unavailable",
    "Test orders need a test payment account in the edition's ticket settings.",
  ),
  payment_account_required: msg(
    "admin.error.payment_account_required",
    "Sales cannot open without a live payment account.",
  ),
  payment_account_not_connected: msg(
    "admin.error.payment_account_not_connected",
    "The payment account is not connected to Stripe yet: its key or its webhook is not set up.",
  ),
  payment_provider_unavailable: msg(
    "admin.error.payment_provider_unavailable",
    "Stripe did not answer. Try again in a moment.",
  ),
  mail_not_configured: msg(
    "admin.error.mail_not_configured",
    "This install sends no mail, so buyers would get no confirmation. Its operator must set up mail first.",
  ),
  payment_account_mode: msg(
    "admin.error.payment_account_mode",
    "Choose a live account as the payment account and a test account as the test one.",
  ),
  restricted_key_required: msg(
    "admin.error.restricted_key_required",
    "This is not a restricted key. Create one in Stripe (it starts with rk_), never paste the secret key.",
  ),
  stripe_app_unavailable: msg(
    "admin.error.stripe_app_unavailable",
    "This install has no Stripe app for this account's mode. Connect it with a restricted key.",
  ),
  stripe_app_refused: msg(
    "admin.error.stripe_app_refused",
    "Stripe refused to finish the connection. Start it again from here.",
  ),
  stripe_app_mode_mismatch: msg(
    "admin.error.stripe_app_mode_mismatch",
    "The app was installed in the other mode than this account's. Start again, and install it in the mode this account is in.",
  ),
  invalid_state: msg(
    "admin.error.invalid_state",
    "This connection was started too long ago, or by someone else. Start it again from here.",
  ),
  key_mode_mismatch: msg(
    "admin.error.key_mode_mismatch",
    "This key is of the other mode than the account: a live account takes rk_live_, a test account rk_test_.",
  ),
  invalid_webhook_secret: msg(
    "admin.error.invalid_webhook_secret",
    "This is not a webhook signing secret: it starts with whsec_.",
  ),
  restricted_key_missing: msg(
    "admin.error.restricted_key_missing",
    "Save the restricted key first: the webhook comes after it.",
  ),
  webhook_automatic: msg(
    "admin.error.webhook_automatic",
    "openodeon made this account's webhook. Redo the webhook to make it yourself instead.",
  ),
  webhook_exists: msg(
    "admin.error.webhook_exists",
    "Stripe already has a webhook endpoint sending to this address. Delete it in Stripe, or paste its signing secret instead.",
  ),
  webhook_permission_missing: msg(
    "admin.error.webhook_permission_missing",
    "The key may not do this with webhook endpoints. Give it Webhook Endpoints: Write in Stripe, or create the webhook yourself.",
  ),
  webhook_refused: msg(
    "admin.error.webhook_refused",
    "Stripe refused to send to this account's address.",
  ),
  key_invalid: msg(
    "admin.error.key_invalid",
    "Stripe refused the key. Check that it was copied whole and has not been deleted.",
  ),
  credentials_changed: msg(
    "admin.error.credentials_changed",
    "The Stripe keys changed meanwhile. Look at them again, then try once more.",
  ),
  credentials_unreadable: msg(
    "admin.error.credentials_unreadable",
    "This install can no longer open these keys: they were sealed with a key it no longer has. Enter them again.",
  ),
  too_many_sessions: msg(
    "admin.error.too_many_sessions",
    "Too many sessions at once. Narrow them down, then try again.",
  ),
  in_use: msg(
    "admin.error.in_use",
    "Something still points to this item, so it cannot be deleted forever yet.",
  ),
  page_live: msg(
    "admin.error.page_live",
    "The live website still shows this page. Publish the website, then delete the page forever.",
  ),
  key_locked: msg("admin.error.key_locked", "The key cannot change once the collection has items."),
  already_on_lineup: msg(
    "admin.error.already_on_lineup",
    "This participant is already on the lineup.",
  ),
  already_in_edition: msg("admin.error.already_in_edition", "This is in the edition already."),
  edition_in_use: msg(
    "admin.error.edition_in_use",
    "The website shows content of this edition. Remove it from the pages that show it and publish the site, then delete the edition.",
  ),
  cycle: msg("admin.error.cycle", "An item cannot be inside itself, directly or through others."),
  reference_not_found: msg(
    "admin.error.reference_not_found",
    "A linked item does not exist any more.",
  ),
  promo_image_missing: msg(
    "admin.error.promo_image_missing",
    "A banner needs an image in the event's default language. Choose one, then save again.",
  ),
  promo_image_ratio: msg(
    "admin.error.promo_image_ratio",
    "This image does not fit a banner: it has to be from twice to five times as wide as it is high. 1200 × 360 pixels is the recommended size.",
  ),
  promo_image_alt_missing: msg(
    "admin.error.promo_image_alt_missing",
    "Before the banner can be published, its image in the event's default language needs an alternative text. Open the image in the media library (Content, Media) and write it in that language.",
  ),
  promo_image_in_use: msg(
    "admin.error.promo_image_in_use",
    "A banner shows this image in the event's default language, or has no other image. Give the banner another image, or delete the banner, before deleting this one. The image's page says which banners use it.",
  ),
  promo_not_found: msg("admin.error.promo_not_found", "The banner does not exist any more."),
  event_not_found: msg("admin.error.event_not_found", "The event does not exist any more."),
  edition_not_found: msg("admin.error.edition_not_found", "The edition does not exist any more."),
  edition_dates_required: msg(
    "admin.error.edition_dates_required",
    "Give the edition its first and last day.",
  ),
  venue_edition_dates: msg(
    "admin.error.venue_edition_dates",
    "A venue's programme runs all year: it has no first or last day.",
  ),
  venue_edition_exists: msg(
    "admin.error.venue_edition_exists",
    "A venue has one programme all year: it has no other edition.",
  ),
  season_venue_only: msg(
    "admin.error.season_venue_only",
    "Only a venue has seasons: a festival's editions are its years.",
  ),
  season_overlap: msg(
    "admin.error.season_overlap",
    "These days overlap another season. Seasons share no day: change the first or last day.",
  ),
  venue_edition_required: msg(
    "admin.error.venue_edition_required",
    "A venue's programme cannot be deleted: it holds everything the venue shows.",
  ),
  collection_not_found: msg(
    "admin.error.collection_not_found",
    "The collection does not exist any more.",
  ),
  schema_change_breaks_items: msg(
    "admin.error.schema_change_breaks_items",
    "This change would make existing items invalid. Fix or delete these items first.",
  ),
  collection_too_large: msg(
    "admin.error.collection_too_large",
    "The collection has too many items to change its fields at once.",
  ),
  collection_not_empty: msg(
    "admin.error.collection_not_empty",
    "Delete the collection's items before the collection.",
  ),
  map_not_empty: msg("admin.error.map_not_empty", "Delete the map's shapes before the map."),
  map_full: msg("admin.error.map_full", "This map holds as many shapes as a map can."),
  target_on_map: msg(
    "admin.error.target_on_map",
    "This item is already on the map. Move its shape instead.",
  ),
  map_tiles_unavailable: msg(
    "admin.error.map_tiles_unavailable",
    "This install has no source for streets, so maps show none. Its operator can set one.",
  ),
  map_without_streets: msg(
    "admin.error.map_without_streets",
    "This map has no streets. Choose Streets as its background first.",
  ),
  map_without_bounds: msg(
    "admin.error.map_without_bounds",
    "Draw the map's area first: streets are prepared for it.",
  ),
  // Why a map's streets could not be prepared (`tiles.code`).
  tiles_too_large: msg(
    "admin.error.tiles_too_large",
    "The streets of this area would take more than 64 MB. Draw a smaller area.",
  ),
  tiles_outside_source: msg(
    "admin.error.tiles_outside_source",
    "This install's streets do not cover the map's area.",
  ),
  tiles_source_unavailable: msg(
    "admin.error.tiles_source_unavailable",
    "The source of streets could not be reached. Try again later.",
  ),
  tiles_source_changed: msg(
    "admin.error.tiles_source_changed",
    "The source of streets changed while it was read. Try again.",
  ),
  tiles_source_invalid: msg(
    "admin.error.tiles_source_invalid",
    "The install's source of streets cannot be read. Its operator needs to check it.",
  ),
  conflict: msg("admin.error.conflict", "This conflicts with another item."),
  deleted: msg("admin.error.deleted", "A linked item was deleted."),
  restore_not_supported: msg("admin.error.restore_not_supported", "This item cannot be restored."),
  ref_conflict: msg(
    "admin.error.ref_conflict",
    "This import reference is already used by another item.",
  ),
  source_required: msg("admin.error.source_required", "An import reference needs its source."),
  event_ambiguous: msg("admin.error.event_ambiguous", "Choose an event."),
  payload_too_large: msg("admin.error.payload_too_large", "This is too large to save."),
  empty_body: msg("admin.error.empty_body", "Nothing was sent."),
  // Media
  unsupported_type: msg(
    "admin.error.unsupported_type",
    "This file type is not supported. Use JPEG, PNG, WebP, AVIF, GIF, SVG or PDF, and MP4 or WebM for a video.",
  ),
  unreadable_image: msg(
    "admin.error.unreadable_image",
    "This image could not be read. It may be damaged.",
  ),
  image_too_large: msg(
    "admin.error.image_too_large",
    "This image has too many pixels (100 megapixels at most).",
  ),
  font_too_large: msg("admin.error.font_too_large", "This font file is too large (5 MB at most)."),
  too_large: msg("admin.error.too_large", "The file is larger than the server accepts."),
  empty_file: msg("admin.error.empty_file", "The file is empty."),
  url_not_allowed: msg(
    "admin.error.url_not_allowed",
    "The server may not fetch this address. Only public http and https addresses are allowed.",
  ),
  fetch_failed: msg(
    "admin.error.fetch_failed",
    "The file could not be downloaded from this address.",
  ),
  // Import
  file_too_large: msg("admin.error.file_too_large", "The file is too large to import."),
  too_many_rows: msg("admin.error.too_many_rows", "The file has too many rows to import at once."),
  invalid_encoding: msg(
    "admin.error.invalid_encoding",
    "The file is not in UTF-8. Save it as “CSV UTF-8” and upload it again.",
  ),
  encoding_utf16: msg(
    "admin.error.encoding_utf16",
    "The file is saved as UTF-16. Save it as “CSV UTF-8” and upload it again.",
  ),
  invalid_csv: msg("admin.error.invalid_csv", "The CSV file could not be read."),
  invalid_ics: msg("admin.error.invalid_ics", "The calendar file could not be read."),
  import_locked: msg(
    "admin.error.import_locked",
    "This import is being applied, so its mapping can no longer change.",
  ),
  preview_required: msg(
    "admin.error.preview_required",
    "Preview the import with its current mapping before applying it.",
  ),
  mapping_invalid: msg("admin.error.mapping_invalid", "Fix the mapping's problems first."),
  mapping_changed: msg(
    "admin.error.mapping_changed",
    "The mapping changed since the preview. Preview it again.",
  ),
  jobs_unavailable: msg(
    "admin.error.jobs_unavailable",
    "Background jobs are not running on this server.",
  ),
  file_missing: msg("admin.error.file_missing", "The uploaded file is no longer stored."),
  // Translation
  source_locale: msg(
    "admin.error.source_locale",
    "Choose a language other than the event's default language.",
  ),
  locale_not_enabled: msg(
    "admin.error.invalid_locale",
    "This language is not enabled for the event.",
  ),
  invalid_entity_type: msg(
    "admin.error.invalid_entity_type",
    "This kind of item has no translations.",
  ),
  invalid_xliff: msg("admin.error.invalid_xliff", "The XLIFF file could not be read."),
  unsupported_xliff_version: msg(
    "admin.error.unsupported_xliff_version",
    "Only XLIFF 2.0 files can be imported.",
  ),
  locale_mismatch: msg(
    "admin.error.locale_mismatch",
    "The file is for another language than the one chosen.",
  ),
  source_locale_mismatch: msg(
    "admin.error.source_locale_mismatch",
    "The file's source language is not the event's default language.",
  ),
  unsupported_media_type: msg(
    "admin.error.unsupported_media_type",
    "This kind of file cannot be imported here.",
  ),
  invalid_value: msg("admin.error.invalid_value", "This value is not valid."),
  too_long: msg("admin.error.too_long", "This text is too long."),
  empty: msg("admin.error.empty", "Enter a translation."),
  data_uri: msg(
    "admin.error.data_uri",
    "Embedded files (data: addresses) are not allowed. Add the file to the media library instead.",
  ),
  invalid_slug: msg("admin.error.invalid_slug", "Use lowercase letters, digits and dashes."),
  list_incomplete: msg(
    "admin.error.list_incomplete",
    "Translate every text of this list together.",
  ),
  unsupported_markup: msg(
    "admin.error.unsupported_markup",
    "This unit uses XLIFF markup that cannot be imported.",
  ),
  invalid_unit_id: msg("admin.error.unit_not_found", "This text no longer exists."),
  unit_not_found: msg("admin.error.unit_not_found", "This text no longer exists."),
  duplicate_unit: msg("admin.error.duplicate_unit", "This text appears twice in the file."),
  term_taken: msg("admin.error.term_taken", "This term is already in the glossary."),
  locale_in_both: msg(
    "admin.error.locale_in_both",
    "A language cannot both keep the term and have a fixed translation.",
  ),
  unknown_message: msg(
    "admin.error.unknown_message",
    "This message does not exist in the catalog.",
  ),
  invalid_message: msg(
    "admin.error.invalid_message",
    "This is not a valid message. Check the braces of placeholders and plurals.",
  ),
  placeholder_mismatch: msg(
    "admin.error.placeholder_mismatch",
    "Use exactly the placeholders of the original message, no more and no fewer.",
  ),
  http_429: msg("admin.error.http_429", "Too many attempts. Wait a minute and try again."),
  http_502: msg("admin.error.http_502", "The server is not available. Try again in a moment."),
  http_503: msg(
    "admin.error.http_503",
    "The server is starting or under maintenance. Try again in a moment.",
  ),
};

/** Better Auth's codes (sign-in, organizations, members, invitations). */
const AUTH: Record<string, MessageDescriptor> = {
  INVALID_OTP: msg(
    "admin.error.auth.invalid_otp",
    "This code is not right. Check it or ask for a new one.",
  ),
  OTP_EXPIRED: msg("admin.error.auth.otp_expired", "This code has expired. Ask for a new one."),
  TOO_MANY_ATTEMPTS: msg(
    "admin.error.auth.too_many_attempts",
    "Too many wrong codes. Ask for a new one.",
  ),
  INVALID_EMAIL: msg("admin.error.auth.invalid_email", "Enter a valid email address."),
  USER_NOT_FOUND: msg("admin.error.auth.user_not_found", "No account uses this email address."),
  ORGANIZATION_NOT_FOUND: msg(
    "admin.error.auth.organization_not_found",
    "This organization does not exist or you are not a member.",
  ),
  YOU_ARE_NOT_A_MEMBER_OF_THIS_ORGANIZATION: msg(
    "admin.error.not_a_member",
    "You are no longer a member of this organization.",
  ),
  USER_IS_NOT_A_MEMBER_OF_THE_ORGANIZATION: msg(
    "admin.error.not_a_member",
    "You are no longer a member of this organization.",
  ),
  MEMBER_NOT_FOUND: msg(
    "admin.error.auth.member_not_found",
    "This member does not exist any more.",
  ),
  INVITATION_NOT_FOUND: msg(
    "admin.error.auth.invitation_not_found",
    "This invitation does not exist any more.",
  ),
  USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION: msg(
    "admin.error.auth.already_member",
    "This person is already a member.",
  ),
  USER_IS_ALREADY_INVITED_TO_THIS_ORGANIZATION: msg(
    "admin.error.auth.already_invited",
    "This person is already invited.",
  ),
  YOU_ARE_NOT_ALLOWED_TO_INVITE_USERS_TO_THIS_ORGANIZATION: msg(
    "admin.error.forbidden",
    "Your role does not allow this.",
  ),
  YOU_ARE_NOT_ALLOWED_TO_INVITE_USER_WITH_THIS_ROLE: msg(
    "admin.error.auth.role_not_allowed",
    "You cannot give this role.",
  ),
  YOU_ARE_NOT_ALLOWED_TO_UPDATE_THIS_MEMBER: msg(
    "admin.error.forbidden",
    "Your role does not allow this.",
  ),
  YOU_ARE_NOT_ALLOWED_TO_DELETE_THIS_MEMBER: msg(
    "admin.error.forbidden",
    "Your role does not allow this.",
  ),
  YOU_ARE_NOT_ALLOWED_TO_CANCEL_THIS_INVITATION: msg(
    "admin.error.forbidden",
    "Your role does not allow this.",
  ),
  YOU_ARE_NOT_ALLOWED_TO_LIST_INVITATIONS: msg(
    "admin.error.forbidden",
    "Your role does not allow this.",
  ),
  YOU_CANNOT_LEAVE_THE_ORGANIZATION_AS_THE_ONLY_OWNER: msg(
    "admin.error.auth.last_owner",
    "An organization needs at least one owner.",
  ),
  YOU_CANNOT_LEAVE_THE_ORGANIZATION_WITHOUT_AN_OWNER: msg(
    "admin.error.auth.last_owner",
    "An organization needs at least one owner.",
  ),
  YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION: msg(
    "admin.error.auth.not_recipient",
    "This invitation is for another email address.",
  ),
  INVITATION_LIMIT_REACHED: msg(
    "admin.error.auth.invitation_limit",
    "Too many pending invitations.",
  ),
  ORGANIZATION_MEMBERSHIP_LIMIT_REACHED: msg(
    "admin.error.auth.membership_limit",
    "This organization has reached its member limit.",
  ),
  ROLE_NOT_FOUND: msg("admin.error.auth.role_not_found", "This role does not exist."),
  FAILED_TO_RETRIEVE_INVITATION: msg(
    "admin.error.auth.invitation_not_found",
    "This invitation does not exist any more.",
  ),
};

/** Why the server refused or failed to fetch an address (`reason` of the two codes above). */
const URL_REASONS: Record<string, MessageDescriptor> = {
  address: msg(
    "admin.error.url.address",
    "This address is on a private or local network, which the server may not reach.",
  ),
  port: msg("admin.error.url.port", "Only the usual web ports (80 and 443) can be fetched."),
  scheme: msg("admin.error.url.scheme", "Only http and https addresses can be fetched."),
  credentials: msg(
    "admin.error.url.credentials",
    "Addresses with a user name or password cannot be fetched.",
  ),
  url: msg("admin.error.url.url", "This is not a valid web address."),
  dns: msg("admin.error.url.dns", "The address's server name was not found."),
  status: msg("admin.error.url.status", "The address answered with an error."),
  timeout: msg("admin.error.url.timeout", "The address took too long to answer."),
  redirect: msg(
    "admin.error.url.redirect",
    "The address redirected to an address that cannot be used.",
  ),
  redirects: msg("admin.error.url.redirects", "The address redirected too many times."),
  network: msg("admin.error.url.network", "The address could not be reached."),
};

/**
 * Codes that come inside a result rather than as a request's error: a mapping's problems and an
 * import row's errors.
 */
const CODES: Record<string, MessageDescriptor> = {
  edition_required: msg(
    "admin.code.edition_required",
    "Choose an edition: these items belong to one.",
  ),
  unknown_column: msg("admin.code.unknown_column", "This column is not in the file."),
  unknown_field: msg(
    "admin.code.unknown_field",
    "This field does not exist for this kind of item.",
  ),
  single_source: msg("admin.code.single_source", "This field takes one source only."),
  locale_not_allowed: msg("admin.code.locale_not_allowed", "This field has no languages."),
  locale_not_enabled: msg(
    "admin.code.locale_not_enabled",
    "This language is not enabled for the event.",
  ),
  duplicate_locale: msg("admin.code.duplicate_locale", "Two sources fill the same language."),
  tag_kind_required: msg(
    "admin.code.tag_kind_required",
    "Name the tag group these tags belong to.",
  ),
  create_not_allowed: msg(
    "admin.code.create_not_allowed",
    "Missing items cannot be created for this field.",
  ),
  date_required: msg("admin.code.date_required", "Times need a date column too."),
  required_field_unmapped: msg(
    "admin.code.required_field_unmapped",
    "This field is required: map a column or a value.",
  ),
  column_or_constant: msg("admin.code.column_or_constant", "Choose a column or a fixed value."),
  ambiguous_reference: msg("admin.code.ambiguous_reference", "Several items have this name."),
  reference_not_found: msg("admin.code.reference_not_found", "No item has this name or id."),
  duplicate_key: msg("admin.code.duplicate_key", "This key is already used by an earlier row."),
  ref_other_scope: msg(
    "admin.code.ref_other_scope",
    "This key belongs to an item of another event or edition.",
  ),
  missing_key: msg("admin.code.missing_key", "This row has no key."),
  key_too_long: msg("admin.code.key_too_long", "This key is too long."),
  unknown_time_zone: msg("admin.code.unknown_time_zone", "This time zone is not known."),
  invalid_duration: msg("admin.code.invalid_duration", "This duration cannot be read."),
  recurrence_ignored: msg("admin.code.recurrence_ignored", "A repeating event is imported once."),
  invalid_boolean: msg("admin.code.invalid_boolean", "Expected yes or no."),
  invalid_date: msg("admin.code.invalid_date", "This date cannot be read. Check the date format."),
  invalid_datetime: msg("admin.code.invalid_datetime", "This date and time cannot be read."),
  invalid_time: msg("admin.code.invalid_time", "This time cannot be read."),
  invalid_enum: msg("admin.code.invalid_enum", "This value is not one of the choices."),
  invalid_id: msg("admin.code.invalid_id", "This is not a valid id."),
  invalid_number: msg("admin.code.invalid_number", "This is not a number."),
  invalid_url: msg("admin.code.invalid_url", "This is not a valid web address."),
  match_by_id_only: msg("admin.code.match_by_id_only", "Media can only be matched by id."),
};

/** A translated message for a bare code (a mapping problem, a row error, a unit result). */
export function codeMessage(t: T, code: string): string {
  if (code === "limit_reached") return t(LIMIT_REACHED_ANY);
  const m = CODES[code] ?? API[code];
  return m ? t(m) : t(GENERIC, { code });
}

/**
 * `403 limit_reached`: the organization is at one of the limits the operator of the
 * install set. Better Auth's refusal of an invitation (members) carries only the code.
 */
export const LIMIT_REACHED: Record<string, MessageDescriptor> = {
  custom_domains: msg(
    "admin.error.limit_reached.custom_domains",
    "Your organization has used all the custom domains its plan allows. Contact us to raise the limit.",
  ),
  storage_bytes: msg(
    "admin.error.limit_reached.storage_bytes",
    "Your organization has used all the storage its plan allows. Delete unused media, or contact us to raise the limit.",
  ),
  events: msg(
    "admin.error.limit_reached.events",
    "Your organization has as many events as its plan allows. Contact us to raise the limit.",
  ),
  members: msg(
    "admin.error.limit_reached.members",
    "Your organization has as many members and pending invitations as its plan allows. Contact us to raise the limit.",
  ),
};
const LIMIT_REACHED_ANY = msg(
  "admin.error.limit_reached",
  "Your organization has reached a limit of its plan. Contact us to raise it.",
);

function limitMessage(err: unknown): MessageDescriptor {
  if (err instanceof AuthError) return LIMIT_REACHED.members!;
  const limit = err instanceof OdeonApiError ? String(err.details.limit) : "";
  return LIMIT_REACHED[limit] ?? LIMIT_REACHED_ANY;
}

/**
 * `403 product_disabled`: the event does not have its website or its app (`event.products`), so
 * nothing new can be made on it; a screen open while the operator switched it off meets this.
 */
const PRODUCT_DISABLED: Record<string, MessageDescriptor> = {
  site: msg(
    "admin.error.product_disabled.site",
    "This event's plan does not include the website, so it cannot be changed or published.",
  ),
  app: msg(
    "admin.error.product_disabled.app",
    "This event's plan does not include the app, so it cannot be changed, built or published.",
  ),
  tickets: msg(
    "admin.error.product_disabled.tickets",
    "This event's plan does not include ticket sales, so its ticket catalog cannot be changed.",
  ),
};

const GENERIC = msg("admin.error.generic", "Something went wrong ({code}).");

/** A translated message for an error code, or the generic one showing the code. */
/** Alt text taken from the image of a published banner, on the media item's page. */
const PROMO_ALT_KEPT = msg(
  "admin.error.promo_image_alt_kept",
  "A published banner shows this image: it keeps its alternative text in the event's default language. Unpublish the banner, or give it another image, to remove that text.",
);

export function errorMessage(t: T, err: unknown): string {
  const code = errorCode(err);
  if (code === "limit_reached") return t(limitMessage(err));
  if (err instanceof AuthError) {
    const m = AUTH[code] ?? API[code];
    if (m) return t(m);
    if (err.status === 429) return t(API.http_429!);
    return t(GENERIC, { code });
  }
  if (err instanceof OdeonApiError) {
    const m = API[code];
    if (code === "forbidden" && typeof err.details.permission === "string") {
      return t(FORBIDDEN_PERMISSION, { permission: err.details.permission });
    }
    const product = code === "product_disabled" && PRODUCT_DISABLED[String(err.details.product)];
    if (product) return t(product);
    if (code === "promo_image_alt_missing" && err.details.field === "alt") return t(PROMO_ALT_KEPT);
    const reason = err.details.reason;
    if ((code === "url_not_allowed" || code === "fetch_failed") && typeof reason === "string") {
      const r = URL_REASONS[reason];
      if (r) return t(r);
    }
    if (m) return t(m);
    if (err.status === 429) return t(API.http_429!);
    return t(GENERIC, { code });
  }
  const m = API[code];
  return m ? t(m) : t(GENERIC, { code });
}

const FILE_LARGER_THAN = msg(
  "admin.error.file_larger_than",
  "The file is larger than {max}, the most this server accepts.",
);

/**
 * The message for a failed upload to the media library. A file over the size limit names the
 * limit when the server tells it (`max`, in bytes, formatted by `bytes`); a server that does not
 * still gets a message about the file rather than the one for a form too large to save.
 */
export function uploadErrorMessage(t: T, bytes: (n: number) => string, err: unknown): string {
  const code = errorCode(err);
  if (err instanceof OdeonApiError && (code === "payload_too_large" || code === "too_large")) {
    const max = err.details.max;
    return typeof max === "number" && max > 0
      ? t(FILE_LARGER_THAN, { max: bytes(max) })
      : t(API.too_large!);
  }
  return errorMessage(t, err);
}

const FORBIDDEN_PERMISSION = msg(
  "admin.error.forbidden_permission",
  "Your role does not allow this (it needs {permission}).",
);

/** For the error test: every code the admin maps. */
export const KNOWN_ERROR_CODES = {
  api: Object.keys(API),
  auth: Object.keys(AUTH),
  codes: Object.keys(CODES),
};

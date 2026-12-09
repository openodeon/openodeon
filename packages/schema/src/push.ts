/**
 * Push notifications: a notification of an event, with its text per locale, where it
 * leads, who gets it and where it is in its life. Drafted by people and AI agents, sent by a person.
 *
 * Not in `entities`: it is never served in a feed or a snapshot, and apps never decode it. What
 * an app receives is the `odeon` payload of CONTRACT.md "Devices and push", built by the sender.
 */
import { z } from "zod";
import { utcInstant, uuid } from "./common.ts";
import { defineEntity } from "./entity.ts";
import { field, named } from "./fields.ts";
import { msg } from "./i18n.ts";
import {
  LINK_TARGET_ENTITIES,
  LINK_TARGET_KINDS,
  linkTargetOf,
  type LinkTargetKind,
} from "./link.ts";
import { localeTag, translatable } from "./locale.ts";

export const PUSH_PLATFORMS = ["ios", "android"] as const;
export type PushPlatform = (typeof PUSH_PLATFORMS)[number];

export const PUSH_STATES = [
  "draft",
  "scheduled",
  "sending",
  "sent",
  "cancelled",
  "failed",
] as const;
export type PushState = (typeof PUSH_STATES)[number];

/** Longest title and body per locale, in characters: the payload stays under APNs' 4 KB. */
export const PUSH_TITLE_MAX = 100;
export const PUSH_BODY_MAX = 900;

/**
 * The kinds of link a notification takes: every kind but `form`. An app link that opens a form
 * is not built.
 */
export const PUSH_LINK_KINDS: readonly LinkTargetKind[] = LINK_TARGET_KINDS.filter(
  (k) => k !== "form",
);

/**
 * Where a notification leads: a `LinkTarget` of one of `PUSH_LINK_KINDS`. A `screen` link must
 * name a screen of the live app when it is written; an app that no longer has it opens the app.
 */
export const pushLinkSchema = linkTargetOf(PUSH_LINK_KINDS);
export type PushLink = z.infer<typeof pushLinkSchema>;

/** A topic an install opts into: the app names them. */
export const pushTopic = z.string().regex(/^[a-z0-9][a-z0-9_.-]{0,63}$/);

export const pushPlatform = named("PushPlatform", z.enum(PUSH_PLATFORMS));

/**
 * Who gets a notification: installs of the event with a push token and notifications allowed,
 * narrowed by every filter given. `{}` is all of them.
 */
export const pushAudienceSchema = named(
  "PushAudience",
  z.object({
    favorited: z
      .object({ kind: z.enum(LINK_TARGET_ENTITIES), id: uuid })
      .optional()
      .describe("Only installs whose favorite of this item is on."),
    locales: z
      .array(localeTag)
      .min(1)
      .max(20)
      .optional()
      .describe(
        "Only installs in one of these locales, or a more specific one (`fr` takes `fr-CA`).",
      ),
    platforms: z.array(pushPlatform).min(1).max(2).optional().describe("Only these platforms."),
    topics: z
      .array(pushTopic)
      .min(1)
      .max(20)
      .optional()
      .describe("Only installs that opted into one of these topics."),
  }),
);
export type PushAudience = z.infer<typeof pushAudienceSchema>;

export const pushResultsSchema = named(
  "PushResults",
  z.object({
    targeted: z.int().min(0).optional().describe("Installs in the audience when sending started."),
    sent: z.int().min(0),
    failed: z.int().min(0),
    invalid: z.int().min(0).describe("Installs whose token APNs or FCM rejected: it was removed."),
  }),
);

export const PushNotification = defineEntity({
  name: "PushNotification",
  schemaVersion: 1,
  shape: {
    id: uuid,
    title: field(translatable(z.string().trim().min(1).max(PUSH_TITLE_MAX)).optional(), {
      kind: "text",
      label: msg("field.pushNotification.title.label", "Title"),
      help: msg(
        "field.pushNotification.title.help",
        "Required in the event's default language to send. Each install gets its own language when there is one.",
      ),
      max: PUSH_TITLE_MAX,
      searchable: true,
    }),
    body: field(translatable(z.string().trim().min(1).max(PUSH_BODY_MAX)).optional(), {
      kind: "text",
      label: msg("field.pushNotification.body.label", "Message"),
      max: PUSH_BODY_MAX,
    }),
    link: field(pushLinkSchema.optional(), {
      kind: "link",
      linkKinds: PUSH_LINK_KINDS,
      label: msg("field.pushNotification.link.label", "Opens"),
      help: msg(
        "field.pushNotification.link.help",
        "What the app shows when the notification is tapped. Leave empty to open the app.",
      ),
    }),
    audience: field(pushAudienceSchema, {
      kind: "json",
      label: msg("field.pushNotification.audience.label", "Audience"),
    }),
    sendAt: field(utcInstant.optional(), {
      kind: "datetime",
      label: msg("field.pushNotification.sendAt.label", "Send at"),
      help: msg(
        "field.pushNotification.sendAt.help",
        "A proposed time while it is a draft. Scheduling it is a separate step.",
      ),
    }),
    state: field(named("PushState", z.enum(PUSH_STATES)), {
      kind: "enum",
      readOnly: true,
      label: msg("field.pushNotification.state.label", "State"),
      options: [
        { value: "draft", label: msg("enum.PushState.draft", "Draft") },
        { value: "scheduled", label: msg("enum.PushState.scheduled", "Scheduled") },
        { value: "sending", label: msg("enum.PushState.sending", "Sending") },
        { value: "sent", label: msg("enum.PushState.sent", "Sent") },
        { value: "cancelled", label: msg("enum.PushState.cancelled", "Cancelled") },
        { value: "failed", label: msg("enum.PushState.failed", "Failed") },
      ],
    }),
    results: field(pushResultsSchema.optional(), {
      kind: "object",
      readOnly: true,
      label: msg("field.pushNotification.results.label", "Results"),
    }),
    startedAt: field(utcInstant.optional(), {
      kind: "datetime",
      readOnly: true,
      label: msg("field.pushNotification.startedAt.label", "Sending started"),
    }),
    finishedAt: field(utcInstant.optional(), {
      kind: "datetime",
      readOnly: true,
      label: msg("field.pushNotification.finishedAt.label", "Sending finished"),
    }),
    error: field(z.string().optional(), {
      kind: "text",
      readOnly: true,
      label: msg("field.pushNotification.error.label", "Error"),
    }),
  },
});
export type PushNotification = z.infer<typeof PushNotification.schema>;

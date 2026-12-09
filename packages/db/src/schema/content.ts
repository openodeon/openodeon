/** Editorial content: FAQs, articles and pages. */
import { boolean, integer, jsonb, pgTable, text, uuid } from "drizzle-orm/pg-core";

import { feedColumns, publication, tagIds, translatableJson } from "./columns.ts";
import type { Link } from "./types.ts";

export const faqs = pgTable("faqs", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  editionId: uuid("edition_id"),
  question: translatableJson("question"),
  answer: translatableJson("answer"),
  links: translatableJson<Link[]>("links"),
  tagIds: tagIds(),
  position: integer().notNull(),
  ...publication(),
  ...feedColumns(),
});

export const articles = pgTable("articles", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  editionId: uuid("edition_id"),
  slug: translatableJson("slug"),
  title: translatableJson("title"),
  body: translatableJson("body"),
  coverId: uuid("cover_id"),
  pinned: boolean(),
  seoTitle: translatableJson("seo_title"),
  seoDescription: translatableJson("seo_description"),
  seoImageId: uuid("seo_image_id"),
  links: translatableJson<Link[]>("links"),
  tagIds: tagIds(),
  ...publication(),
  ...feedColumns(),
});

export const pages = pgTable("pages", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  slug: translatableJson("slug"),
  title: translatableJson("title"),
  seoTitle: translatableJson("seo_title"),
  seoDescription: translatableJson("seo_description"),
  seoImageId: uuid("seo_image_id"),
  noindex: boolean(),
  /** The draft: stored blocks, translations inline. */
  blocks: jsonb().$type<Record<string, unknown>[]>().notNull().default([]),
  /** The page as the site's live version holds it, without blocks. What the `pages` feed serves. */
  liveItem: jsonb("live_item").$type<Record<string, unknown>>(),
  position: integer().notNull(),
  ...publication(),
  ...feedColumns(),
});

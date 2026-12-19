/**
 * The input and output of `insights.get`. Days are local days of one time zone (the
 * edition's the query names, else the current edition's), `from` and `to` both included. Every count is a sum over the range unless its name says otherwise.
 */
import {
  isoDate,
  PROMO_SLOTS,
  STAT_BROWSERS,
  STAT_DEVICES,
  STAT_OSES,
  uuid,
} from "@openodeon/schema";
import { z } from "zod";

export const INSIGHTS_SECTIONS = [
  "overview",
  "content",
  "partners",
  "promos",
  "push",
  "website",
] as const;
export type InsightsSection = (typeof INSIGHTS_SECTIONS)[number];

/** The longest range one read covers, in days. */
export const INSIGHTS_RANGE_MAX_DAYS = 366;

const dayNumber = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86_400_000;

export const insightsQuerySchema = z
  .object({
    event: uuid.describe("The event whose counters to read."),
    section: z
      .enum(INSIGHTS_SECTIONS)
      .describe(
        "`overview`, `content`, `partners`, `promos`, `push` or `website`: which part of the counters to read.",
      ),
    edition: uuid
      .optional()
      .describe(
        "Read days and hours in this edition's time zone. Without it, the current edition's (`UTC` before the event has one). `promos`: also lists only the promos with an entry in this edition.",
      ),
    from: isoDate.describe("The first day, in the time zone read (`YYYY-MM-DD`)."),
    to: isoDate.describe(
      `The last day, included. At most ${INSIGHTS_RANGE_MAX_DAYS} days after \`from\`.`,
    ),
    partner: uuid.optional().describe("`partners` only: read this partner alone."),
    promo: uuid.optional().describe("`promos` only: read this promo alone."),
  })
  .refine(
    (q) => {
      const n = dayNumber(q.to) - dayNumber(q.from);
      return n >= 0 && n < INSIGHTS_RANGE_MAX_DAYS;
    },
    { path: ["to"] },
  )
  .meta({ id: "InsightsQuery" });
export type InsightsQuery = z.infer<typeof insightsQuerySchema>;

const count = z.int().min(0);
/** A ratio, or null when its denominator is zero. */
const ratio = z.number().min(0).nullable();
const day = z.string().describe("A local day, `YYYY-MM-DD`.");
const hour = z.string().describe("A local hour, `YYYY-MM-DDTHH`.");
const title = z
  .string()
  .nullable()
  .describe("In the event's default locale, else the first locale that has one; null without.");
const valueCount = z.object({ value: z.string(), installs: count });

export const insightsOverviewSchema = z
  .object({
    installs: z
      .object({
        total: count.describe("Installs of the event now."),
        new: count.describe("Installs registered in the range."),
        notificationsEnabled: count.describe(
          "Installs now holding a push token with notifications allowed.",
        ),
        platforms: z.object({ ios: count, android: count }),
        versions: z.array(valueCount).describe("Installs now, by app version, most first."),
        locales: z
          .array(valueCount)
          .describe("Installs now, by the locale they report, most first."),
      })
      .describe("From the installs as they are now, counted or not."),
    reach: count.describe("Installs active for the first time in the range."),
    sessions: count,
    sessionSeconds: count,
    averageSessionSeconds: ratio.describe("`sessionSeconds` over `sessions`."),
    sessionsPerActiveInstall: ratio.describe(
      "`sessions` over the sum of each day's `activeInstalls`: sessions of an install in a day.",
    ),
    ticketClicks: count.describe("In the apps."),
    mapOpens: count.describe("In the apps."),
    notificationAsks: z
      .object({
        shown: count.describe("Times the sheet showed."),
        allowed: count.describe(
          'Times "Allow notifications" was tapped: the system\'s prompt or settings followed.',
        ),
        later: count.describe('Times "Not now" was tapped.'),
        allowedShare: ratio.describe("`allowed` over `shown`."),
      })
      .describe("The apps' own sheet that asks for notifications, in the range."),
    days: z
      .array(
        z.object({
          day,
          newInstalls: count,
          activeInstalls: count.describe("Installs with a session that day."),
          sessions: count,
          sessionSeconds: count,
        }),
      )
      .describe("Every day of the range, in order."),
    hours: z
      .array(z.object({ hour, sessions: count, sessionSeconds: count }))
      .describe("The hours of the range that have a session, in order: the hourly curve."),
  })
  .meta({ id: "InsightsOverview" });
export type InsightsOverview = z.infer<typeof insightsOverviewSchema>;

export const INSIGHTS_CONTENT_KINDS = [
  "session",
  "activity",
  "participant",
  "place",
  "article",
] as const;

export const insightsContentSchema = z
  .object({
    items: z
      .array(
        z.object({
          kind: z.enum(INSIGHTS_CONTENT_KINDS),
          id: uuid,
          title,
          views: count.describe("`appViews` and `webViews`."),
          appViews: count,
          webViews: count,
          favorites: count.describe("Installs whose favorite of the item is on now."),
        }),
      )
      .describe(
        "Sessions, activities, participants, places and articles of the event with a view in the range or a favorite, most viewed first.",
      ),
    screens: z
      .array(z.object({ id: z.string(), title, views: count }))
      .describe("Screens of the app document viewed in the range, most viewed first."),
    pages: z
      .array(z.object({ id: uuid, title, views: count }))
      .describe("Website pages viewed in the range, most viewed first."),
    favoriteDays: z
      .array(z.object({ day, favorites: count }))
      .describe(
        "Every day of the range, in order, with the favorites that are on now and were last turned on that day, by the phone's clock. A favorite turned off since is not counted, and one turned off and on again counts on its last day.",
      ),
  })
  .meta({ id: "InsightsContent" });
export type InsightsContent = z.infer<typeof insightsContentSchema>;

export const insightsPartnerCountsSchema = z
  .object({
    impressions: count,
    views: count.describe("Views of the partner's page."),
    clicks: count,
    clickRate: ratio.describe("`clicks` over `impressions`."),
    reach: count
      .nullable()
      .describe(
        "Installs that saw the logo for the first time in the period: over the range, its reach. Null on the website, which has no reach across days.",
      ),
  })
  .meta({ id: "InsightsPartnerCounts" });
export type InsightsPartnerCounts = z.infer<typeof insightsPartnerCountsSchema>;

export const insightsPromoCountsSchema = z
  .object({
    impressions: count,
    clicks: count,
    clickRate: ratio.describe("`clicks` over `impressions`."),
  })
  .meta({ id: "InsightsPromoCounts" });
export type InsightsPromoCounts = z.infer<typeof insightsPromoCountsSchema>;

/** A promo's numbers: in total and per surface, from its `promo` counters. */
const promoLine = {
  id: uuid,
  name: z.string().describe("The staff's name of the promo."),
  total: insightsPromoCountsSchema.describe("Both surfaces."),
  app: insightsPromoCountsSchema,
  web: insightsPromoCountsSchema,
};

export const insightsPartnersSchema = z
  .object({
    partners: z
      .array(
        z.object({
          id: uuid,
          name: title,
          total: insightsPartnerCountsSchema.describe("Both surfaces; `reach` is the apps'."),
          app: insightsPartnerCountsSchema,
          web: insightsPartnerCountsSchema,
          days: z
            .array(
              z.object({
                day,
                app: insightsPartnerCountsSchema,
                web: insightsPartnerCountsSchema,
              }),
            )
            .describe("Every day of the range, in order."),
          promos: z
            .array(z.object(promoLine))
            .describe(
              "The live promos that name the partner, each on its own line beside the logo's numbers, most impressions first.",
            ),
        }),
      )
      .describe("The event's partners (or the one asked for), most impressions first."),
  })
  .meta({ id: "InsightsPartners" });
export type InsightsPartners = z.infer<typeof insightsPartnersSchema>;

export const insightsPromosSchema = z
  .object({
    promos: z
      .array(
        z.object({
          ...promoLine,
          partnerId: uuid.nullable().describe("The partner the promo names."),
          slots: z
            .array(
              z.object({
                slot: z.enum(PROMO_SLOTS),
                total: insightsPromoCountsSchema,
                app: insightsPromoCountsSchema,
                web: insightsPromoCountsSchema,
              }),
            )
            .describe(
              "The slots it was seen or tapped in, from its `promo_slot` counters, most impressions first.",
            ),
          days: z
            .array(z.object({ day, total: insightsPromoCountsSchema }))
            .describe("Every day of the range, in order."),
        }),
      )
      .describe(
        "The event's live promos (with `edition`, those with an entry in it; or the one asked for), most impressions first.",
      ),
  })
  .meta({ id: "InsightsPromos" });
export type InsightsPromos = z.infer<typeof insightsPromosSchema>;

export const insightsPushSchema = z
  .object({
    installs: count.describe("Installs of the event now."),
    notificationsEnabled: count.describe(
      "Installs now holding a push token with notifications allowed.",
    ),
    notificationsShare: ratio.describe("`notificationsEnabled` over `installs`."),
    notifications: z
      .array(
        z.object({
          id: uuid,
          title,
          state: z.enum(["sending", "sent", "failed"]),
          startedAt: z.string().describe("When sending started, UTC."),
          recipients: count.describe("Installs it was delivered to."),
          opens: count.describe("Opens in the range."),
          openedInstalls: count.describe("Installs that opened it, in the range."),
          openRate: ratio.describe("`openedInstalls` over `recipients`."),
          sessionsHourBefore: count.describe("App sessions of the local hour before the send's."),
          sessionsHourOf: count.describe("App sessions of the local hour the send started in."),
          sessionsHourAfter: count.describe("App sessions of the local hour after the send's."),
        }),
      )
      .describe("Notifications whose sending started in the range, newest first."),
  })
  .meta({ id: "InsightsPush" });
export type InsightsPush = z.infer<typeof insightsPushSchema>;

export const insightsWebsiteSchema = z
  .object({
    pageViews: count,
    visitors: count.describe(
      "The sum of each day's visitors: someone who came on two days counts twice.",
    ),
    ticketClicks: count,
    mapOpens: count,
    days: z
      .array(
        z.object({ day, pageViews: count, visitors: count, ticketClicks: count, mapOpens: count }),
      )
      .describe("Every day of the range, in order."),
    referrers: z
      .array(
        z.object({
          kind: z.enum(["host", "utm"]),
          value: z
            .string()
            .describe("The referring host or the `utm_source`; `other` for the rest."),
          visits: count,
        }),
      )
      .describe("Most visits first."),
    paths: z
      .array(
        z.object({
          path: z
            .string()
            .describe(
              "The URL path as the site served it, percent-encoded, locale prefix included, without query or fragment; `other` for the paths past the day's cap.",
            ),
          title: title.describe(
            "The page or the detail page's entity the path leads to now, in the path's locale; null when it leads to neither.",
          ),
          views: count,
        }),
      )
      .describe("Page views by URL path, most first."),
    locales: z
      .array(z.object({ locale: z.string(), views: count }))
      .describe("Page views by the page's locale, most first."),
    countries: z
      .array(
        z.object({
          code: z
            .string()
            .describe(
              "ISO 3166-1 alpha-2, from the visitor's address; `ZZ` when the address names none.",
            ),
          visitors: count,
        }),
      )
      .describe(
        "Daily visitors by country, most first. Empty when the install has no country database. Each day's add up to that day's visitors.",
      ),
    devices: z
      .array(z.object({ value: z.enum(STAT_DEVICES), visitors: count }))
      .describe("Daily visitors by device class, most first."),
    browsers: z
      .array(z.object({ value: z.enum(STAT_BROWSERS), visitors: count }))
      .describe("Daily visitors by browser family, most first."),
    operatingSystems: z
      .array(z.object({ value: z.enum(STAT_OSES), visitors: count }))
      .describe("Daily visitors by operating system family, most first."),
  })
  .meta({ id: "InsightsWebsite" });
export type InsightsWebsite = z.infer<typeof insightsWebsiteSchema>;

export const insightsSchema = z
  .object({
    event: uuid,
    section: z.enum(INSIGHTS_SECTIONS),
    from: day,
    to: day,
    timeZone: z
      .string()
      .describe(
        "The time zone days and hours are in: the edition's the query named, else the event's current edition's, `UTC` before it has one.",
      ),
    overview: insightsOverviewSchema.optional(),
    content: insightsContentSchema.optional(),
    partners: insightsPartnersSchema.optional(),
    promos: insightsPromosSchema.optional(),
    push: insightsPushSchema.optional(),
    website: insightsWebsiteSchema.optional(),
  })
  .describe("The section asked for is the one present.")
  .meta({ id: "Insights" });
export type Insights = z.infer<typeof insightsSchema>;

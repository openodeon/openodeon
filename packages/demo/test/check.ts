// What every built event must be: each body the seeder would send is a
// valid create body, and each reference names something written before it.
import { resourceOperations } from "@openodeon/core";
import { expect } from "vitest";
import type { Built } from "../src/build.ts";

const createSchema = (resource: string) =>
  resourceOperations()
    .find((r) => r.name === resource)!
    .operations.find((o) => o.name === "create")!.input;

const REFS = [
  "parentId",
  "placeId",
  "categoryId",
  "memberOfId",
  "participantId",
  "partnerId",
  "imageId",
  "logoId",
  "coverId",
  "floorPlanId",
  "collectionId",
  "activityTypeId",
  "activityId",
  "editionId",
  "eventId",
  "mapId",
  "currentEditionId",
  "promoId",
  "iconId",
  "splashId",
  "seoImageId",
];

export function check(b: Built) {
  const ids = new Set<string>(b.media.map((m) => m.id));
  const written = new Map<string, string>();
  for (const step of b.steps) {
    for (const doc of step.docs) {
      // As the seed posts it: a doc's `eventId` is `?event=`, the MCP input's `event`.
      const { eventId, ...body } = doc;
      const parsed = createSchema(step.resource).safeParse(
        eventId === undefined || step.resource === "events" ? doc : { ...body, event: eventId },
      );
      expect(
        parsed.success,
        `${b.key} ${step.resource} ${JSON.stringify(doc)}: ${parsed.error?.message}`,
      ).toBe(true);
      // Written in order: what a body refers to was written before it.
      const refs = [
        ...REFS.map((k) => doc[k]),
        ...((doc.tagIds as string[] | undefined) ?? []),
        ...((doc.activityIds as string[] | undefined) ?? []),
        ...((doc.participants as { participantId: string }[] | undefined) ?? []).map(
          (p) => p.participantId,
        ),
        (doc.target as { id: string } | undefined)?.id,
        ...((doc.overlays as { imageId: string }[] | undefined) ?? []).map((o) => o.imageId),
        // A promo's form, per locale, and the form of a page's block.
        ...Object.values((doc.link as Record<string, { formId?: string }> | undefined) ?? {}).map(
          (l) => l.formId,
        ),
        ...((doc.blocks as { props: { formId?: string } }[] | undefined) ?? []).map(
          (x) => x.props.formId,
        ),
      ].filter((v): v is string => typeof v === "string");
      for (const ref of refs)
        expect(ids.has(ref), `${b.key} ${step.resource} ${doc.id}: ${ref}`).toBe(true);
      // An item is written twice only by its own resource: an event pinned to an edition made
      // after it, pages written before the blocks that link them.
      expect(
        ids.has(doc.id) && written.get(doc.id) !== step.resource,
        `${b.key} ${step.resource}: id ${doc.id} twice`,
      ).toBe(false);
    }
    for (const doc of step.docs) {
      ids.add(doc.id);
      written.set(doc.id, step.resource);
    }
  }
}

/** The site document names pages that are written and published. */
export function checkSite(b: Built) {
  const published = new Set(
    b.steps
      .filter((s) => s.resource === "pages")
      .flatMap((s) => s.docs)
      .filter((p) => p.status === "published")
      .map((p) => p.id),
  );
  const site = b.site as {
    homePageId: string;
    navigation: { link?: { pageId?: string }; children?: { link?: { pageId?: string } }[] }[];
    footer: { links: { link?: { pageId?: string } }[] };
    detailPages: { collections?: Record<string, string> } & Record<string, unknown>;
  };
  const { collections = {}, ...kinds } = site.detailPages;
  // Each collection shown on a page has its items' pages, under a published page.
  const shown = b.steps
    .filter((s) => s.resource === "collections")
    .flatMap((s) => s.docs)
    .map((c) => c.key);
  const blocks = b.steps
    .filter((s) => s.resource === "pages")
    .flatMap((s) => s.docs)
    .flatMap(
      (p) => (p.blocks as { type: string; props: { query?: { collection?: string } } }[]) ?? [],
    )
    .filter((x) => x.type === "collection@1")
    .map((x) => x.props.query?.collection);
  expect(Object.keys(collections).sort(), b.key).toEqual([...new Set(blocks)].sort());
  for (const key of Object.keys(collections)) expect(shown, b.key).toContain(key);
  const named = [
    site.homePageId,
    // The menu's and the footer's links to pages; a link elsewhere names no page.
    ...site.navigation.flatMap((n) => [
      n.link?.pageId,
      ...(n.children ?? []).map((c) => c.link?.pageId),
    ]),
    ...site.footer.links.map((l) => l.link?.pageId),
    ...(Object.values(kinds) as string[]),
    ...Object.values(collections),
  ];
  for (const pageId of named.filter((p) => p !== undefined))
    expect(published.has(pageId), `${b.key} site: ${pageId}`).toBe(true);
  // A page apiece: the site document refuses two types under one page.
  const parents = [...Object.values(kinds), ...Object.values(collections)];
  expect(new Set(parents).size, b.key).toBe(parents.length);
}

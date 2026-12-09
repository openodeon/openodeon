/**
 * Writes the schema's fixtures of every app-surface block, as stored (translatable props still
 * `{ locale: value }`), with each type's translatable paths, and what a fixture marked `venue`
 * renders with besides the edition's feeds (the venue's shows as the English sessions feed serves
 * them, and the seasons as the English snapshot lists them), for the golden tests:
 *
 *   node apps/ios/scripts/block-fixtures.ts           write OpenodeonSnapshotTests/Resources/block-fixtures.json
 *   node apps/ios/scripts/block-fixtures.ts --check   fail when that file is out of date
 *
 * The tests flatten them to each locale they render.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  blockRegistry,
  fixtureActivities,
  fixtureParticipants,
  fixtureSeasons,
  fixtureVenueSessions,
  presentSession,
  Session,
  translatablePaths,
} from "../../../packages/schema/src/index.ts";

const out = join(
  import.meta.dirname,
  "..",
  "OpenodeonSnapshotTests",
  "Resources",
  "block-fixtures.json",
);
/** App-surface types the app does not draw yet, as `ClientInfo.notRendered` lists them. */
const NOT_RENDERED = new Set<string>([]);
const types = blockRegistry
  .all()
  .filter((d) => d.surfaces.includes("app") && !NOT_RENDERED.has(d.type))
  .map((d) => ({
    type: d.type,
    translatable: [...d.translatable],
    fixtures: d.fixtures.map((f) => ({
      name: f.name,
      block: f.block,
      ...(f.venue ? { venue: true } : {}),
    })),
  }));

/** The English value of a translatable map, else the French. */
const en = (map: Record<string, unknown> | undefined) => map?.en ?? map?.fr;
const participants = new Map(
  fixtureParticipants.map((p) => [p.id, { name: en(p.name) as string, imageId: p.imageId }]),
);
const activities = new Map(
  fixtureActivities.map((a) => [a.id, { title: en(a.title) as string, imageId: a.imageId }]),
);
const venue = {
  sessions: fixtureVenueSessions.map((s) => {
    const out: Record<string, unknown> = { ...s, updatedAt: "2027-07-01T00:00:00Z" };
    for (const path of translatablePaths(Session.schema)) {
      const value = en(out[path] as Record<string, unknown> | undefined);
      if (value === undefined) delete out[path];
      else out[path] = value;
    }
    // The title and picture the server derives from what is on.
    const { title, imageId } = presentSession(
      {
        label: out.label as string | undefined,
        activities: (s.activityIds ?? []).flatMap((id) => activities.get(id) ?? []),
        participants: (s.participants ?? []).flatMap((sp) => {
          const p = participants.get(sp.participantId);
          return p ? [{ ...p, billing: sp.billing }] : [];
        }),
      },
      "en",
    );
    out.title = title;
    if (imageId !== undefined) out.imageId = imageId;
    return out;
  }),
  seasons: Object.fromEntries(
    fixtureSeasons.map((s) => [s.id, { name: en(s.name), startsOn: s.startsOn, endsOn: s.endsOn }]),
  ),
};
const json = `${JSON.stringify({ types, venue }, null, 2)}\n`;

if (process.argv.includes("--check")) {
  let current = "";
  try {
    current = readFileSync(out, "utf8");
  } catch {
    // Missing counts as out of date.
  }
  if (current !== json) {
    process.stderr.write(
      `block-fixtures: ${out} is out of date; run node apps/ios/scripts/block-fixtures.ts\n`,
    );
    process.exit(1);
  }
} else {
  writeFileSync(out, json);
}

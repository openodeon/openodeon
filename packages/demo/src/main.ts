/* oxlint-disable no-console -- CLI output */
/**
 * Starts the demo install, seeds it and keeps it running until Ctrl-C:
 *
 *   pnpm demo                  # start, seed every festival of src/datasets/, print where to go
 *   pnpm demo --festival <slug>,<slug>   # only these festivals, in this order (or --festival repeated)
 *   pnpm demo --when live      # today is the second day of every festival
 *   pnpm demo --when past      # every festival ended a week ago (default: upcoming, in two weeks)
 *   pnpm demo --scale large    # also an event of 750 sessions, 750 participants and 120 activities
 *   pnpm demo --reset          # throw the install away first
 *   pnpm demo --portless       # names instead of ports, through portless (or ODEON_DEMO_PORTLESS=1)
 *   pnpm demo --lan            # links a phone on this network can open
 *   pnpm demo --mail           # the install's mail goes to a local inbox (or ODEON_DEMO_MAIL=1)
 *   pnpm demo --scratch        # a second install beside the first, on free ports, removed when it stops
 *
 * Needs Docker and a built checkout (`pnpm build`). See packages/demo/README.md.
 */
import { parseArgs } from "node:util";
import { build } from "./build.ts";
import { DATASETS } from "./datasets/index.ts";
import { scratchEnv } from "./scratch.ts";
import type { When } from "./time.ts";

const { values } = parseArgs({
  options: {
    festival: { type: "string", multiple: true },
    when: { type: "string", default: "upcoming" },
    scale: { type: "string", default: "normal" },
    reset: { type: "boolean", default: false },
    portless: { type: "boolean", default: process.env.ODEON_DEMO_PORTLESS === "1" },
    lan: { type: "boolean", default: false },
    mail: { type: "boolean", default: process.env.ODEON_DEMO_MAIL === "1" },
    scratch: { type: "boolean", default: false },
  },
});
const all = Object.keys(DATASETS);
// `--festival a,b` and `--festival a --festival b` are the same: each festival once, in that order.
const named = [...new Set((values.festival ?? []).flatMap((v) => v.split(",")))];
const unknown = named.filter((slug) => !all.includes(slug));
if (
  !["upcoming", "live", "past"].includes(values.when) ||
  unknown.length ||
  !["normal", "large"].includes(values.scale)
) {
  if (unknown.length)
    console.error(`demo: no festival ${unknown.join(", ")}; there are ${all.join(", ")}`);
  console.error(
    "usage: pnpm demo [--festival <slug,...>] [--when upcoming|live|past] [--scale normal|large] [--reset] [--portless] [--lan] [--mail] [--scratch]",
  );
  process.exit(2);
}
const when = values.when as When;

// `stack.ts` reads where the install is from the environment as it loads, so a scratch install
// names its own directory, container, volume and ports before that module is imported.
if (values.scratch) Object.assign(process.env, await scratchEnv());
const { runDemo } = await import("./run.ts");

await runDemo({
  sources: (named.length ? named : all).map((slug) => ({
    slug,
    build: () => build(DATASETS[slug]!(), when),
  })),
  when,
  large: values.scale === "large",
  reset: values.reset,
  portless: values.portless,
  lan: values.lan,
  mail: values.mail,
  scratch: values.scratch,
});

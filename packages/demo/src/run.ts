/* oxlint-disable no-console -- CLI output */
/**
 * Starts the demo install, seeds the events it is given and keeps it running until Ctrl-C.
 * `main.ts` gives it the festivals of `datasets/`; another package can give it events of its own
 * (`Source`), built into what the seed writes (`Built`).
 */
import { rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Api } from "./api.ts";
import { seed, type Source } from "./seed.ts";
import { ORG_SLUG, PEOPLE, reset, startStack } from "./stack.ts";
import type { When } from "./time.ts";

export interface DemoOptions {
  /** The events to seed, in order: each gets its website on the port after the one before. */
  sources: Source[];
  /** When the generated event (`large`) is. */
  when: When;
  /** Also the generated event. */
  large: boolean;
  /** Throw the install away first. */
  reset: boolean;
  /** Names instead of ports, through portless. */
  portless: boolean;
  /** Links a phone on this network can open. */
  lan: boolean;
  /** Send the install's mail to the local inbox (`inbox.ts`) instead of sending none. */
  mail?: boolean;
  /** Remove the install when it stops: `--scratch`, an install of its own beside the first. */
  scratch?: boolean;
}

/** How a script calls the management API of the install at `baseUrl` (`src/call.ts`). */
function apiHint(baseUrl: string): string {
  const port = new URL(baseUrl).port;
  return `pnpm demo:api${port === "3000" ? "" : ` --port ${port}`} GET /v1/events   (signs in by itself)`;
}

export async function runDemo(o: DemoOptions): Promise<void> {
  const log = (s: string) => console.error(`demo: ${s}`);

  if (o.reset) {
    log("removing the previous install");
    reset();
  }

  const stack = await startStack(log, {
    portless: o.portless,
    lan: o.lan,
    mail: o.mail ?? false,
  }).catch((e: Error) => {
    console.error(`demo: ${e.message}`);
    // What a scratch install had started before it failed: its container, volume and directory.
    if (o.scratch) reset();
    process.exit(1);
  });
  let stopping = false;
  // Written once the install is seeded and removed when it stops, so a tool that drives the operator
  // API (an operator console, a script) knows where the install is and when it is ready.
  const readyFile = join(dirname(stack.logFile), "operator.json");
  rmSync(readyFile, { force: true });
  const stop = async (code: number) => {
    if (stopping) return;
    stopping = true;
    rmSync(readyFile, { force: true });
    log(
      o.scratch
        ? "stopping and removing the install"
        : "stopping (the data is kept; --reset removes it)",
    );
    await stack.stop();
    if (o.scratch) reset();
    process.exit(code);
  };
  for (const s of ["SIGINT", "SIGTERM"] as const) process.once(s, () => void stop(0));

  try {
    const owner = PEOPLE[0]!.email;
    const api = new Api(stack.baseUrl, stack.baseUrl, "demo/1.0 (proto 1)");
    await api.signIn(owner, ORG_SLUG, () => stack.code(owner));
    const started = Date.now();
    const events = await seed(api, {
      sources: o.sources,
      when: o.when,
      large: o.large,
      log,
      sql: (text) => stack.sql(text),
    });
    const sites = await stack.startSites(events.map((e) => e.slug));

    const lines = [
      "",
      `Seeded in ${((Date.now() - started) / 1000).toFixed(1)} s.`,
      "",
      `  Admin   ${stack.adminUrl}/admin/`,
      ...(stack.publicUrl === stack.adminUrl
        ? []
        : [
            `  Links   ${stack.publicUrl}   app and website preview links, for a phone on this network`,
          ]),
      ...events.map((e, i) => {
        const n = e.counts;
        return `  Site    ${sites[i]}   ${e.slug}, ${e.startsOn} to ${e.endsOn}: ${n.sessions ?? 0} sessions, ${n.participants ?? 0} participants, ${n.activities ?? 0} activities, ${n.places ?? 0} places`;
      }),
      "",
      "  Sign in to the admin with an email code, as any of:",
      ...PEOPLE.map((p) => `    ${p.email.padEnd(24)} ${p.role}`),
      "  The code is printed here when you ask for one.",
      ...(stack.inbox
        ? [`  Inbox          ${stack.inbox.url}   every mail the install sends`]
        : []),
      "",
      `  Operator API   ${stack.baseUrl}/v1/instance   Authorization: Bearer ${stack.operatorToken}`,
      "",
      `  Server log: ${stack.logFile}`,
      `  Management API: ${apiHint(stack.baseUrl)}`,
      o.scratch
        ? "  Ctrl-C (or SIGTERM) stops the install and removes it."
        : "  Ctrl-C stops the install and keeps its data.",
      "",
    ];
    writeFileSync(
      readyFile,
      JSON.stringify({ url: stack.baseUrl, publicUrl: stack.adminUrl, token: stack.operatorToken }),
      { mode: 0o600 },
    );
    console.log(lines.join("\n"));
    stack.onCode((email, code) => console.log(`sign-in code for ${email}: ${code}`));
  } catch (e) {
    // A failed request names its cause (a refused or reset connection) only there.
    const cause = (e as Error).cause as Error | undefined;
    console.error((e as Error).message + (cause ? `: ${cause.message}` : ""));
    await stop(1);
  }
}

import type { FullConfig } from "@playwright/test";
import { startStacks } from "./stack.ts";

/**
 * Starts the local installs (stack.ts), one for each worker and one for the chain, unless
 * ADMIN_E2E_BASE_URL points at an install already running, and hands their addresses to the
 * tests through the environment.
 */
export default async function globalSetup(config: FullConfig) {
  if (process.env.ADMIN_E2E_BASE_URL) return;
  const { stacks, stop } = await startStacks(config.workers + 1);
  process.env.ADMIN_E2E_STACKS = JSON.stringify(
    stacks.map(({ baseUrl, logFile }) => ({ baseUrl, logFile })),
  );
  process.env.ADMIN_E2E_EMAIL = stacks[0]!.ownerEmail;
  process.env.ADMIN_E2E_ORG = stacks[0]!.orgSlug;
  process.env.ADMIN_E2E_ORG_NAME = stacks[0]!.orgName;
  return stop;
}

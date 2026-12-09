import type { FullConfig } from "@playwright/test";
import { startStack } from "./stack.ts";

/**
 * Starts the local install (stack.ts) unless ADMIN_E2E_BASE_URL points at one already running, and
 * hands its address to the tests through the environment.
 */
export default async function globalSetup(_config: FullConfig) {
  if (process.env.ADMIN_E2E_BASE_URL) return;
  const stack = await startStack();
  process.env.ADMIN_E2E_BASE_URL = stack.baseUrl;
  process.env.ADMIN_E2E_LOG_FILE = stack.logFile;
  process.env.ADMIN_E2E_EMAIL = stack.ownerEmail;
  process.env.ADMIN_E2E_ORG = stack.orgSlug;
  process.env.ADMIN_E2E_ORG_NAME = stack.orgName;
  return async () => stack.stop();
}

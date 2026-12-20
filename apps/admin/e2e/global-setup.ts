import { startStack } from "./stack.ts";

/**
 * Starts the run's install (stack.ts) and hands its address to the tests through the
 * environment, unless ADMIN_E2E_BASE_URL already points at an install that is running.
 */
export default async function globalSetup() {
  if (process.env.ADMIN_E2E_BASE_URL) return;
  const stack = await startStack();
  process.env.ADMIN_E2E_BASE_URL = stack.baseUrl;
  process.env.ADMIN_E2E_LOG_FILE = stack.logFile;
  process.env.ADMIN_E2E_EMAIL = stack.ownerEmail;
  process.env.ADMIN_E2E_ORG = stack.orgSlug;
  return stack.stop;
}

// Starts the end-to-end install and keeps it up, for trying the admin by hand:
//   node apps/admin/e2e/dev-stack.ts
// Sign in as owner@e2e.test; the code is in the printed log file.
import { startStack } from "./stack.ts";

const stack = await startStack();
process.stdout.write(
  `${JSON.stringify({ baseUrl: `${stack.baseUrl}/admin/`, email: stack.ownerEmail, log: stack.logFile })}\n`,
);
for (const s of ["SIGINT", "SIGTERM"] as const) {
  process.once(s, () => void stack.stop().then(() => process.exit(0)));
}
setInterval(() => {}, 1 << 30);

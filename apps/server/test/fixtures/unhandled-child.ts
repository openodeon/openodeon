// Child process of pooler.test.ts: a rejection nobody handles, then a line that only a process
// still running prints.
import { createLogger } from "../../src/log.ts";
import { logUnhandledRejections } from "../../src/unhandled.ts";

logUnhandledRejections(createLogger());
void Promise.reject(
  Object.assign(new Error("remaining connection slots are reserved"), { code: "53300" }),
);
setTimeout(() => process.stdout.write(JSON.stringify({ event: "test.still_running" }) + "\n"), 200);

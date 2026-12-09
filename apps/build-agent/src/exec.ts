/** Runs a command, streaming its output line by line, and lets a cancelled job stop it. */
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

export interface RunOptions {
  cwd?: string;
  env?: Record<string, string | undefined>;
  /** Each line the command prints, stdout and stderr. */
  onLine?: (line: string) => void;
  signal?: AbortSignal;
}

export type Runner = (cmd: string, args: string[], opts?: RunOptions) => Promise<number>;

export const run: Runner = (cmd, args, opts = {}) =>
  new Promise((resolveExit, reject) => {
    const child = spawn(cmd, args, {
      cwd: opts.cwd,
      env: opts.env as NodeJS.ProcessEnv | undefined,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const abort = () => child.kill("SIGTERM");
    opts.signal?.addEventListener("abort", abort, { once: true });
    for (const stream of [child.stdout, child.stderr]) {
      createInterface({ input: stream }).on("line", (l) => opts.onLine?.(l));
    }
    child.on("error", reject);
    child.on("close", (code) => {
      opts.signal?.removeEventListener("abort", abort);
      resolveExit(code ?? 1);
    });
  });

/** A command's whole output, for version checks. */
export async function output(runner: Runner, cmd: string, args: string[]): Promise<string> {
  const lines: string[] = [];
  const code = await runner(cmd, args, { onLine: (l) => lines.push(l) });
  if (code !== 0) throw new Error(`${cmd} exited with ${code}`);
  return lines.join("\n");
}

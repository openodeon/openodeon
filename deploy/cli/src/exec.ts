import { spawn } from "node:child_process";
import { createReadStream, createWriteStream } from "node:fs";
import { finished } from "node:stream/promises";
import { CliError } from "./errors.ts";

export interface RunOptions {
  /** Text written to stdin, or `{ file }` to stream a file into stdin. */
  input?: string | { file: string };
  /** Stream stdout into this file instead of capturing it. */
  stdoutFile?: string;
  /** Extra environment variables, on top of this process's environment. */
  env?: Record<string, string>;
  /** Drop inherited variables this returns true for (before `env` is applied). */
  dropEnv?: (key: string) => boolean;
  cwd?: string;
}

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Runs a command and waits for it. Never throws on a non-zero exit: see `runOk`. */
export async function run(cmd: string, args: string[], o: RunOptions = {}): Promise<RunResult> {
  const child = spawn(cmd, args, {
    cwd: o.cwd,
    env: {
      ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !o.dropEnv?.(k))),
      ...o.env,
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  const spawned = new Promise<void>((resolve, reject) => {
    child.once("spawn", resolve);
    child.once("error", (err) =>
      reject(new CliError("command_not_found", `${cmd}: ${err.message}`)),
    );
  });
  let stdout = "";
  let stderr = "";
  const out = o.stdoutFile ? createWriteStream(o.stdoutFile) : null;
  if (out) child.stdout.pipe(out);
  else child.stdout.on("data", (d: Buffer) => (stdout += d.toString("utf8")));
  child.stderr.on("data", (d: Buffer) => (stderr += d.toString("utf8")));
  const exited = new Promise<number>((resolve) => child.once("close", (c) => resolve(c ?? 1)));
  await spawned;
  if (o.input === undefined) child.stdin.end();
  else if (typeof o.input === "string") child.stdin.end(o.input);
  else createReadStream(o.input.file).pipe(child.stdin);
  // A command that exits before reading all of stdin closes the pipe; its exit code says why.
  child.stdin.on("error", () => {});
  const code = await exited;
  if (out) await finished(out);
  return { code, stdout, stderr };
}

/** Like `run`, but throws a CliError with the end of stderr when the command fails. */
export async function runOk(cmd: string, args: string[], o: RunOptions = {}): Promise<RunResult> {
  const r = await run(cmd, args, o);
  if (r.code !== 0) {
    const tail = r.stderr.trim().split("\n").slice(-15).join("\n");
    const shown = [cmd, ...args.slice(0, 8)].join(" ").slice(0, 200);
    throw new CliError("command_failed", `${shown} exited ${r.code}\n${tail}`);
  }
  return r;
}

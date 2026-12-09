/** Progress for the operator. Always on stderr, so `--json` output on stdout stays parseable. */
export function progress(message: string): void {
  process.stderr.write(`odeon: ${message}\n`);
}

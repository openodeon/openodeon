/** An expected failure: printed as `error: <message>` (or as JSON with `--json`), exit code 1. */
export class CliError extends Error {
  readonly code: string;
  readonly details: unknown;
  constructor(code: string, message: string, details?: unknown) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

/** Bad flags or arguments. Exit code 2. */
export class UsageError extends CliError {
  constructor(message: string) {
    super("usage", message);
  }
}

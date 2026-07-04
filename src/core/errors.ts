/**
 * Every user-facing failure is a McpediaError with an actionable hint.
 * The CLI top-level catch prints `message` + `hint` and exits with `exitCode`.
 */
export class McpediaError extends Error {
  readonly hint?: string;
  readonly exitCode: number;

  constructor(message: string, opts: { hint?: string; exitCode?: number; cause?: unknown } = {}) {
    super(message, { cause: opts.cause });
    this.name = "McpediaError";
    this.hint = opts.hint;
    this.exitCode = opts.exitCode ?? 1;
  }
}

export function isMcpediaError(e: unknown): e is McpediaError {
  return e instanceof McpediaError;
}

/** Wrap an unknown thrown value into an Error for consistent handling. */
export function toError(e: unknown): Error {
  return e instanceof Error ? e : new Error(String(e));
}

export interface CliError {
  code: string;
  message: string;
  details?: unknown;
}

export class DeskError extends Error {
  readonly code: string;
  readonly details?: unknown;

  constructor(code: string, message: string, details?: unknown) {
    super(message);
    this.name = "DeskError";
    this.code = code;
    this.details = details;
  }
}

export function formatResult(ok: boolean, payload: unknown, compact = false): string {
  const body = ok ? { ok: true, data: payload } : { ok: false, error: payload };
  return compact ? JSON.stringify(body) : JSON.stringify(body, null, 2);
}

export function printOk(data: unknown, compact = false): void {
  process.stdout.write(formatResult(true, data, compact) + "\n");
}

export function printError(err: unknown, compact = false): void {
  const payload: CliError =
    err instanceof DeskError
      ? { code: err.code, message: err.message, ...(err.details !== undefined ? { details: err.details } : {}) }
      : { code: "UNEXPECTED_ERROR", message: err instanceof Error ? err.message : String(err) };
  process.stdout.write(formatResult(false, payload, compact) + "\n");
}

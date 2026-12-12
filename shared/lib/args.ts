export interface ParsedCliArgs {
  positionals: string[];
  flags: Record<string, string | boolean>;
  str(name: string): string | undefined;
  num(name: string): number | undefined;
  int(name: string): number | undefined;
  bool(name: string): boolean;
  has(name: string): boolean;
}

const KNOWN_BOOL_FLAGS = new Set([
  "help",
  "h",
  "compact",
  "all",
  "force",
  "prompt",
  "interactive",
  "whole-app",
  "stdin",
  "focus",
  "background",
  "native-res",
  "headless",
  "fallback-click",
  "restore-clipboard",
  "no-restore-clipboard",
  "full-page",
  "raw",
  "no-links",
  "no-pty",
  "no-enter",
  "exit",
  "all-sessions",
]);

export function parseCliArgs(argv: string[]): ParsedCliArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};

  let i = 0;
  let stopFlags = false;
  while (i < argv.length) {
    const token = argv[i];
    if (!stopFlags && token === "--") {
      stopFlags = true;
      i += 1;
      continue;
    }
    if (!stopFlags && token.startsWith("--")) {
      const body = token.slice(2);
      const eq = body.indexOf("=");
      if (eq !== -1) {
        flags[body.slice(0, eq)] = body.slice(eq + 1);
        i += 1;
      } else if (KNOWN_BOOL_FLAGS.has(body)) {
        flags[body] = true;
        i += 1;
      } else if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) {
        flags[body] = argv[i + 1];
        i += 2;
      } else {
        flags[body] = true;
        i += 1;
      }
      continue;
    }
    if (!stopFlags && token === "-h") {
      flags["help"] = true;
      i += 1;
      continue;
    }
    positionals.push(token);
    i += 1;
  }

  return {
    positionals,
    flags,
    str(name: string): string | undefined {
      const v = flags[name];
      return typeof v === "string" ? v : undefined;
    },
    num(name: string): number | undefined {
      const v = flags[name];
      if (typeof v !== "string") return undefined;
      const n = Number(v);
      return Number.isFinite(n) ? n : undefined;
    },
    int(name: string): number | undefined {
      const v = flags[name];
      if (typeof v !== "string") return undefined;
      const n = Number.parseInt(v, 10);
      return Number.isFinite(n) ? n : undefined;
    },
    bool(name: string): boolean {
      const v = flags[name];
      if (typeof v === "boolean") return v;
      if (typeof v === "string") return v === "true" || v === "1" || v === "yes";
      return false;
    },
    has(name: string): boolean {
      return Object.prototype.hasOwnProperty.call(flags, name);
    },
  };
}

export async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

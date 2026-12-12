import { spawn } from "node:child_process";
import { DeskError } from "./output.ts";

export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface ExecOptions {
  stdin?: string;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
}

export function execCmd(command: string, args: string[], opts: ExecOptions = {}): Promise<ExecResult> {
  const timeoutMs = opts.timeoutMs ?? 30_000;
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ["pipe", "pipe", "pipe"],
      env: opts.env ?? process.env,
    });

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let timedOut = false;

    const timer =
      timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            child.kill("SIGKILL");
          }, timeoutMs)
        : null;

    child.stdout.on("data", (d: Buffer) => stdoutChunks.push(d));
    child.stderr.on("data", (d: Buffer) => stderrChunks.push(d));

    child.on("error", (err) => {
      if (timer) clearTimeout(timer);
      reject(new DeskError("EXEC_ERROR", `Failed to run ${command}: ${err.message}`));
    });

    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      const stdout = Buffer.concat(stdoutChunks).toString("utf8");
      const stderr = Buffer.concat(stderrChunks).toString("utf8");
      if (timedOut) {
        reject(new DeskError("TIMEOUT", `Command timed out after ${timeoutMs}ms: ${command}`, { stderr }));
        return;
      }
      resolve({ code: code ?? 1, stdout, stderr });
    });

    if (opts.stdin !== undefined) {
      child.stdin.write(opts.stdin);
    }
    child.stdin.end();
  });
}

export async function runOsascript(
  script: string,
  language: "AppleScript" | "JavaScript" = "AppleScript",
  timeoutMs = 15_000,
): Promise<string> {
  const res = await execCmd("/usr/bin/osascript", ["-l", language, "-"], {
    stdin: script,
    timeoutMs,
  });
  if (res.code !== 0) {
    throw new DeskError("OSASCRIPT_ERROR", res.stderr.trim() || "osascript failed", {
      code: res.code,
      stdout: res.stdout.trim(),
    });
  }
  return res.stdout.trim();
}

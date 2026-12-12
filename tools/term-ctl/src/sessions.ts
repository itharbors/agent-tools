import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DeskError } from "../../../shared/lib/output.ts";

const here = dirname(fileURLToPath(import.meta.url));
const DAEMON_SCRIPT = resolve(here, import.meta.url.endsWith(".ts") ? "daemon.ts" : "daemon.js");
const SESSIONS_DIR = join(homedir(), ".agent-tools", "term-sessions");

export interface SessionMeta {
  name: string;
  command: string;
  cwd: string;
  pty: boolean;
  pid: number;
  daemonPid: number;
  port: number;
  token: string;
  status: "running" | "exited";
  exitCode: number | null;
  startedAt: number;
  exitedAt: number | null;
}

function sanitizeName(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9._-]/g, "-");
  if (!cleaned) throw new DeskError("INVALID_NAME", "Invalid session name");
  return cleaned;
}

function metaFilePath(name: string): string {
  return join(SESSIONS_DIR, `${sanitizeName(name)}.json`);
}

function loadMeta(name: string): SessionMeta {
  const path = metaFilePath(name);
  if (!existsSync(path)) {
    throw new DeskError("SESSION_NOT_FOUND", `Terminal session "${name}" not found. Run \`term-ctl list\` to view active sessions.`);
  }
  return JSON.parse(readFileSync(path, "utf8")) as SessionMeta;
}

async function callDaemon<T = Record<string, unknown>>(meta: SessionMeta, endpoint: string, body: Record<string, unknown> = {}): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`http://127.0.0.1:${meta.port}${endpoint}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-term-token": meta.token,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const parsed = (await res.json()) as { ok: boolean; data?: T; error?: { code?: string; message?: string } };
    if (!parsed.ok) {
      throw new DeskError(parsed.error?.code ?? "DAEMON_ERROR", parsed.error?.message ?? "Terminal daemon error");
    }
    return parsed.data as T;
  } catch (err) {
    if (err instanceof DeskError) throw err;
    throw new DeskError("DAEMON_UNREACHABLE", `Session daemon for "${meta.name}" is unreachable`);
  } finally {
    clearTimeout(timer);
  }
}

export async function startSession(opts: {
  name?: string;
  command: string;
  cwd?: string;
  env?: Record<string, string>;
  usePty?: boolean;
  cols?: number;
  rows?: number;
}): Promise<Record<string, unknown>> {
  mkdirSync(SESSIONS_DIR, { recursive: true });
  const name = sanitizeName(opts.name ?? `term-${Date.now().toString(36)}`);
  const metaPath = metaFilePath(name);

  if (existsSync(metaPath)) {
    const existing = loadMeta(name);
    // A timeout is not evidence that the daemon has exited.
    try {
      process.kill(existing.daemonPid, 0);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ESRCH") throw err;
      unlinkSync(metaPath);
    }
    if (existsSync(metaPath)) {
      const st = await callDaemon<{ status: string }>(existing, "/status");
      if (st.status !== "exited") {
        throw new DeskError("SESSION_EXISTS", `Session "${name}" is already running. Stop it first or pick another --name.`);
      }
      await callDaemon(existing, "/stop");
      const deadline = Date.now() + 3000;
      while (existsSync(metaPath) && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 80));
      }
      if (existsSync(metaPath)) throw new DeskError("SESSION_EXISTS", "Previous session still shutting down");
    }
  }

  const token = randomBytes(16).toString("hex");
  const daemonCfg = {
    name,
    command: opts.command,
    cwd: resolve(opts.cwd ?? process.cwd()),
    env: opts.env ?? {},
    usePty: opts.usePty !== false,
    cols: opts.cols ?? 120,
    rows: opts.rows ?? 36,
    metaPath,
    token,
  };

  const child = spawn(process.execPath, [DAEMON_SCRIPT, "--daemon-config", JSON.stringify(daemonCfg)], {
    detached: true,
    stdio: "ignore",
  });
  child.unref();

  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    if (existsSync(metaPath)) {
      try {
        const meta = loadMeta(name);
        if (meta.token === token && meta.port > 0) {
          return await callDaemon(meta, "/status");
        }
      } catch {}
    }
    await new Promise((r) => setTimeout(r, 80));
  }
  throw new DeskError("START_TIMEOUT", `Timed out waiting for terminal session "${name}" daemon to start`);
}

export async function listSessions(): Promise<{ sessions: unknown[] }> {
  if (!existsSync(SESSIONS_DIR)) return { sessions: [] };
  const files = readdirSync(SESSIONS_DIR).filter((f) => f.endsWith(".json"));
  const sessions: unknown[] = [];
  for (const file of files) {
    const full = join(SESSIONS_DIR, file);
    try {
      const meta = JSON.parse(readFileSync(full, "utf8")) as SessionMeta;
      const live = await callDaemon(meta, "/status");
      sessions.push(live);
    } catch {
      sessions.push({ name: file.slice(0, -5), status: "unreachable" });
    }
  }
  return { sessions };
}

export async function readSession(opts: {
  name: string;
  tail?: number;
  since?: number;
  grep?: string;
  raw?: boolean;
}): Promise<Record<string, unknown>> {
  const meta = loadMeta(opts.name);
  return await callDaemon(meta, "/read", {
    tail: opts.tail ?? 80,
    since: opts.since ?? 0,
    grep: opts.grep,
    raw: Boolean(opts.raw),
  });
}

export async function sendToSession(opts: { name: string; text: string; pressEnter?: boolean }): Promise<Record<string, unknown>> {
  const meta = loadMeta(opts.name);
  const newline = meta.pty ? "\r" : "\n";
  const payload = opts.pressEnter === false ? opts.text : opts.text + newline;
  const res = await callDaemon(meta, "/write", { data: payload });
  return { name: opts.name, sent: true, ...res };
}

const KEY_SEQUENCES: Record<string, string> = {
  "ctrl+c": "\x03",
  "ctrl+d": "\x04",
  "ctrl+z": "\x1a",
  "ctrl+l": "\x0c",
  "ctrl+a": "\x01",
  "ctrl+e": "\x05",
  "ctrl+u": "\x15",
  "ctrl+w": "\x17",
  enter: "\r",
  return: "\r",
  tab: "\t",
  esc: "\x1b",
  escape: "\x1b",
  space: " ",
  backspace: "\x7f",
  delete: "\x1b[3~",
  up: "\x1b[A",
  down: "\x1b[B",
  right: "\x1b[C",
  left: "\x1b[D",
  home: "\x1b[H",
  end: "\x1b[F",
};

export async function sendKeyToSession(name: string, keySpec: string): Promise<Record<string, unknown>> {
  const seq = KEY_SEQUENCES[keySpec.trim().toLowerCase()];
  if (!seq) {
    throw new DeskError(
      "INVALID_KEY",
      `Unsupported terminal key "${keySpec}". Supported: ${Object.keys(KEY_SEQUENCES).join(", ")}`,
    );
  }
  const meta = loadMeta(name);
  await callDaemon(meta, "/write", { data: seq });
  return { name, key: keySpec };
}

export async function waitForSession(opts: {
  name: string;
  text?: string;
  regex?: string;
  waitForExit?: boolean;
  since?: number;
  timeoutMs?: number;
}): Promise<Record<string, unknown>> {
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const start = Date.now();
  const re = opts.regex ? new RegExp(opts.regex, "m") : null;

  while (Date.now() - start < timeoutMs) {
    const meta = loadMeta(opts.name);
    const snap = await callDaemon<{
      status: "running" | "exited";
      exitCode: number | null;
      output: string;
      nextLine: number;
    }>(meta, "/read", { tail: 200, since: opts.since ?? 0, raw: false });

    if (opts.text && snap.output.includes(opts.text)) {
      return { matched: "text", elapsedMs: Date.now() - start, ...snap };
    }
    if (re && re.test(snap.output)) {
      return { matched: "regex", elapsedMs: Date.now() - start, ...snap };
    }
    if (opts.waitForExit && snap.status === "exited") {
      return { matched: "exit", elapsedMs: Date.now() - start, ...snap };
    }
    if (!opts.waitForExit && snap.status === "exited") {
      // One final check in case output flushed on exit
      if (opts.text && snap.output.includes(opts.text)) {
        return { matched: "text", elapsedMs: Date.now() - start, ...snap };
      }
      if (re && re.test(snap.output)) {
        return { matched: "regex", elapsedMs: Date.now() - start, ...snap };
      }
      throw new DeskError("SESSION_EXITED_EARLY", `Session "${opts.name}" exited (code ${snap.exitCode}) before matching pattern`, {
        output: snap.output.slice(-1000),
      });
    }
    await new Promise((r) => setTimeout(r, 120));
  }

  throw new DeskError("WAIT_TIMEOUT", `Timed out after ${timeoutMs}ms waiting on session "${opts.name}"`);
}

export async function stopSession(opts: { name?: string; force?: boolean; all?: boolean }): Promise<Record<string, unknown>> {
  if (opts.all) {
    const { sessions } = await listSessions();
    const stopped: string[] = [];
    for (const s of sessions as Array<{ name: string }>) {
      try {
        const meta = loadMeta(s.name);
        await callDaemon(meta, "/stop", { force: opts.force });
        stopped.push(s.name);
      } catch {}
    }
    return { stoppedAll: true, stopped };
  }
  if (!opts.name) throw new DeskError("INVALID_ARGS", "stop requires --name <session> (or positional name) or --all-sessions");
  const meta = loadMeta(opts.name);
  return await callDaemon(meta, "/stop", { force: opts.force });
}

import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

// ANSI CSI / OSC escape sequence stripper for clean, token-efficient LLM terminal reads
const ANSI_RE =
  // eslint-disable-next-line no-control-regex
  /[\u001B\u009B][[\]()#;?]*(?:(?:(?:(?:;[-a-zA-Z\d/#&.:=?%@~_]+)*|[a-zA-Z\d]+(?:;[-a-zA-Z\d/#&.:=?%@~_]*)*)?\u0007)|(?:(?:\d{1,4}(?:;\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~]))/g;

export function stripAnsi(input: string): string {
  return input.replace(ANSI_RE, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

const PY_PTY_WRAPPER = `
import os, pty, select, signal, struct, fcntl, termios, subprocess, sys

cols = int(os.environ.get("TERM_CTL_COLS", "120"))
rows = int(os.environ.get("TERM_CTL_ROWS", "36"))
cmd = sys.argv[1]

master_fd, slave_fd = pty.openpty()
winsize = struct.pack("HHHH", rows, cols, 0, 0)
fcntl.ioctl(slave_fd, termios.TIOCSWINSZ, winsize)

proc = subprocess.Popen(
    cmd,
    shell=True,
    stdin=slave_fd,
    stdout=slave_fd,
    stderr=slave_fd,
    start_new_session=True,
    close_fds=True,
)
os.close(slave_fd)

def forward_term(signum, _frame):
    try:
        os.killpg(os.getpgid(proc.pid), signum)
    except Exception:
        try:
            proc.terminate()
        except Exception:
            pass

signal.signal(signal.SIGTERM, forward_term)
signal.signal(signal.SIGINT, forward_term)

stdin_fd = sys.stdin.fileno()
stdout_fd = sys.stdout.fileno()
stdin_open = True

while True:
    watch = [master_fd] + ([stdin_fd] if stdin_open else [])
    try:
        rlist, _, _ = select.select(watch, [], [], 0.1)
    except Exception:
        break
    if master_fd in rlist:
        try:
            data = os.read(master_fd, 8192)
        except OSError:
            data = b""
        if not data:
            break
        os.write(stdout_fd, data)
    if stdin_fd in rlist:
        try:
            inp = os.read(stdin_fd, 4096)
        except OSError:
            inp = b""
        if not inp:
            stdin_open = False
        else:
            try:
                os.write(master_fd, inp)
            except OSError:
                break
    if proc.poll() is not None and master_fd not in rlist:
        # Drain any remaining bytes
        try:
            while True:
                r2, _, _ = select.select([master_fd], [], [], 0.02)
                if not r2:
                    break
                rem = os.read(master_fd, 8192)
                if not rem:
                    break
                os.write(stdout_fd, rem)
        except Exception:
            pass
        break

try:
    os.close(master_fd)
except Exception:
    pass
rc = proc.wait()
sys.exit(rc if rc >= 0 else 1)
`;

interface StoredLine {
  lineNo: number;
  raw: string;
  clean: string;
  ts: number;
}

const MAX_LINES = 5000;

interface DaemonConfig {
  name: string;
  command: string;
  cwd: string;
  env: Record<string, string>;
  usePty: boolean;
  cols: number;
  rows: number;
  metaPath: string;
  token: string;
}

function findPython3(): string | null {
  if (process.platform === "win32") return null;
  for (const bin of ["python3", "python"]) {
    const res = spawnSync("which", [bin], { encoding: "utf8" });
    if (res.status === 0 && res.stdout.trim()) return res.stdout.trim();
  }
  return null;
}

export async function runSessionDaemon(cfg: DaemonConfig): Promise<void> {
  const lines: StoredLine[] = [];
  let nextLineNo = 1;
  let partialRaw = "";
  let status: "running" | "exited" = "running";
  let exitCode: number | null = null;
  const startedAt = Date.now();
  let exitedAt: number | null = null;

  const py3 = cfg.usePty ? findPython3() : null;
  const actualPty = Boolean(py3 && cfg.usePty && process.platform !== "win32");

  const childEnv: NodeJS.ProcessEnv = {
    ...process.env,
    TERM: process.env.TERM || "xterm-256color",
    TERM_CTL_COLS: String(cfg.cols),
    TERM_CTL_ROWS: String(cfg.rows),
    ...cfg.env,
  };

  let child: ChildProcess;
  if (actualPty && py3) {
    child = spawn(py3, ["-u", "-c", PY_PTY_WRAPPER, cfg.command], {
      cwd: cfg.cwd,
      env: childEnv,
      stdio: ["pipe", "pipe", "pipe"],
    });
  } else {
    child = spawn(cfg.command, {
      cwd: cfg.cwd,
      env: childEnv,
      shell: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
  }

  function ingestChunk(buf: Buffer): void {
    const text = buf.toString("utf8").replace(/\r\n/g, "\n");
    const combined = partialRaw + text;
    const parts = combined.split("\n");
    partialRaw = parts.pop() ?? "";
    const now = Date.now();
    for (const part of parts) {
      // Handle carriage-return overwrites within a single line (e.g. progress bars)
      const crSegments = part.split("\r");
      const effectiveRaw = crSegments[crSegments.length - 1];
      lines.push({
        lineNo: nextLineNo++,
        raw: effectiveRaw,
        clean: stripAnsi(effectiveRaw),
        ts: now,
      });
      if (lines.length > MAX_LINES) {
        lines.shift();
      }
    }
  }

  child.stdout?.on("data", ingestChunk);
  child.stderr?.on("data", ingestChunk);

  child.on("close", (code) => {
    if (partialRaw.length > 0) {
      lines.push({
        lineNo: nextLineNo++,
        raw: partialRaw,
        clean: stripAnsi(partialRaw),
        ts: Date.now(),
      });
      partialRaw = "";
      if (lines.length > MAX_LINES) lines.shift();
    }
    status = "exited";
    exitCode = code ?? 0;
    exitedAt = Date.now();
    updateMetaFile();
  });

  let serverPort = 0;

  function buildMeta() {
    return {
      name: cfg.name,
      command: cfg.command,
      cwd: cfg.cwd,
      pty: actualPty,
      pid: child.pid ?? 0,
      daemonPid: process.pid,
      port: serverPort,
      token: cfg.token,
      status,
      exitCode,
      startedAt,
      exitedAt,
    };
  }

  function updateMetaFile(): void {
    try {
      mkdirSync(dirname(cfg.metaPath), { recursive: true });
      writeFileSync(cfg.metaPath, JSON.stringify(buildMeta(), null, 2), { mode: 0o600 });
    } catch {}
  }

  const server = createServer((req, res) => {
    if (req.headers["x-term-token"] !== cfg.token) {
      res.writeHead(403, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: false, error: "Forbidden" }));
      return;
    }

    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      let body: Record<string, unknown> = {};
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        if (raw) body = JSON.parse(raw) as Record<string, unknown>;
      } catch {}

      const send = (statusCode: number, data: unknown) => {
        const payload = JSON.stringify(data);
        res.writeHead(statusCode, { "content-type": "application/json; charset=utf-8" });
        res.end(payload);
      };

      const url = req.url ?? "/";
      if (url === "/status") {
        send(200, {
          ok: true,
          data: {
            ...buildMeta(),
            token: undefined,
            uptimeMs: (exitedAt ?? Date.now()) - startedAt,
            totalLines: nextLineNo - 1,
            hasPartialPrompt: partialRaw.length > 0,
          },
        });
        return;
      }

      if (url === "/read") {
        const since = typeof body.since === "number" ? body.since : 0;
        const tail = typeof body.tail === "number" ? body.tail : 80;
        const rawMode = Boolean(body.raw);
        const grepPat = typeof body.grep === "string" && body.grep.length > 0 ? new RegExp(body.grep, "i") : null;

        let selected = since > 0 ? lines.filter((l) => l.lineNo > since) : lines.slice(-Math.max(1, tail));
        if (grepPat) {
          selected = selected.filter((l) => grepPat.test(l.clean));
        }

        const outLines = selected.map((l) => (rawMode ? l.raw : l.clean));
        const partialClean = stripAnsi(partialRaw);
        if (partialRaw.length > 0 && (!grepPat || grepPat.test(partialClean))) {
          outLines.push(rawMode ? partialRaw : partialClean);
        }

        send(200, {
          ok: true,
          data: {
            name: cfg.name,
            status,
            exitCode,
            lineCount: outLines.length,
            nextLine: nextLineNo - 1,
            partialPrompt: partialClean || undefined,
            output: outLines.join("\n"),
          },
        });
        return;
      }

      if (url === "/write") {
        if (status !== "running" || !child.stdin) {
          send(400, { ok: false, error: { code: "SESSION_EXITED", message: `Session "${cfg.name}" has already exited` } });
          return;
        }
        const data = String(body.data ?? "");
        child.stdin.write(data);
        send(200, { ok: true, data: { writtenBytes: Buffer.byteLength(data) } });
        return;
      }

      if (url === "/stop") {
        const force = Boolean(body.force);
        if (status === "running") {
          try {
            child.kill(force ? "SIGKILL" : "SIGTERM");
          } catch {}
        }
        send(200, { ok: true, data: { stopped: true, name: cfg.name, pid: child.pid } });
        setTimeout(() => {
          try {
            if (status === "running") child.kill("SIGKILL");
          } catch {}
          try {
            unlinkSync(cfg.metaPath);
          } catch {}
          server.close(() => process.exit(0));
        }, 150);
        return;
      }

      send(404, { ok: false, error: { code: "NOT_FOUND", message: "Unknown daemon endpoint" } });
    });
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", rejectListen);
      const addr = server.address();
      serverPort = typeof addr === "object" && addr ? addr.port : 0;
      resolveListen();
    });
  });

  updateMetaFile();

  // Keep exited session readable for up to 15 minutes unless explicitly stopped
  const idleCheck = setInterval(() => {
    if (status === "exited" && exitedAt && Date.now() - exitedAt > 15 * 60_000) {
      clearInterval(idleCheck);
      try {
        unlinkSync(cfg.metaPath);
      } catch {}
      server.close(() => process.exit(0));
    }
  }, 30_000);
  idleCheck.unref();
}

// Entrypoint when spawned directly as detached daemon worker
if (process.argv[2] === "--daemon-config") {
  const cfg = JSON.parse(process.argv[3]) as DaemonConfig;
  await runSessionDaemon(cfg);
}

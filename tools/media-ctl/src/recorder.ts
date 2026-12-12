import { spawn } from "node:child_process";
import { existsSync, rmSync, statSync, writeFileSync } from "node:fs";

// Only the parent of the recorder signals it. A saved PID may have been reused.
interface RecordingJob {
  cmd: string;
  args: string[];
  maxSeconds: number;
  stopFile: string;
  outPath: string;
  backend: string;
}

process.once("message", ({ cmd, args, maxSeconds, stopFile, outPath, backend }: RecordingJob) => {
  const previous = statSync(outPath, { throwIfNoEntry: false });
  const child = spawn(cmd, args, { stdio: ["pipe", "ignore", "ignore"] });
  child.stdin?.on("error", () => {}); // recorder may exit while receiving "q"
  let ready = false;
  let stopping = false;
  function stop() {
    if (stopping) return;
    stopping = true;
    if (/ffmpeg(\.exe)?$/i.test(cmd)) child.stdin?.end("q\n");
    else child.kill("SIGINT");
    setTimeout(() => child.kill("SIGKILL"), 5000).unref();
  }
  const deadline = setTimeout(stop, maxSeconds * 1000);
  const poll = setInterval(() => {
    if (existsSync(stopFile)) stop();
  }, 100);
  process.once("disconnect", () => { if (!ready) stop(); });
  // screencapture may materialize the MOV only on stop. Other backends
  // must open or change their output before we confirm startup.
  const started = Date.now();
  const startup = setInterval(() => {
    if (!process.connected || stopping || !child.pid || child.exitCode !== null || child.signalCode !== null) return;
    if (Date.now() - started < 400) return;
    const output = statSync(outPath, { throwIfNoEntry: false });
    if (backend !== "macos-screencapture" && (!output || output.ctimeMs === previous?.ctimeMs)) return;
    clearInterval(startup);
    writeFileSync(stopFile + ".active", "", { mode: 0o600 });
    ready = true;
    process.send?.({ pid: child.pid });
  }, 100);
  child.once("error", (err) => {
    if (process.connected) process.send?.({ error: err.message });
  });
  child.once("close", (code) => {
    clearInterval(startup);
    clearTimeout(deadline);
    clearInterval(poll);
    rmSync(stopFile + ".active", { force: true });
    rmSync(stopFile, { force: true });
    if (process.connected && !ready) process.send?.({ error: `Recorder exited during startup (code ${code})` });
    if (process.connected) process.disconnect();
  });
});

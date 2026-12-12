import { randomUUID } from "node:crypto";
import { fork, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { readStdin } from "../../../shared/lib/args.ts";
import { runToolCli } from "../../../shared/lib/cli-runner.ts";
import { execCmd } from "../../../shared/lib/exec.ts";
import { DeskError } from "../../../shared/lib/output.ts";
import { currentPlatform } from "../../../shared/lib/platform.ts";

const RECORDINGS_DIR = join(homedir(), ".agent-tools", "media-recordings");

interface RecordingMeta {
  name: string;
  pid: number;
  outPath: string;
  backend: string;
  startedAt: number;
  workerPid: number;
  recordingId: string;
}

function whichBin(name: string): string | null {
  const checker = process.platform === "win32" ? "where.exe" : "which";
  const res = spawnSync(checker, [name], { encoding: "utf8" });
  if (res.status === 0 && res.stdout) {
    const first = res.stdout.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
    if (first) return first;
  }
  return null;
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function controlPath(meta: RecordingMeta): string {
  return join(RECORDINGS_DIR, `${meta.recordingId}.stop`);
}

function recordingActive(meta: RecordingMeta): boolean {
  return Boolean(meta.recordingId && existsSync(controlPath(meta) + ".active") && isPidAlive(meta.workerPid));
}

function detectBackends() {
  const platform = currentPlatform();
  const ffmpeg = whichBin("ffmpeg");
  const ffprobe = whichBin("ffprobe");
  const whisper = whichBin("whisper-cli") ?? whichBin("mlx_whisper") ?? whichBin("whisper");

  const screenRecord =
    platform === "darwin"
      ? existsSync("/usr/sbin/screencapture")
        ? "macos-screencapture"
        : ffmpeg
          ? "ffmpeg"
          : null
      : platform === "linux"
        ? whichBin("wf-recorder")
          ? "wf-recorder"
          : ffmpeg
            ? "ffmpeg-x11grab"
            : null
        : ffmpeg
          ? "ffmpeg-gdigrab"
          : null;

  const tts =
    platform === "darwin"
      ? existsSync("/usr/bin/say")
        ? "macos-say"
        : null
      : platform === "win32"
        ? "dotnet-system-speech"
        : whichBin("espeak-ng") ?? whichBin("espeak") ?? whichBin("spd-say");

  const stt = whisper
    ? whisper
    : platform === "win32"
      ? "dotnet-speech-recognition"
      : platform === "darwin"
        ? "macos-sfspeech"
        : null;

  const keyframes = ffmpeg ? "ffmpeg" : platform === "darwin" ? "macos-avfoundation" : null;

  return {
    platform,
    ffmpeg,
    ffprobe,
    capabilities: {
      screenRecording: screenRecord,
      keyframeExtraction: keyframes,
      tts,
      stt,
    },
  };
}

function parseWavHeader(buf: Buffer): Record<string, unknown> | null {
  if (buf.length < 44 || buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") {
    return null;
  }
  const channels = buf.readUInt16LE(22);
  const sampleRate = buf.readUInt32LE(24);
  const byteRate = buf.readUInt32LE(28);
  const bitsPerSample = buf.readUInt16LE(34);
  const durationSec = byteRate > 0 ? Math.round(((buf.length - 44) / byteRate) * 100) / 100 : undefined;
  return { container: "wav", channels, sampleRate, bitsPerSample, durationSec };
}

async function inspectMedia(filePath: string): Promise<Record<string, unknown>> {
  if (!existsSync(filePath)) throw new DeskError("FILE_NOT_FOUND", `Media file not found: ${filePath}`);
  const bytes = statSync(filePath).size;
  const ext = extname(filePath).toLowerCase().replace(/^\./, "");

  if (whichBin("ffprobe")) {
    const res = await execCmd("ffprobe", [
      "-v",
      "quiet",
      "-print_format",
      "json",
      "-show_format",
      "-show_streams",
      filePath,
    ]);
    if (res.code === 0 && res.stdout.trim()) {
      try {
        const probe = JSON.parse(res.stdout);
        return { path: filePath, bytes, format: ext, backend: "ffprobe", probe };
      } catch {}
    }
  }

  if (ext === "wav") {
    const head = readFileSync(filePath);
    const wav = parseWavHeader(head);
    if (wav) return { path: filePath, bytes, format: ext, backend: "node-wav-header", ...wav };
  }

  if (currentPlatform() === "darwin" && existsSync("/usr/bin/afinfo") && ["wav", "aiff", "aif", "m4a", "mp3", "aac"].includes(ext)) {
    const res = await execCmd("/usr/bin/afinfo", [filePath]);
    if (res.code === 0) {
      const durM = /estimated duration:\s*([\d.]+)\s*sec/i.exec(res.stdout);
      return {
        path: filePath,
        bytes,
        format: ext,
        backend: "afinfo",
        durationSec: durM ? Number(durM[1]) : undefined,
        summary: res.stdout.trim(),
      };
    }
  }

  return { path: filePath, bytes, format: ext, backend: "stat" };
}

async function startScreenRecording(opts: {
  name?: string;
  out?: string;
  maxSeconds?: number;
  display?: number;
}): Promise<Record<string, unknown>> {
  mkdirSync(RECORDINGS_DIR, { recursive: true });
  const name = (opts.name ?? "default").replace(/[^a-zA-Z0-9._-]/g, "-");
  const metaPath = join(RECORDINGS_DIR, `${name}.json`);
  if (existsSync(metaPath)) {
    const prev = JSON.parse(readFileSync(metaPath, "utf8")) as RecordingMeta;
    if (recordingActive(prev) || (!prev.recordingId && isPidAlive(prev.pid))) {
      throw new DeskError("ALREADY_RECORDING", `Recording "${name}" is already active (pid ${prev.pid}). Run \`media-ctl record stop --name ${name}\` first.`);
    }
    try { unlinkSync(metaPath); } catch {}
  }

  const platform = currentPlatform();
  const maxSec = opts.maxSeconds ?? 120;
  if (maxSec < 1 || maxSec > 2147483) throw new DeskError("INVALID_ARGS", "Invalid recording duration");
  const defaultExt = platform === "darwin" && !whichBin("ffmpeg") ? "mov" : "mp4";
  const outPath = resolve(opts.out ?? join(tmpdir(), `agent-record-${Date.now()}.${defaultExt}`));

  let cmd = "";
  let cmdArgs: string[] = [];
  let backend = "";

  if (platform === "darwin" && (!whichBin("ffmpeg") || outPath.endsWith(".mov"))) {
    cmd = "/usr/sbin/screencapture";
    cmdArgs = ["-v", "-x", "-V", String(maxSec), "-D", String(opts.display ?? 1), outPath];
    backend = "macos-screencapture";
  } else if (whichBin("ffmpeg")) {
    cmd = whichBin("ffmpeg")!;
    if (platform === "darwin") {
      cmdArgs = ["-y", "-f", "avfoundation", "-framerate", "15", "-i", `${opts.display ?? 1}:none`, "-t", String(maxSec), "-pix_fmt", "yuv420p", outPath];
      backend = "ffmpeg-avfoundation";
    } else if (platform === "win32") {
      cmdArgs = ["-y", "-f", "gdigrab", "-framerate", "15", "-i", "desktop", "-t", String(maxSec), "-pix_fmt", "yuv420p", outPath];
      backend = "ffmpeg-gdigrab";
    } else {
      const dispEnv = process.env.DISPLAY || ":0";
      cmdArgs = ["-y", "-f", "x11grab", "-framerate", "15", "-i", dispEnv, "-t", String(maxSec), "-pix_fmt", "yuv420p", outPath];
      backend = "ffmpeg-x11grab";
    }
  } else if (platform === "linux" && whichBin("wf-recorder")) {
    cmd = whichBin("wf-recorder")!;
    cmdArgs = ["-f", outPath];
    backend = "wf-recorder";
  } else {
    throw new DeskError("MISSING_RECORDER", "No screen recording backend found. Install ffmpeg (`brew/apt/winget install ffmpeg`).");
  }

  const worker = fork(new URL(import.meta.url.endsWith(".ts") ? "./recorder.ts" : "./recorder.js", import.meta.url), {
    detached: true, stdio: "ignore", execArgv: [],
  });
  const recordingId = randomUUID();
  const meta: RecordingMeta = {
    name, recordingId, workerPid: worker.pid ?? 0, pid: 0, outPath, backend, startedAt: Date.now(),
  };
  const stopFile = controlPath(meta);
  try {
    meta.pid = await new Promise<number>((resolvePid, reject) => {
      const timer = setTimeout(() => reject(new DeskError("RECORD_START_ERROR", "Recorder startup timed out")), 8000).unref();
      worker.once("error", reject);
      worker.once("exit", () => {
        clearTimeout(timer);
        reject(new DeskError("RECORD_START_ERROR", "Recorder worker exited"));
      });
      worker.once("message", (msg: { pid?: number; error?: string }) => {
        clearTimeout(timer);
        if (msg.pid) resolvePid(msg.pid);
        else reject(new DeskError("RECORD_START_ERROR", msg.error ?? "Recorder failed"));
      });
      worker.send({ cmd, args: cmdArgs, maxSeconds: maxSec, stopFile, outPath, backend });
    });
    writeFileSync(metaPath, JSON.stringify(meta, null, 2), { mode: 0o600, flag: "wx" });
  } catch (err) {
    if (existsSync(stopFile + ".active")) writeFileSync(stopFile, "");
    throw err;
  } finally {
    if (worker.connected) worker.disconnect();
    worker.unref();
  }

  return { recording: true, ...meta };
}

async function stopScreenRecording(nameRaw?: string): Promise<Record<string, unknown>> {
  const name = (nameRaw ?? "default").replace(/[^a-zA-Z0-9._-]/g, "-");
  const metaPath = join(RECORDINGS_DIR, `${name}.json`);
  if (!existsSync(metaPath)) {
    throw new DeskError("NOT_RECORDING", `No active recording named "${name}"`);
  }
  const meta = JSON.parse(readFileSync(metaPath, "utf8")) as RecordingMeta;

  if (!meta.recordingId && isPidAlive(meta.pid)) {
    throw new DeskError("LEGACY_RECORDING", "Cannot verify ownership of a recording started by an older version");
  }
  if (recordingActive(meta)) {
    writeFileSync(controlPath(meta), "", { mode: 0o600 });
    const deadline = Date.now() + 6500;
    while (Date.now() < deadline && recordingActive(meta)) {
      await new Promise((r) => setTimeout(r, 120));
    }
    if (recordingActive(meta)) throw new DeskError("STOP_TIMEOUT", "Recorder has not stopped");
  }

  try { unlinkSync(metaPath); } catch {}
  const exists = existsSync(meta.outPath);
  const bytes = exists ? statSync(meta.outPath).size : 0;
  return {
    stopped: true,
    name: meta.name,
    path: meta.outPath,
    exists,
    bytes,
    backend: meta.backend,
    durationMs: Date.now() - meta.startedAt,
  };
}

function listRecordings(): { recordings: Array<RecordingMeta & { alive: boolean }> } {
  if (!existsSync(RECORDINGS_DIR)) return { recordings: [] };
  const list: Array<RecordingMeta & { alive: boolean }> = [];
  for (const f of readdirSync(RECORDINGS_DIR).filter((x) => x.endsWith(".json"))) {
    try {
      const m = JSON.parse(readFileSync(join(RECORDINGS_DIR, f), "utf8")) as RecordingMeta;
      list.push({ ...m, alive: recordingActive(m) });
    } catch {}
  }
  return { recordings: list };
}

async function extractKeyframes(videoPath: string, outDir: string, count: number): Promise<Record<string, unknown>> {
  if (!existsSync(videoPath)) throw new DeskError("FILE_NOT_FOUND", `Video not found: ${videoPath}`);
  mkdirSync(outDir, { recursive: true });
  const safeCount = Math.max(1, Math.min(60, count));

  if (whichBin("ffmpeg")) {
    // Obtain duration via ffprobe if available, else sample at 1 fps up to safeCount
    let intervalExpr = "fps=1";
    if (whichBin("ffprobe")) {
      const pr = await execCmd("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", videoPath]);
      const dur = Number.parseFloat(pr.stdout.trim());
      if (Number.isFinite(dur) && dur > 0) {
        const fps = safeCount / dur;
        intervalExpr = `fps=${Math.max(0.05, fps).toFixed(4)}`;
      }
    }
    const pattern = join(outDir, "frame-%03d.png");
    const res = await execCmd("ffmpeg", ["-y", "-i", videoPath, "-vf", intervalExpr, "-frames:v", String(safeCount), pattern], {
      timeoutMs: 60_000,
    });
    if (res.code !== 0) {
      throw new DeskError("FFMPEG_ERROR", res.stderr.trim() || "ffmpeg keyframe extraction failed");
    }
    const frames = readdirSync(outDir)
      .filter((f) => f.startsWith("frame-") && f.endsWith(".png"))
      .sort()
      .map((f) => join(outDir, f));
    return { video: videoPath, outDir, backend: "ffmpeg", count: frames.length, frames };
  }

  if (currentPlatform() === "darwin") {
    const swiftBin = existsSync("/Library/Developer/CommandLineTools/usr/bin/swift")
      ? "/Library/Developer/CommandLineTools/usr/bin/swift"
      : "swift";
    const swiftCode = `
import Foundation
import AVFoundation
import AppKit

let url = URL(fileURLWithPath: ${JSON.stringify(resolve(videoPath))})
let outDir = ${JSON.stringify(resolve(outDir))}
let count = ${safeCount}
let asset = AVAsset(url: url)
let durSec = max(0.1, CMTimeGetSeconds(asset.duration))
let gen = AVAssetImageGenerator(asset: asset)
gen.appliesPreferredTrackTransform = true
var saved: [String] = []
for i in 0..<count {
  let t = Double(i) * durSec / Double(max(1, count))
  let cm = CMTime(seconds: t, preferredTimescale: 600)
  if let cg = try? gen.copyCGImage(at: cm, actualTime: nil) {
    let rep = NSBitmapImageRep(cgImage: cg)
    if let png = rep.representation(using: .png, properties: [:]) {
      let p = String(format: "%@/frame-%03d.png", outDir, i + 1)
      try? png.write(to: URL(fileURLWithPath: p))
      saved.append(p)
    }
  }
}
let data = try! JSONSerialization.data(withJSONObject: saved)
print(String(data: data, encoding: .utf8)!)
`;
    const env = existsSync("/Library/Developer/CommandLineTools")
      ? { ...process.env, DEVELOPER_DIR: "/Library/Developer/CommandLineTools", CLANG_MODULE_CACHE_PATH: "/tmp/mac-bridge-swift-cache" }
      : process.env;
    const res = await execCmd(swiftBin, ["-"], { stdin: swiftCode, env, timeoutMs: 45_000 });
    if (res.code !== 0) {
      throw new DeskError("AVFOUNDATION_ERROR", res.stderr.trim() || "AVFoundation frame extraction failed");
    }
    const frames = JSON.parse(res.stdout.trim()) as string[];
    return { video: videoPath, outDir, backend: "macos-avfoundation", count: frames.length, frames };
  }

  throw new DeskError("MISSING_FFMPEG", "Install ffmpeg to extract video keyframes on this platform");
}

async function speakText(opts: { text: string; out?: string; voice?: string; rate?: number }): Promise<Record<string, unknown>> {
  const platform = currentPlatform();

  if (platform === "darwin" && existsSync("/usr/bin/say")) {
    const sayArgs: string[] = [];
    if (opts.voice) sayArgs.push("-v", opts.voice);
    if (opts.rate) sayArgs.push("-r", String(opts.rate));

    if (opts.out) {
      const outResolved = resolve(opts.out);
      const ext = extname(outResolved).toLowerCase();
      if (ext === ".wav" && existsSync("/usr/bin/afconvert")) {
        const tmpAiff = join(tmpdir(), `say-${Date.now()}.aiff`);
        const r1 = await execCmd("/usr/bin/say", [...sayArgs, "-o", tmpAiff], { stdin: opts.text });
        if (r1.code !== 0) throw new DeskError("TTS_ERROR", r1.stderr.trim() || "say failed");
        try {
          const r2 = await execCmd("/usr/bin/afconvert", ["-f", "WAVE", "-d", "LEI16", tmpAiff, outResolved]);
          if (r2.code !== 0) throw new DeskError("TTS_ERROR", r2.stderr.trim() || "afconvert failed");
        } finally {
          try { unlinkSync(tmpAiff); } catch {}
        }
      } else {
        const r1 = await execCmd("/usr/bin/say", [...sayArgs, "-o", outResolved], { stdin: opts.text });
        if (r1.code !== 0) throw new DeskError("TTS_ERROR", r1.stderr.trim() || "say failed");
      }
      return { spoken: false, saved: true, path: outResolved, bytes: statSync(outResolved).size, backend: "macos-say" };
    }

    const r = await execCmd("/usr/bin/say", sayArgs, { stdin: opts.text });
    if (r.code !== 0) throw new DeskError("TTS_ERROR", r.stderr.trim() || "say failed");
    return { spoken: true, length: opts.text.length, backend: "macos-say" };
  }

  if (platform === "win32") {
    const outClause = opts.out ? `$s.SetOutputToWaveFile(${JSON.stringify(resolve(opts.out))});` : "";
    const voiceClause = opts.voice ? `$s.SelectVoice(${JSON.stringify(opts.voice)});` : "";
    const ps = `Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; ${voiceClause} ${outClause} $txt = [Console]::In.ReadToEnd(); $s.Speak($txt); $s.Dispose()`;
    const r = await execCmd("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], { stdin: opts.text });
    if (r.code !== 0) throw new DeskError("TTS_ERROR", r.stderr.trim() || "Windows SpeechSynthesizer failed");
    if (opts.out) {
      const p = resolve(opts.out);
      return { spoken: false, saved: true, path: p, bytes: statSync(p).size, backend: "dotnet-system-speech" };
    }
    return { spoken: true, length: opts.text.length, backend: "dotnet-system-speech" };
  }

  const espeak = whichBin("espeak-ng") ?? whichBin("espeak");
  if (espeak) {
    const eArgs: string[] = ["--stdin"];
    if (opts.voice) eArgs.push("-v", opts.voice);
    if (opts.rate) eArgs.push("-s", String(opts.rate));
    if (opts.out) eArgs.push("-w", resolve(opts.out));
    const r = await execCmd(espeak, eArgs, { stdin: opts.text });
    if (r.code !== 0) throw new DeskError("TTS_ERROR", r.stderr.trim() || "espeak failed");
    if (opts.out) {
      const p = resolve(opts.out);
      return { spoken: false, saved: true, path: p, bytes: statSync(p).size, backend: "espeak" };
    }
    return { spoken: true, length: opts.text.length, backend: "espeak" };
  }

  throw new DeskError("TTS_UNAVAILABLE", "No TTS backend available (install espeak-ng on Linux)");
}

async function transcribeAudio(filePath: string, lang?: string): Promise<Record<string, unknown>> {
  if (!existsSync(filePath)) throw new DeskError("FILE_NOT_FOUND", `Audio file not found: ${filePath}`);
  const absPath = resolve(filePath);

  const whisperCli = whichBin("whisper-cli");
  if (whisperCli) {
    const args = ["-f", absPath, "-nt"];
    if (lang) args.push("-l", lang.split("-")[0]);
    const res = await execCmd(whisperCli, args, { timeoutMs: 120_000 });
    if (res.code === 0) {
      return { path: absPath, backend: "whisper-cli", text: res.stdout.trim() };
    }
  }

  const whisperPy = whichBin("mlx_whisper") ?? whichBin("whisper");
  if (whisperPy) {
    const outDir = join(tmpdir(), `whisper-out-${Date.now()}`);
    mkdirSync(outDir, { recursive: true });
    try {
      const args = [absPath, "--output_format", "txt", "--output_dir", outDir];
      if (lang) args.push("--language", lang.split("-")[0]);
      const res = await execCmd(whisperPy, args, { timeoutMs: 180_000 });
      const txtFile = readdirSync(outDir).find((f) => f.endsWith(".txt"));
      if (res.code === 0 && txtFile) {
        return { path: absPath, backend: whisperPy, text: readFileSync(join(outDir, txtFile), "utf8").trim() };
      }
    } finally {
      try {
        for (const f of readdirSync(outDir)) unlinkSync(join(outDir, f));
      } catch {}
    }
  }

  if (currentPlatform() === "win32" && absPath.toLowerCase().endsWith(".wav")) {
    const ps = `
Add-Type -AssemblyName System.Speech
$rec = New-Object System.Speech.Recognition.SpeechRecognitionEngine
$rec.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
$rec.SetInputToWaveFile(${JSON.stringify(absPath)})
$sb = New-Object System.Text.StringBuilder
while ($true) {
  $r = $rec.Recognize()
  if ($null -eq $r) { break }
  [void]$sb.AppendLine($r.Text)
}
$rec.Dispose()
[Console]::Out.Write($sb.ToString())
`;
    const res = await execCmd("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], { timeoutMs: 60_000 });
    if (res.code === 0) {
      return { path: absPath, backend: "dotnet-speech-recognition", text: res.stdout.trim() };
    }
  }

  throw new DeskError(
    "STT_UNAVAILABLE",
    "No local speech-to-text CLI detected. Install whisper (`pip install openai-whisper` or `brew install whisper-cpp`).",
  );
}

const HELP = {
  name: "media-ctl",
  description: "Cross-platform screen recording audit trail, video keyframe extraction, media inspection, and offline TTS/STT for AI agents",
  usage: "media-ctl <doctor|record|frames|info|speak|transcribe> [options] [--compact]",
  commands: [
    "doctor                                                     Detect available screen recording, ffmpeg, TTS & STT backends",
    "record start|stop|status [--name id] [--out /tmp/rec.mp4]  Record desktop action audit videos",
    "frames <video> [--out-dir dir] [--count 6]                 Extract evenly spaced PNG keyframes for vision models",
    "info <media-file>                                          Inspect duration, container, streams, and byte size",
    "speak (<text> | --stdin) [--out speech.wav] [--voice v]    Speak aloud or synthesize WAV/AIFF audio locally",
    "transcribe <audio-file> [--lang zh|en]                     Offline speech-to-text via Whisper / OS speech engine",
  ],
};

export async function main(argv: string[]): Promise<void> {
  await runToolCli(argv, async (args) => {
    const sub = args.positionals[0];
    if (!sub || sub === "help" || (args.bool("help") && args.positionals.length === 0)) {
      return HELP;
    }

    switch (sub) {
      case "doctor":
        return detectBackends();

      case "record": {
        const action = args.positionals[1] ?? "status";
        if (action === "start") {
          return await startScreenRecording({
            name: args.str("name"),
            out: args.str("out") ?? args.positionals[2],
            maxSeconds: args.int("max-seconds"),
            display: args.int("display"),
          });
        }
        if (action === "stop") {
          return await stopScreenRecording(args.str("name") ?? args.positionals[2]);
        }
        if (action === "status" || action === "list") {
          return listRecordings();
        }
        throw new DeskError("INVALID_ARGS", "media-ctl record supports: start | stop | status");
      }

      case "info": {
        const p = args.str("in") ?? args.str("path") ?? args.positionals[1];
        if (!p) throw new DeskError("INVALID_ARGS", "media-ctl info requires <file>");
        return await inspectMedia(p);
      }

      case "frames": {
        const video = args.str("in") ?? args.positionals[1];
        if (!video) throw new DeskError("INVALID_ARGS", "media-ctl frames requires <video-path>");
        const outDir = args.str("out-dir") ?? join(tmpdir(), `media-frames-${Date.now()}`);
        const count = args.int("count") ?? 6;
        return await extractKeyframes(video, outDir, count);
      }

      case "speak":
      case "tts": {
        const text = args.bool("stdin") ? await readStdin() : (args.str("text") ?? args.positionals.slice(1).join(" "));
        if (!text.trim()) throw new DeskError("INVALID_ARGS", "media-ctl speak requires text or --stdin");
        return await speakText({
          text,
          out: args.str("out"),
          voice: args.str("voice"),
          rate: args.int("rate"),
        });
      }

      case "transcribe":
      case "stt": {
        const audio = args.str("in") ?? args.positionals[1];
        if (!audio) throw new DeskError("INVALID_ARGS", "media-ctl transcribe requires <audio-file>");
        return await transcribeAudio(audio, args.str("lang"));
      }

      default:
        throw new DeskError("INVALID_ARGS", `Unknown media-ctl subcommand: ${sub}. Run \`media-ctl help\`.`);
    }
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main(process.argv.slice(2));
}

import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export type SupportedPlatform = "darwin" | "win32" | "linux";

const here = dirname(fileURLToPath(import.meta.url));

// Auto-detect standalone release layout (<pkg>/platforms) vs monorepo dev layout (<repo>/shared/platforms)
const STANDALONE_PLATFORMS = resolve(here, "../../platforms");
const MONOREPO_PLATFORMS = resolve(here, "../platforms");
export const PLATFORMS_DIR = existsSync(STANDALONE_PLATFORMS) ? STANDALONE_PLATFORMS : MONOREPO_PLATFORMS;

export const DARWIN_BRIDGE_BIN = resolve(PLATFORMS_DIR, "darwin/bin/mac-bridge");
export const WIN32_BRIDGE_SCRIPT = resolve(PLATFORMS_DIR, "win32/win-bridge.ps1");
export const LINUX_BRIDGE_SCRIPT = resolve(PLATFORMS_DIR, "linux/linux_bridge.py");

export function currentPlatform(): SupportedPlatform {
  const override = process.env.AGENT_TOOLS_PLATFORM;
  if (override === "darwin" || override === "win32" || override === "linux") {
    return override;
  }
  if (process.platform === "darwin" || process.platform === "win32" || process.platform === "linux") {
    return process.platform;
  }
  return "linux";
}

export function pasteModifier(platform: SupportedPlatform = currentPlatform()): "cmd" | "ctrl" {
  return platform === "darwin" ? "cmd" : "ctrl";
}

function whichSync(cmd: string): string | null {
  const checker = process.platform === "win32" ? "where.exe" : "which";
  const res = spawnSync(checker, [cmd], { encoding: "utf8" });
  if (res.status === 0 && res.stdout) {
    const first = res.stdout.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
    if (first) return first;
  }
  return null;
}

export function resolveBridgeInvocation(platform: SupportedPlatform = currentPlatform()): {
  ready: boolean;
  command: string;
  prefixArgs: string[];
  bridgePath: string;
  buildHint?: string;
} {
  if (platform === "darwin") {
    return {
      ready: existsSync(DARWIN_BRIDGE_BIN),
      command: DARWIN_BRIDGE_BIN,
      prefixArgs: [],
      bridgePath: DARWIN_BRIDGE_BIN,
      buildHint: "Run `npm run build:native` on macOS to compile shared/platforms/darwin/bin/mac-bridge.",
    };
  }
  if (platform === "win32") {
    const ps = whichSync("powershell.exe") ?? whichSync("pwsh.exe") ?? "powershell.exe";
    return {
      ready: existsSync(WIN32_BRIDGE_SCRIPT),
      command: ps,
      prefixArgs: ["-STA", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", WIN32_BRIDGE_SCRIPT],
      bridgePath: WIN32_BRIDGE_SCRIPT,
    };
  }
  const py = whichSync("python3") ?? whichSync("python") ?? "python3";
  return {
    ready: existsSync(LINUX_BRIDGE_SCRIPT),
    command: py,
    prefixArgs: [LINUX_BRIDGE_SCRIPT],
    bridgePath: LINUX_BRIDGE_SCRIPT,
  };
}

export function resolveChromeBinary(platform: SupportedPlatform = currentPlatform()): string | null {
  if (process.env.CHROME_BIN && existsSync(process.env.CHROME_BIN)) {
    return process.env.CHROME_BIN;
  }
  if (platform === "darwin") {
    const candidates = [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
      "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    ];
    return candidates.find((c) => existsSync(c)) ?? null;
  }
  if (platform === "win32") {
    const pf = process.env["ProgramFiles"] ?? "C:\\Program Files";
    const pfx86 = process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)";
    const local = process.env["LOCALAPPDATA"] ?? "";
    const candidates = [
      join(pf, "Google\\Chrome\\Application\\chrome.exe"),
      join(pfx86, "Google\\Chrome\\Application\\chrome.exe"),
      ...(local ? [join(local, "Google\\Chrome\\Application\\chrome.exe")] : []),
      join(pf, "Chromium\\Application\\chrome.exe"),
      join(pf, "Microsoft\\Edge\\Application\\msedge.exe"),
      join(pfx86, "Microsoft\\Edge\\Application\\msedge.exe"),
    ];
    return candidates.find((c) => existsSync(c)) ?? whichSync("chrome.exe");
  }
  const linuxBins = [
    "google-chrome",
    "google-chrome-stable",
    "chromium",
    "chromium-browser",
    "brave-browser",
    "microsoft-edge",
  ];
  for (const name of linuxBins) {
    const found = whichSync(name);
    if (found) return found;
  }
  const fixedPaths = ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/snap/bin/chromium"];
  return fixedPaths.find((c) => existsSync(c)) ?? null;
}

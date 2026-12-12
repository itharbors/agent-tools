import { statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execCmd } from "./exec.ts";
import { callNative } from "./native.ts";
import { DeskError } from "./output.ts";
import { currentPlatform } from "./platform.ts";

export interface DisplayInfo {
  index: number;
  id: number;
  isMain: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
  pixelWidth: number;
  pixelHeight: number;
  scaleFactor: number;
}

export interface WindowInfo {
  windowId: number;
  pid: number;
  app: string;
  title: string;
  layer: number;
  isOnScreen: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CaptureScreenResult {
  path: string;
  bytes: number;
  logicalBounds: { x: number; y: number; width: number; height: number };
  imageWidth: number;
  imageHeight: number;
  scaleFactor: number;
  coordinateSpace: "logical-points-1to1" | "native-pixels";
}

export async function getDisplays(): Promise<DisplayInfo[]> {
  const res = await callNative<{ displays: DisplayInfo[] }>(["displays"]);
  return res.displays;
}

export async function captureScreen(opts: {
  out?: string;
  display?: number;
  region?: string;
  windowId?: number;
  app?: string;
  nativeRes?: boolean;
}): Promise<CaptureScreenResult> {
  const outPath = opts.out ?? join(tmpdir(), `agent-screen-${Date.now()}.png`);
  const platform = currentPlatform();

  // Windows & Linux bridges implement `screenshot` natively with DPI/scale normalization
  if (platform === "win32" || platform === "linux") {
    const bridgeArgs = ["screenshot", "--out", outPath];
    if (opts.display !== undefined) bridgeArgs.push("--display", String(opts.display));
    if (opts.region) bridgeArgs.push("--region", opts.region);
    if (opts.windowId !== undefined) bridgeArgs.push("--window-id", String(opts.windowId));
    if (opts.app) bridgeArgs.push("--app", opts.app);
    if (opts.nativeRes) bridgeArgs.push("--native-res");
    return await callNative<CaptureScreenResult>(bridgeArgs, { timeoutMs: 20_000 });
  }

  // macOS: /usr/sbin/screencapture + /usr/bin/sips 1:1 logical point normalization
  const displays = await getDisplays();
  const mainDisplay = displays.find((d) => d.isMain) ?? displays[0] ?? {
    index: 1,
    id: 0,
    isMain: true,
    x: 0,
    y: 0,
    width: 1440,
    height: 900,
    pixelWidth: 2880,
    pixelHeight: 1800,
    scaleFactor: 2,
  };

  let logicalBounds = {
    x: mainDisplay.x,
    y: mainDisplay.y,
    width: mainDisplay.width,
    height: mainDisplay.height,
  };
  let scaleFactor = mainDisplay.scaleFactor;

  const scArgs: string[] = ["-x", "-t", "png"];

  if (opts.windowId !== undefined || opts.app) {
    let winId = opts.windowId;
    let winInfo: WindowInfo | undefined;
    const winRes = await callNative<{ windows: WindowInfo[] }>([
      "windows",
      "list",
      ...(opts.app ? ["--app", opts.app] : []),
    ]);
    if (winId !== undefined) {
      winInfo = winRes.windows.find((w) => w.windowId === winId);
    } else if (winRes.windows.length > 0) {
      winInfo = winRes.windows[0];
      winId = winInfo.windowId;
    }
    if (winId === undefined) {
      throw new DeskError("WINDOW_NOT_FOUND", `No visible window found for ${opts.app ?? opts.windowId}`);
    }
    scArgs.push("-l", String(winId), "-o");
    if (winInfo) {
      logicalBounds = { x: winInfo.x, y: winInfo.y, width: winInfo.width, height: winInfo.height };
    }
  } else if (opts.region) {
    const parts = opts.region.split(",").map((p) => Number(p.trim()));
    if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
      throw new DeskError("INVALID_ARGS", "region must be x,y,width,height");
    }
    const [x, y, w, h] = parts;
    logicalBounds = { x, y, width: w, height: h };
    scArgs.push("-R", `${x},${y},${w},${h}`);
  } else {
    const targetDisplay = opts.display ? displays.find((d) => d.index === opts.display) ?? mainDisplay : mainDisplay;
    logicalBounds = {
      x: targetDisplay.x,
      y: targetDisplay.y,
      width: targetDisplay.width,
      height: targetDisplay.height,
    };
    scaleFactor = targetDisplay.scaleFactor;
    scArgs.push("-D", String(targetDisplay.index));
  }

  scArgs.push(outPath);
  const res = await execCmd("/usr/sbin/screencapture", scArgs, { timeoutMs: 15_000 });
  if (res.code !== 0) {
    throw new DeskError(
      "SCREENCAPTURE_ERROR",
      res.stderr.trim() || "screencapture failed (check Screen Recording permission in System Settings)",
    );
  }

  let coordinateSpace: "logical-points-1to1" | "native-pixels" = "native-pixels";
  let imageWidth = Math.round(logicalBounds.width * scaleFactor);
  let imageHeight = Math.round(logicalBounds.height * scaleFactor);

  if (!opts.nativeRes && scaleFactor > 1 && logicalBounds.width > 0 && logicalBounds.height > 0) {
    const targetW = Math.round(logicalBounds.width);
    const targetH = Math.round(logicalBounds.height);
    const sips = await execCmd("/usr/bin/sips", ["-z", String(targetH), String(targetW), outPath], { timeoutMs: 10_000 });
    if (sips.code === 0) {
      imageWidth = targetW;
      imageHeight = targetH;
      coordinateSpace = "logical-points-1to1";
    }
  } else if (scaleFactor === 1) {
    imageWidth = Math.round(logicalBounds.width);
    imageHeight = Math.round(logicalBounds.height);
    coordinateSpace = "logical-points-1to1";
  }

  const bytes = statSync(outPath).size;
  return {
    path: outPath,
    bytes,
    logicalBounds,
    imageWidth,
    imageHeight,
    scaleFactor,
    coordinateSpace,
  };
}

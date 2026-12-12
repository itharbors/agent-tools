import { unlinkSync } from "node:fs";
import { type ParsedCliArgs } from "../../../shared/lib/args.ts";
import { callNative } from "../../../shared/lib/native.ts";
import { DeskError } from "../../../shared/lib/output.ts";
import { captureScreen } from "../../../shared/lib/screen-capture.ts";

export interface OcrItem {
  text: string;
  confidence: number;
  x: number;
  y: number;
  width: number;
  height: number;
  centerX: number;
  centerY: number;
}

export interface OcrResult {
  imageWidth: number;
  imageHeight: number;
  logicalBounds: { x: number; y: number; width: number; height: number };
  count: number;
  text: string;
  items: OcrItem[];
  imagePath?: string;
}

export async function ocrImage(opts: {
  image: string;
  lang?: string;
  level?: string;
  minConfidence?: number;
  originX?: number;
  originY?: number;
  logicalWidth?: number;
  logicalHeight?: number;
}): Promise<OcrResult> {
  const nativeArgs = ["ocr", "--image", opts.image];
  if (opts.lang) nativeArgs.push("--lang", opts.lang);
  if (opts.level) nativeArgs.push("--level", opts.level);
  if (opts.minConfidence !== undefined) nativeArgs.push("--min-confidence", String(opts.minConfidence));
  if (opts.originX !== undefined) nativeArgs.push("--origin-x", String(opts.originX));
  if (opts.originY !== undefined) nativeArgs.push("--origin-y", String(opts.originY));
  if (opts.logicalWidth !== undefined) nativeArgs.push("--logical-width", String(opts.logicalWidth));
  if (opts.logicalHeight !== undefined) nativeArgs.push("--logical-height", String(opts.logicalHeight));
  return await callNative<OcrResult>(nativeArgs, { timeoutMs: 30_000 });
}

async function ocrScreen(args: ParsedCliArgs): Promise<OcrResult> {
  const shot = await captureScreen({
    out: args.str("out"),
    display: args.int("display"),
    region: args.str("region"),
    windowId: args.int("window-id"),
    app: args.str("app"),
    nativeRes: true,
  });
  try {
    const res = await ocrImage({
      image: shot.path,
      lang: args.str("lang"),
      level: args.str("level"),
      minConfidence: args.num("min-confidence"),
      originX: shot.logicalBounds.x,
      originY: shot.logicalBounds.y,
      logicalWidth: shot.logicalBounds.width,
      logicalHeight: shot.logicalBounds.height,
    });
    if (args.str("out")) res.imagePath = shot.path;
    return res;
  } finally {
    if (!args.str("out")) {
      try {
        unlinkSync(shot.path);
      } catch {}
    }
  }
}

export async function handleOcrCommand(args: ParsedCliArgs): Promise<unknown> {
  const sub = args.positionals[0] ?? "screen";

  switch (sub) {
    case "image": {
      const image = args.str("image") ?? args.positionals[1];
      if (!image) throw new DeskError("INVALID_ARGS", "computer-use ocr image requires <path>");
      return await ocrImage({
        image,
        lang: args.str("lang"),
        level: args.str("level"),
        minConfidence: args.num("min-confidence"),
        originX: args.num("origin-x"),
        originY: args.num("origin-y"),
        logicalWidth: args.num("logical-width"),
        logicalHeight: args.num("logical-height"),
      });
    }

    case "screen":
      return await ocrScreen(args);

    case "find":
    case "click": {
      const query = args.str("text") ?? args.str("query") ?? args.positionals[1];
      if (!query) throw new DeskError("INVALID_ARGS", `computer-use ocr ${sub} requires a text query`);
      const res = args.str("image")
        ? await ocrImage({
            image: args.str("image")!,
            lang: args.str("lang"),
            level: args.str("level"),
            minConfidence: args.num("min-confidence"),
          })
        : await ocrScreen(args);
      const q = query.toLowerCase();
      const matches = res.items.filter((it) => it.text.toLowerCase().includes(q));
      if (sub === "find") {
        return { query, count: matches.length, matches };
      }
      const idx = args.int("index") ?? 0;
      const target = matches[idx];
      if (!target) {
        throw new DeskError("OCR_TEXT_NOT_FOUND", `Text "${query}" not found on screen`, {
          detectedSample: res.items.slice(0, 20).map((i) => i.text),
        });
      }
      const click = await callNative([
        "mouse",
        "click",
        "--x",
        String(target.centerX),
        "--y",
        String(target.centerY),
        "--button",
        args.str("button") ?? "left",
        "--count",
        String(args.int("count") ?? 1),
      ]);
      return { query, matched: target, click };
    }

    default:
      throw new DeskError("INVALID_ARGS", "computer-use ocr supports: screen | image <path> | find <text> | click <text>");
  }
}

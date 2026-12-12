import { type ParsedCliArgs } from "../../../shared/lib/args.ts";
import { callNative } from "../../../shared/lib/native.ts";
import { DeskError } from "../../../shared/lib/output.ts";
import { currentPlatform } from "../../../shared/lib/platform.ts";
import { getDisplays } from "../../../shared/lib/screen-capture.ts";

export async function handleWindowCommand(args: ParsedCliArgs): Promise<unknown> {
  const sub = args.positionals[0] ?? "list";

  switch (sub) {
    case "list": {
      const nativeArgs = ["windows", "list"];
      if (args.str("app")) nativeArgs.push("--app", args.str("app")!);
      if (args.int("pid") !== undefined) nativeArgs.push("--pid", String(args.int("pid")));
      if (args.bool("all")) nativeArgs.push("--all");
      return await callNative(nativeArgs);
    }

    case "focus": {
      const nativeArgs = ["windows", "focus"];
      const app = args.str("app") ?? args.positionals[1];
      if (app) nativeArgs.push("--app", app);
      if (args.int("pid") !== undefined) nativeArgs.push("--pid", String(args.int("pid")));
      if (args.str("title")) nativeArgs.push("--title", args.str("title")!);
      if (args.int("index") !== undefined) nativeArgs.push("--index", String(args.int("index")));
      return await callNative(nativeArgs);
    }

    case "move":
    case "resize": {
      const nativeArgs = ["windows", "move"];
      if (args.str("app")) nativeArgs.push("--app", args.str("app")!);
      if (args.int("pid") !== undefined) nativeArgs.push("--pid", String(args.int("pid")));
      if (args.str("title")) nativeArgs.push("--title", args.str("title")!);
      if (args.int("index") !== undefined) nativeArgs.push("--index", String(args.int("index")));
      if (args.num("x") !== undefined) nativeArgs.push("--x", String(args.num("x")));
      if (args.num("y") !== undefined) nativeArgs.push("--y", String(args.num("y")));
      if (args.num("width") !== undefined) nativeArgs.push("--width", String(args.num("width")));
      if (args.num("height") !== undefined) nativeArgs.push("--height", String(args.num("height")));
      return await callNative(nativeArgs);
    }

    case "tile": {
      const preset = (args.str("preset") ?? args.positionals[1] ?? "maximize").toLowerCase();
      const displays = await getDisplays();
      const targetDisplay = args.int("display")
        ? displays.find((d) => d.index === args.int("display")) ?? displays[0]
        : displays.find((d) => d.isMain) ?? displays[0];
      if (!targetDisplay) throw new DeskError("DISPLAY_ERROR", "No active display found");

      const platform = currentPlatform();
      const topBar = platform === "darwin" ? 28 : 0;
      const bottomBar = platform === "win32" ? 48 : 0;
      const dx = targetDisplay.x;
      const dy = targetDisplay.y + topBar;
      const dw = targetDisplay.width;
      const dh = targetDisplay.height - topBar - bottomBar;

      let rect: { x: number; y: number; width: number; height: number };
      switch (preset) {
        case "left":
          rect = { x: dx, y: dy, width: Math.round(dw / 2), height: dh };
          break;
        case "right":
          rect = { x: dx + Math.round(dw / 2), y: dy, width: Math.round(dw / 2), height: dh };
          break;
        case "top":
          rect = { x: dx, y: dy, width: dw, height: Math.round(dh / 2) };
          break;
        case "bottom":
          rect = { x: dx, y: dy + Math.round(dh / 2), width: dw, height: Math.round(dh / 2) };
          break;
        case "center":
          rect = {
            x: dx + Math.round(dw * 0.125),
            y: dy + Math.round(dh * 0.1),
            width: Math.round(dw * 0.75),
            height: Math.round(dh * 0.8),
          };
          break;
        case "max":
        case "maximize":
        case "full":
          rect = { x: dx, y: dy, width: dw, height: dh };
          break;
        default:
          throw new DeskError("INVALID_ARGS", "tile preset must be: left | right | top | bottom | center | maximize");
      }

      const nativeArgs = [
        "windows",
        "move",
        "--x",
        String(rect.x),
        "--y",
        String(rect.y),
        "--width",
        String(rect.width),
        "--height",
        String(rect.height),
      ];
      if (args.str("app")) nativeArgs.push("--app", args.str("app")!);
      if (args.int("pid") !== undefined) nativeArgs.push("--pid", String(args.int("pid")));
      if (args.str("title")) nativeArgs.push("--title", args.str("title")!);
      return await callNative(nativeArgs);
    }

    default:
      throw new DeskError("INVALID_ARGS", "window supports: list | focus | move | tile <left|right|top|bottom|center|maximize>");
  }
}

import { parseCliArgs, type ParsedCliArgs } from "../../../shared/lib/args.ts";
import { runToolCli } from "../../../shared/lib/cli-runner.ts";
import { DeskError } from "../../../shared/lib/output.ts";
import { captureScreen, getDisplays } from "../../../shared/lib/screen-capture.ts";
import { handleKeyboardCommand } from "./keyboard.ts";
import { handleMouseCommand } from "./mouse.ts";
import { handleOcrCommand } from "./ocr.ts";

function shiftSubArgs(argv: string[], token: string): ParsedCliArgs {
  const idx = argv.indexOf(token);
  const next = idx === -1 ? argv : [...argv.slice(0, idx), ...argv.slice(idx + 1)];
  return parseCliArgs(next);
}

const HELP = {
  name: "computer-use",
  description: "Cross-platform visual & input fallback (macOS, Windows, Linux): 1:1 logical-coordinate screenshots, local OCR & click-by-text, mouse, and keyboard simulation",
  usage: "computer-use <command> [options] [--compact]",
  commands: [
    "displays                                      List active displays & scale factors",
    "screenshot [--out path] [--app] [--region]    Capture PNG normalized 1:1 to logical mouse coords",
    "ocr screen|image|find|click                   Local OCR (macOS Vision / Windows WinRT / Linux Tesseract)",
    "mouse pos|move|click|double-click|right-click|down|up|drag|scroll",
    "keyboard press <combo> | type <text|--stdin>",
    "Shortcuts: pos, move, click, double-click, right-click, drag, scroll, press, type, click-text",
  ],
};

export async function main(argv: string[]): Promise<void> {
  await runToolCli(argv, async (args) => {
    const cmd = args.positionals[0];
    if (!cmd || cmd === "help" || (args.bool("help") && args.positionals.length === 0)) {
      return HELP;
    }

    switch (cmd) {
      case "displays":
        return { displays: await getDisplays() };

      case "screenshot":
      case "capture":
      case "screen": {
        const sub = cmd === "screen" ? shiftSubArgs(argv, cmd) : args;
        if (cmd === "screen" && sub.positionals[0] === "displays") {
          return { displays: await getDisplays() };
        }
        const outPos = cmd === "screen" ? sub.positionals[1] : args.positionals[1];
        return await captureScreen({
          out: sub.str("out") ?? outPos,
          display: sub.int("display"),
          region: sub.str("region"),
          windowId: sub.int("window-id"),
          app: sub.str("app"),
          nativeRes: sub.bool("native-res"),
        });
      }

      case "ocr":
        return await handleOcrCommand(shiftSubArgs(argv, cmd));

      case "click-text": {
        const sub = shiftSubArgs(argv, cmd);
        return await handleOcrCommand(parseCliArgs(["click", ...sub.positionals, ...Object.entries(sub.flags).flatMap(([k, v]) => (v === true ? [`--${k}`] : [`--${k}`, String(v)]))]));
      }

      case "mouse":
        return await handleMouseCommand(shiftSubArgs(argv, cmd));

      case "keyboard":
      case "key":
        return await handleKeyboardCommand(shiftSubArgs(argv, cmd));

      case "pos":
      case "move":
      case "click":
      case "double-click":
      case "right-click":
      case "down":
      case "up":
      case "drag":
      case "scroll":
        return await handleMouseCommand(args);

      case "press":
      case "hotkey":
      case "type":
        return await handleKeyboardCommand(args);

      default:
        throw new DeskError("UNKNOWN_COMMAND", `Unknown computer-use command: ${cmd}. Run \`computer-use help\`.`);
    }
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main(process.argv.slice(2));
}

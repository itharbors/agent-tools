import { parseCliArgs, type ParsedCliArgs } from "../../../shared/lib/args.ts";
import { runToolCli } from "../../../shared/lib/cli-runner.ts";
import { DeskError } from "../../../shared/lib/output.ts";
import { handleAppCommand } from "./app.ts";
import { handleClipboardCommand } from "./clipboard.ts";
import { handleDoctorCommand } from "./doctor.ts";
import { handleUiTreeCommand } from "./ui.ts";
import { handleWindowCommand } from "./window.ts";

function shiftSubArgs(argv: string[], token: string): ParsedCliArgs {
  const idx = argv.indexOf(token);
  const next = idx === -1 ? argv : [...argv.slice(0, idx), ...argv.slice(idx + 1)];
  return parseCliArgs(next);
}

const HELP = {
  name: "desktop-ctl",
  description: "Cross-platform desktop & native UI control (macOS, Windows, Linux): apps, windows, clipboard, native UI accessibility tree, and doctor",
  usage: "desktop-ctl <doctor|app|window|clipboard|ui> [subcommand] [options] [--compact]",
  domains: {
    doctor: "Check platform bridge, permissions, helper binaries, Chrome installation, and displays",
    app: "list | frontmost | activate | launch | quit | hide | open | notify (+ macOS: shortcut | applescript | jxa | finder-selection)",
    window: "list | focus | move | tile <left|right|top|bottom|center|maximize>",
    clipboard: "get | set | set-image | save-image | clear",
    ui: "tree | find | click | action | set (macOS AXUIElement, Windows UIAutomation, Linux AT-SPI2; alias: ax)",
  },
};

export async function main(argv: string[]): Promise<void> {
  await runToolCli(argv, async (args) => {
    const domain = args.positionals[0];
    if (!domain || domain === "help" || (args.bool("help") && args.positionals.length === 0)) {
      return HELP;
    }
    const subArgs = shiftSubArgs(argv, domain);
    switch (domain) {
      case "doctor":
        return await handleDoctorCommand(subArgs);
      case "app":
      case "apps":
        return await handleAppCommand(subArgs);
      case "window":
      case "windows":
        return await handleWindowCommand(subArgs);
      case "clipboard":
      case "clip":
        return await handleClipboardCommand(subArgs);
      case "ui":
      case "ax":
        return await handleUiTreeCommand(subArgs);
      default:
        throw new DeskError("UNKNOWN_DOMAIN", `Unknown desktop-ctl domain: ${domain}. Run \`desktop-ctl help\`.`);
    }
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main(process.argv.slice(2));
}

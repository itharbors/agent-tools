import { readStdin } from "../../../shared/lib/args.ts";
import { runToolCli } from "../../../shared/lib/cli-runner.ts";
import { DeskError } from "../../../shared/lib/output.ts";
import {
  listSessions,
  readSession,
  sendKeyToSession,
  sendToSession,
  startSession,
  stopSession,
  waitForSession,
} from "./sessions.ts";

const HELP = {
  name: "term-ctl",
  description: "Cross-platform persistent interactive terminal (PTY) & background process controller for AI agents",
  usage: "term-ctl <start|list|read|send|key|wait|stop> [options] [--compact]",
  commands: [
    "start [--name id] [--cwd dir] [--no-pty] <command>   Start persistent PTY/background session",
    "list                                                 List running and recent sessions",
    "read [--name id] [--tail 80] [--since N] [--grep p]  Read clean terminal output & partial prompts",
    "send [--name id] (<text> | --stdin) [--no-enter]     Send command/input line to session",
    "key [--name id] <ctrl+c|ctrl+d|enter|tab|up|down...> Send control key or arrow sequence",
    "wait [--name id] (--text s | --regex r | --exit)     Wait until output matches or session exits",
    "stop [--name id | --all-sessions] [--force]          Terminate session(s) cleanly",
  ],
};

export async function main(argv: string[]): Promise<void> {
  await runToolCli(argv, async (args) => {
    const sub = args.positionals[0];
    if (!sub || sub === "help" || (args.bool("help") && args.positionals.length === 0)) {
      return HELP;
    }

    switch (sub) {
      case "start": {
        const command = args.str("cmd") ?? args.positionals.slice(1).join(" ");
        if (!command) throw new DeskError("INVALID_ARGS", "term-ctl start requires a command string");
        const envMap: Record<string, string> = {};
        if (args.str("env")) {
          for (const pair of args.str("env")!.split(",")) {
            const eq = pair.indexOf("=");
            if (eq > 0) envMap[pair.slice(0, eq).trim()] = pair.slice(eq + 1);
          }
        }
        return await startSession({
          name: args.str("name"),
          command,
          cwd: args.str("cwd"),
          env: envMap,
          usePty: !args.bool("no-pty"),
          cols: args.int("cols"),
          rows: args.int("rows"),
        });
      }

      case "list":
      case "ls":
        return await listSessions();

      case "read":
      case "logs": {
        const name = args.str("name") ?? args.positionals[1];
        if (!name) throw new DeskError("INVALID_ARGS", "term-ctl read requires --name <session> (or positional session name)");
        return await readSession({
          name,
          tail: args.int("tail"),
          since: args.int("since"),
          grep: args.str("grep"),
          raw: args.bool("raw"),
        });
      }

      case "send":
      case "write": {
        const name = args.str("name") ?? (args.positionals.length >= 3 || args.bool("stdin") ? args.positionals[1] : undefined);
        if (!name) throw new DeskError("INVALID_ARGS", "term-ctl send requires --name <session>");
        const textPos = args.str("name") ? args.positionals.slice(1).join(" ") : args.positionals.slice(2).join(" ");
        const text = args.bool("stdin") ? await readStdin() : (args.str("text") ?? textPos);
        return await sendToSession({
          name,
          text,
          pressEnter: !args.bool("no-enter"),
        });
      }

      case "key": {
        const name = args.str("name") ?? (args.positionals.length >= 3 ? args.positionals[1] : undefined);
        const keySpec = args.str("key") ?? (args.str("name") ? args.positionals[1] : args.positionals[2]);
        if (!name || !keySpec) throw new DeskError("INVALID_ARGS", "term-ctl key requires --name <session> <key>");
        return await sendKeyToSession(name, keySpec);
      }

      case "wait": {
        const name = args.str("name") ?? args.positionals[1];
        if (!name) throw new DeskError("INVALID_ARGS", "term-ctl wait requires --name <session>");
        const text = args.str("text");
        const regex = args.str("regex");
        const waitForExit = args.bool("exit");
        if (!text && !regex && !waitForExit) {
          throw new DeskError("INVALID_ARGS", "term-ctl wait requires --text, --regex, or --exit");
        }
        return await waitForSession({
          name,
          text,
          regex,
          waitForExit,
          since: args.int("since"),
          timeoutMs: args.int("timeout-ms"),
        });
      }

      case "stop":
      case "kill": {
        const name = args.str("name") ?? args.positionals[1];
        return await stopSession({
          name,
          force: args.bool("force"),
          all: args.bool("all-sessions") || args.bool("all"),
        });
      }

      default:
        throw new DeskError("INVALID_ARGS", `Unknown term-ctl subcommand: ${sub}. Run \`term-ctl help\`.`);
    }
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main(process.argv.slice(2));
}

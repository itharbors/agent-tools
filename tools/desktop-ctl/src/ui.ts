import { type ParsedCliArgs, readStdin } from "../../../shared/lib/args.ts";
import { callNative } from "../../../shared/lib/native.ts";
import { DeskError } from "../../../shared/lib/output.ts";

function appendTargetFlags(nativeArgs: string[], args: ParsedCliArgs): void {
  if (args.str("app")) nativeArgs.push("--app", args.str("app")!);
  if (args.int("pid") !== undefined) nativeArgs.push("--pid", String(args.int("pid")));
  if (args.bool("whole-app")) nativeArgs.push("--whole-app");
  if (args.str("path")) nativeArgs.push("--path", args.str("path")!);
  if (args.str("role")) nativeArgs.push("--role", args.str("role")!);
  if (args.str("title")) nativeArgs.push("--title", args.str("title")!);
  if (args.str("text")) nativeArgs.push("--text", args.str("text")!);
  if (args.int("index") !== undefined) nativeArgs.push("--index", String(args.int("index")));
  if (args.int("depth") !== undefined) nativeArgs.push("--depth", String(args.int("depth")));
}

export async function handleUiTreeCommand(args: ParsedCliArgs): Promise<unknown> {
  const sub = args.positionals[0] ?? "tree";

  switch (sub) {
    case "tree": {
      const nativeArgs = ["ax", "tree"];
      if (args.str("app")) nativeArgs.push("--app", args.str("app")!);
      if (args.int("pid") !== undefined) nativeArgs.push("--pid", String(args.int("pid")));
      if (args.int("depth") !== undefined) nativeArgs.push("--depth", String(args.int("depth")));
      if (args.int("max-nodes") !== undefined) nativeArgs.push("--max-nodes", String(args.int("max-nodes")));
      if (args.bool("interactive")) nativeArgs.push("--interactive");
      if (args.bool("whole-app")) nativeArgs.push("--whole-app");
      return await callNative(nativeArgs);
    }

    case "find": {
      const nativeArgs = ["ax", "find"];
      appendTargetFlags(nativeArgs, args);
      if (!args.str("text") && !args.str("title") && !args.str("role") && args.positionals[1]) {
        nativeArgs.push("--text", args.positionals[1]);
      }
      if (args.int("max-results") !== undefined) nativeArgs.push("--max-results", String(args.int("max-results")));
      return await callNative(nativeArgs);
    }

    case "click":
    case "action": {
      const nativeArgs = ["ax", "action", "--action", args.str("action") ?? "AXPress"];
      appendTargetFlags(nativeArgs, args);
      if (!args.str("path") && !args.str("text") && !args.str("title") && !args.str("role") && args.positionals[1]) {
        nativeArgs.push("--title", args.positionals[1]);
      }
      try {
        return await callNative(nativeArgs);
      } catch (err) {
        if (
          args.bool("fallback-click") &&
          err instanceof DeskError &&
          err.code === "AX_ACTION_FAILED" &&
          err.details &&
          typeof err.details === "object"
        ) {
          const el = (err.details as { element?: { frame?: { centerX?: number; centerY?: number } } }).element;
          const cx = el?.frame?.centerX;
          const cy = el?.frame?.centerY;
          if (typeof cx === "number" && typeof cy === "number") {
            const clickRes = await callNative(["mouse", "click", "--x", String(cx), "--y", String(cy)]);
            return { fallbackClicked: true, click: clickRes, element: el };
          }
        }
        throw err;
      }
    }

    case "set": {
      const nativeArgs = ["ax", "set", "--stdin"];
      appendTargetFlags(nativeArgs, args);
      if (args.bool("focus")) nativeArgs.push("--focus");
      const value = args.bool("stdin") ? await readStdin() : (args.str("value") ?? args.positionals[1]);
      if (value === undefined) throw new DeskError("INVALID_ARGS", "ui set requires --value or --stdin");
      return await callNative(nativeArgs, { stdin: value });
    }

    default:
      throw new DeskError("INVALID_ARGS", "ui supports: tree | find | click | action | set");
  }
}

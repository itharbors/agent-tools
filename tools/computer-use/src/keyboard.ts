import { type ParsedCliArgs, readStdin } from "../../../shared/lib/args.ts";
import { callNative } from "../../../shared/lib/native.ts";
import { DeskError } from "../../../shared/lib/output.ts";
import { pasteModifier } from "../../../shared/lib/platform.ts";

const MODIFIER_NAMES = new Set(["cmd", "command", "meta", "super", "shift", "alt", "opt", "option", "ctrl", "control", "fn"]);

function parseCombo(spec: string): { key: string; modifiers: string[] } {
  const parts = spec
    .split("+")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) {
    throw new DeskError("INVALID_ARGS", "Empty key specification");
  }
  const key = parts[parts.length - 1];
  const modifiers = parts.slice(0, -1).map((m) => m.toLowerCase());
  for (const m of modifiers) {
    if (!MODIFIER_NAMES.has(m)) {
      throw new DeskError("INVALID_MODIFIER", `Unknown modifier key: ${m}`);
    }
  }
  return { key, modifiers };
}

export async function typeViaPaste(text: string, restoreClipboard = true): Promise<{ method: "paste"; length: number }> {
  let prevText: string | null = null;
  if (restoreClipboard) {
    try {
      const cur = await callNative<{ text?: string | null }>(["clipboard", "get"]);
      if (typeof cur.text === "string") prevText = cur.text;
    } catch {}
  }

  await callNative(["clipboard", "set", "--stdin"], { stdin: text });
  await new Promise((r) => setTimeout(r, 40));
  await callNative(["keyboard", "press", "--key", "v", "--modifiers", pasteModifier()]);
  await new Promise((r) => setTimeout(r, 140));

  if (restoreClipboard && prevText !== null) {
    try {
      await callNative(["clipboard", "set", "--stdin"], { stdin: prevText });
    } catch {}
  }
  return { method: "paste", length: text.length };
}

export async function handleKeyboardCommand(args: ParsedCliArgs): Promise<unknown> {
  const sub = args.positionals[0];
  if (!sub) {
    throw new DeskError("INVALID_ARGS", "keyboard requires: press <combo> | type <text>");
  }

  switch (sub) {
    case "press":
    case "hotkey": {
      const combo = args.str("key") ?? args.positionals[1];
      if (!combo) throw new DeskError("INVALID_ARGS", "keyboard press requires a key or combo like 'cmd+c', 'enter', 'cmd+shift+p'");
      const parsed = args.str("modifiers")
        ? { key: combo, modifiers: args.str("modifiers")!.split(",").map((s) => s.trim()).filter(Boolean) }
        : parseCombo(combo);
      const nativeArgs = ["keyboard", "press", "--key", parsed.key];
      if (parsed.modifiers.length > 0) {
        nativeArgs.push("--modifiers", parsed.modifiers.join(","));
      }
      if (args.int("repeat") !== undefined) {
        nativeArgs.push("--repeat", String(args.int("repeat")));
      }
      return await callNative(nativeArgs);
    }

    case "type": {
      const text = args.bool("stdin") ? await readStdin() : (args.str("text") ?? args.positionals.slice(1).join(" "));
      if (text === undefined || text === "") {
        throw new DeskError("INVALID_ARGS", "keyboard type requires text or --stdin");
      }
      const requestedMethod = (args.str("method") ?? "auto").toLowerCase();
      const usePaste =
        requestedMethod === "paste" ||
        (requestedMethod === "auto" && (text.includes("\n") || text.length > 80));

      if (usePaste) {
        const restore = !args.bool("no-restore-clipboard");
        return await typeViaPaste(text, restore);
      }

      const nativeArgs = ["keyboard", "type", "--stdin"];
      if (args.int("delay-ms") !== undefined) {
        nativeArgs.push("--delay-ms", String(args.int("delay-ms")));
      }
      const res = await callNative<Record<string, unknown>>(nativeArgs, { stdin: text });
      return { method: "unicode", ...res };
    }

    default:
      throw new DeskError("INVALID_ARGS", `Unknown keyboard subcommand: ${sub}`);
  }
}

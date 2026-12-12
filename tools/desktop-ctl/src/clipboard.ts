import { type ParsedCliArgs, readStdin } from "../../../shared/lib/args.ts";
import { callNative } from "../../../shared/lib/native.ts";
import { DeskError } from "../../../shared/lib/output.ts";

export async function handleClipboardCommand(args: ParsedCliArgs): Promise<unknown> {
  const sub = args.positionals[0] ?? "get";
  switch (sub) {
    case "get":
      return await callNative(["clipboard", "get"]);
    case "set": {
      const text = args.bool("stdin") ? await readStdin() : (args.str("text") ?? args.positionals.slice(1).join(" "));
      return await callNative(["clipboard", "set", "--stdin"], { stdin: text });
    }
    case "set-image": {
      const path = args.str("path") ?? args.positionals[1];
      if (!path) throw new DeskError("INVALID_ARGS", "clipboard set-image requires <path>");
      return await callNative(["clipboard", "set-image", "--path", path]);
    }
    case "save-image": {
      const path = args.str("path") ?? args.positionals[1];
      if (!path) throw new DeskError("INVALID_ARGS", "clipboard save-image requires <path>");
      return await callNative(["clipboard", "save-image", "--path", path]);
    }
    case "clear":
      return await callNative(["clipboard", "clear"]);
    default:
      throw new DeskError("INVALID_ARGS", "clipboard supports: get | set | set-image | save-image | clear");
  }
}

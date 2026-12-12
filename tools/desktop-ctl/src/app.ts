import { type ParsedCliArgs, readStdin } from "../../../shared/lib/args.ts";
import { execCmd, runOsascript } from "../../../shared/lib/exec.ts";
import { callNative } from "../../../shared/lib/native.ts";
import { DeskError } from "../../../shared/lib/output.ts";
import { currentPlatform } from "../../../shared/lib/platform.ts";

export async function handleAppCommand(args: ParsedCliArgs): Promise<unknown> {
  const sub = args.positionals[0] ?? "list";
  const platform = currentPlatform();

  switch (sub) {
    case "list":
      return await callNative(["apps", "list", ...(args.bool("all") ? ["--all"] : [])]);

    case "frontmost":
    case "active":
      return await callNative(["apps", "frontmost"]);

    case "activate":
    case "focus": {
      const name = args.str("name") ?? args.str("app") ?? args.positionals[1];
      const nativeArgs = ["apps", "activate"];
      if (name) nativeArgs.push("--name", name);
      if (args.str("bundle-id")) nativeArgs.push("--bundle-id", args.str("bundle-id")!);
      if (args.int("pid") !== undefined) nativeArgs.push("--pid", String(args.int("pid")));
      return await callNative(nativeArgs);
    }

    case "launch": {
      const name = args.str("name") ?? args.str("app") ?? args.positionals[1];
      const nativeArgs = ["apps", "launch"];
      if (name) nativeArgs.push("--name", name);
      if (args.str("bundle-id")) nativeArgs.push("--bundle-id", args.str("bundle-id")!);
      if (args.bool("background")) nativeArgs.push("--background");
      return await callNative(nativeArgs);
    }

    case "quit": {
      const name = args.str("name") ?? args.str("app") ?? args.positionals[1];
      const nativeArgs = ["apps", "quit"];
      if (name) nativeArgs.push("--name", name);
      if (args.str("bundle-id")) nativeArgs.push("--bundle-id", args.str("bundle-id")!);
      if (args.int("pid") !== undefined) nativeArgs.push("--pid", String(args.int("pid")));
      if (args.bool("force")) nativeArgs.push("--force");
      return await callNative(nativeArgs);
    }

    case "hide": {
      const name = args.str("name") ?? args.str("app") ?? args.positionals[1];
      const nativeArgs = ["apps", "hide"];
      if (name) nativeArgs.push("--name", name);
      if (args.str("bundle-id")) nativeArgs.push("--bundle-id", args.str("bundle-id")!);
      if (args.int("pid") !== undefined) nativeArgs.push("--pid", String(args.int("pid")));
      return await callNative(nativeArgs);
    }

    case "open": {
      const target = args.str("target") ?? args.positionals[1];
      if (!target) throw new DeskError("INVALID_ARGS", "app open requires a file path or URL");
      if (platform === "darwin") {
        const openArgs: string[] = [];
        if (args.str("app")) openArgs.push("-a", args.str("app")!);
        if (args.bool("background")) openArgs.push("-g");
        openArgs.push(target);
        const res = await execCmd("/usr/bin/open", openArgs);
        if (res.code !== 0) throw new DeskError("OPEN_ERROR", res.stderr.trim() || "open failed");
      } else if (platform === "win32") {
        const res = await execCmd("cmd.exe", ["/c", "start", "", target]);
        if (res.code !== 0) throw new DeskError("OPEN_ERROR", res.stderr.trim() || "start failed");
      } else {
        const res = await execCmd("xdg-open", [target]);
        if (res.code !== 0) throw new DeskError("OPEN_ERROR", res.stderr.trim() || "xdg-open failed");
      }
      return { opened: target, platform };
    }

    case "notify": {
      const message = args.str("message") ?? args.positionals[1];
      const title = args.str("title") ?? "desktop-ctl";
      if (!message) throw new DeskError("INVALID_ARGS", "app notify requires a message");
      if (platform === "darwin") {
        const script = `display notification ${JSON.stringify(message)} with title ${JSON.stringify(title)}`;
        await runOsascript(script, "AppleScript");
      } else if (platform === "win32") {
        const ps = `Add-Type -AssemblyName System.Windows.Forms; Add-Type -AssemblyName System.Drawing; $n = New-Object System.Windows.Forms.NotifyIcon; $n.Icon = [System.Drawing.SystemIcons]::Information; $n.Visible = $true; $n.ShowBalloonTip(3000, ${JSON.stringify(title)}, ${JSON.stringify(message)}, [System.Windows.Forms.ToolTipIcon]::Info); Start-Sleep -Milliseconds 500; $n.Dispose()`;
        await execCmd("powershell.exe", ["-NoProfile", "-Command", ps]);
      } else {
        const res = await execCmd("notify-send", [title, message]);
        if (res.code !== 0) throw new DeskError("NOTIFY_ERROR", res.stderr.trim() || "notify-send failed");
      }
      return { notified: true, title, message, platform };
    }

    // macOS-specific extras
    case "shortcut": {
      if (platform !== "darwin") throw new DeskError("UNSUPPORTED_PLATFORM", "app shortcut is macOS-only");
      const name = args.str("name") ?? args.positionals[1];
      if (!name) throw new DeskError("INVALID_ARGS", "app shortcut requires a shortcut name");
      const stdin = args.bool("stdin") ? await readStdin() : args.str("input");
      const res = await execCmd("/usr/bin/shortcuts", ["run", name], { stdin, timeoutMs: 60_000 });
      if (res.code !== 0) throw new DeskError("SHORTCUT_ERROR", res.stderr.trim() || "shortcuts run failed");
      return { name, output: res.stdout.trim() };
    }

    case "applescript":
    case "jxa": {
      if (platform !== "darwin") throw new DeskError("UNSUPPORTED_PLATFORM", `app ${sub} is macOS-only`);
      const lang = sub === "jxa" ? "JavaScript" : "AppleScript";
      const code = args.bool("stdin") ? await readStdin() : (args.str("code") ?? args.positionals.slice(1).join(" "));
      if (!code) throw new DeskError("INVALID_ARGS", `app ${sub} requires script code or --stdin`);
      const output = await runOsascript(code, lang, args.int("timeout-ms") ?? 20_000);
      return { language: lang, output };
    }

    case "finder-selection": {
      if (platform !== "darwin") throw new DeskError("UNSUPPORTED_PLATFORM", "finder-selection is macOS-only");
      const out = await runOsascript(
        `const Finder = Application("Finder"); JSON.stringify(Finder.selection().map(i => decodeURI(i.url()).replace(/^file:\\/\\//, "")));`,
        "JavaScript",
      );
      return { files: JSON.parse(out) as string[] };
    }

    default:
      throw new DeskError(
        "INVALID_ARGS",
        "app supports: list | frontmost | activate | launch | quit | hide | open | notify (+ macOS: shortcut | applescript | jxa | finder-selection)",
      );
  }
}

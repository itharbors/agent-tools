import { type ParsedCliArgs, readStdin } from "../../../shared/lib/args.ts";
import { DeskError, printOk } from "../../../shared/lib/output.ts";
import { currentPlatform, resolveChromeBinary } from "../../../shared/lib/platform.ts";
import {
  asActivateTab,
  asActiveTab,
  asClick,
  asCloseTab,
  asEval,
  asHtml,
  asListTabs,
  asMarkdown,
  asNavigate,
  asOpenTab,
  asReload,
  asSnapshot,
  asStatus,
  asText,
  asType,
} from "./applescript.ts";
import {
  callExtensionBridge,
  DEFAULT_BRIDGE_PORT,
  extensionScreenshot,
  getBridgeStatus,
  startBridgeServer,
} from "./bridge.ts";
import {
  cdpActivateTab,
  cdpAxTree,
  cdpClick,
  cdpCloseBrowser,
  cdpCloseTab,
  cdpEval,
  cdpHtml,
  cdpListTabs,
  cdpMarkdown,
  cdpNavigate,
  cdpOpenTab,
  cdpReload,
  cdpScreenshot,
  cdpSnapshot,
  cdpStatus,
  cdpText,
  cdpType,
  cdpWait,
  DEFAULT_CDP_PORT,
  launchChromeForCdp,
} from "./cdp.ts";
import { DEFAULT_MANAGED_PORT, DEFAULT_MANAGED_PROFILE, ensureManagedChrome, stopManagedChrome } from "./managed.ts";

export type ChromeMode = "auto" | "cdp" | "applescript" | "extension" | "managed";

function buildExtTabParams(tabSpec?: string): Record<string, unknown> {
  if (!tabSpec) return {};
  const asNum = Number(tabSpec);
  if (Number.isInteger(asNum) && String(asNum) === tabSpec) {
    return { tabId: asNum };
  }
  return { tabQuery: tabSpec };
}

async function resolveAutoMode(cdpPort: number, bridgePort: number): Promise<"extension" | "cdp" | "applescript"> {
  const bridge = await getBridgeStatus(bridgePort);
  if (bridge.running && bridge.extensionConnected) return "extension";
  const cdp = await cdpStatus(cdpPort);
  if (cdp.reachable) return "cdp";
  if (currentPlatform() === "darwin") {
    const as = await asStatus().catch(() => ({ running: false, windowCount: 0, tabCount: 0 }));
    if (as.running) return "applescript";
  }
  return "cdp";
}

export async function handleChromeCommand(args: ParsedCliArgs): Promise<unknown> {
  const sub = args.positionals[0];
  if (!sub || sub === "help") {
    return {
      usage: "chrome-ctl <subcommand> [--mode auto|cdp|applescript|extension|managed] [options]",
      subcommands: [
        "status               Check CDP 9222, Extension Bridge, Managed 9223, and AppleScript Chrome status",
        "launch               Launch Chrome with --remote-debugging-port (default 9222, isolated profile)",
        "stop                 Close Chrome debug instance (cdp or managed)",
        "tabs                 List open tabs",
        "active               Get currently active tab",
        "open <url>           Open a new tab",
        "close [--tab ...]    Close a tab",
        "activate --tab ...   Focus/switch to a tab",
        "navigate <url>       Navigate tab to URL",
        "reload               Reload tab",
        "text [--selector]    Extract visible text (supports @e1 ref)",
        "markdown [--selector] Convert live DOM into clean GFM Markdown (zero API key)",
        "html [--selector]    Extract outerHTML (supports @e1 ref)",
        "snapshot             Extract interactive elements with @e1/@e2 refs, selectors & rects",
        "ax                   Get CDP Accessibility tree (cdp/managed)",
        "click (@e1 | --selector | --text)",
        "type [@e1] (--text | --stdin) [--selector] [--submit]",
        "eval (<expr> | --stdin)",
        "wait (--selector | --text) [--timeout-ms 10000]",
        "screenshot [--out path] [--full-page]",
        "bridge start|status  Start or check the local Chrome Extension WS bridge (127.0.0.1:9333)",
      ],
    };
  }

  const cdpPort = args.int("port") ?? DEFAULT_CDP_PORT;
  const bridgePort = args.int("bridge-port") ?? DEFAULT_BRIDGE_PORT;
  const managedPort = args.int("managed-port") ?? DEFAULT_MANAGED_PORT;
  const requestedMode = ((args.str("mode") ?? "auto").toLowerCase()) as ChromeMode;

  if (sub === "bridge") {
    const action = args.positionals[1] ?? "status";
    if (action === "status") {
      return await getBridgeStatus(bridgePort);
    }
    if (action === "start") {
      const handle = await startBridgeServer(bridgePort);
      printOk(
        {
          started: true,
          httpUrl: `http://127.0.0.1:${handle.port}`,
          wsUrl: `ws://127.0.0.1:${handle.port}/ws`,
          note: "Keep this process running and load tools/chrome-ctl/extension/ in chrome://extensions (Developer mode).",
        },
        args.bool("compact"),
      );
      await new Promise<void>((resolve) => {
        const shutdown = async () => {
          await handle.close();
          resolve();
        };
        process.once("SIGINT", shutdown);
        process.once("SIGTERM", shutdown);
      });
      process.exit(0);
    }
    throw new DeskError("INVALID_ARGS", "chrome bridge supports: start | status");
  }

  if (sub === "status") {
    const platform = currentPlatform();
    const [cdp, managed, bridge, applescript] = await Promise.all([
      cdpStatus(cdpPort),
      cdpStatus(managedPort),
      getBridgeStatus(bridgePort),
      platform === "darwin"
        ? asStatus().catch(() => ({ running: false, windowCount: 0, tabCount: 0 }))
        : Promise.resolve({ supported: false }),
    ]);
    return { platform, chromeBinary: resolveChromeBinary(platform), cdp, managed, extensionBridge: bridge, applescript };
  }

  if (sub === "launch") {
    const isManaged = requestedMode === "managed";
    const port = isManaged ? managedPort : cdpPort;
    const userDataDir = args.str("profile") ?? (isManaged ? DEFAULT_MANAGED_PROFILE : undefined);
    return await launchChromeForCdp({
      port,
      userDataDir,
      url: args.str("url") ?? args.positionals[1],
      headless: args.bool("headless"),
    });
  }

  if (sub === "stop") {
    if (requestedMode === "managed") {
      return await stopManagedChrome(managedPort);
    }
    return await cdpCloseBrowser(cdpPort);
  }

  // Resolve effective mode
  let mode: Exclude<ChromeMode, "auto">;
  if (requestedMode === "auto") {
    mode = await resolveAutoMode(cdpPort, bridgePort);
  } else {
    mode = requestedMode;
  }
  if (mode === "applescript" && currentPlatform() !== "darwin") {
    throw new DeskError(
      "UNSUPPORTED_PLATFORM_MODE",
      `applescript mode is only available on macOS (current platform: ${currentPlatform()}). Use --mode cdp, --mode extension, or --mode managed.`,
    );
  }

  let effectivePort = cdpPort;
  if (mode === "managed") {
    const m = await ensureManagedChrome({
      port: managedPort,
      profileDir: args.str("profile"),
      headless: args.bool("headless"),
    });
    effectivePort = m.port;
  }

  const tabSpec = args.str("tab");
  const isCdpLike = mode === "cdp" || mode === "managed";

  switch (sub) {
    case "tabs": {
      if (isCdpLike) return { mode, port: effectivePort, tabs: await cdpListTabs(effectivePort) };
      if (mode === "extension") {
        const res = await callExtensionBridge<{ tabs: unknown[] }>("tabs", {}, bridgePort);
        return { mode, bridgePort, ...res };
      }
      return { mode, tabs: await asListTabs() };
    }

    case "active": {
      if (isCdpLike) {
        const tabs = await cdpListTabs(effectivePort);
        if (tabs.length === 0) throw new DeskError("NO_TABS", "No open tabs");
        return { mode, port: effectivePort, tab: tabs[0] };
      }
      if (mode === "extension") {
        return { mode, tab: await callExtensionBridge("active", {}, bridgePort) };
      }
      return { mode, tab: await asActiveTab() };
    }

    case "open": {
      const url = args.str("url") ?? args.positionals[1] ?? "about:blank";
      if (isCdpLike) return { mode, tab: await cdpOpenTab(effectivePort, url) };
      if (mode === "extension") {
        return { mode, tab: await callExtensionBridge("open", { url, active: !args.bool("background") }, bridgePort) };
      }
      return { mode, tab: await asOpenTab(url) };
    }

    case "close": {
      if (isCdpLike) return { mode, ...(await cdpCloseTab(effectivePort, tabSpec)) };
      if (mode === "extension") {
        return { mode, ...(await callExtensionBridge<Record<string, unknown>>("close", buildExtTabParams(tabSpec), bridgePort)) };
      }
      return { mode, ...(await asCloseTab(tabSpec)) };
    }

    case "activate": {
      if (isCdpLike) return { mode, tab: await cdpActivateTab(effectivePort, tabSpec) };
      if (mode === "extension") {
        return { mode, tab: await callExtensionBridge("activate", buildExtTabParams(tabSpec), bridgePort) };
      }
      return { mode, tab: await asActivateTab(tabSpec) };
    }

    case "navigate": {
      const url = args.str("url") ?? args.positionals[1];
      if (!url) throw new DeskError("INVALID_ARGS", "chrome navigate requires a URL");
      if (isCdpLike) return { mode, ...(await cdpNavigate(effectivePort, url, tabSpec)) };
      if (mode === "extension") {
        return { mode, ...(await callExtensionBridge<Record<string, unknown>>("navigate", { ...buildExtTabParams(tabSpec), url }, bridgePort)) };
      }
      return { mode, ...(await asNavigate(url, tabSpec)) };
    }

    case "reload": {
      if (isCdpLike) return { mode, ...(await cdpReload(effectivePort, tabSpec)) };
      if (mode === "extension") {
        return { mode, ...(await callExtensionBridge<Record<string, unknown>>("reload", buildExtTabParams(tabSpec), bridgePort)) };
      }
      return { mode, ...(await asReload(tabSpec)) };
    }

    case "text": {
      const selector = args.str("ref") ?? args.str("selector") ?? args.positionals[1];
      const maxLength = args.int("max-length") ?? 20_000;
      if (isCdpLike) return { mode, ...(await cdpText(effectivePort, { tab: tabSpec, selector, maxLength }) as object) };
      if (mode === "extension") {
        return { mode, ...(await callExtensionBridge<object>("text", { ...buildExtTabParams(tabSpec), selector, maxLength }, bridgePort)) };
      }
      return { mode, ...(await asText({ tab: tabSpec, selector, maxLength }) as object) };
    }

    case "markdown":
    case "md": {
      const selector = args.str("ref") ?? args.str("selector");
      const maxLength = args.int("max-length") ?? 30_000;
      const includeLinks = !args.bool("no-links");
      if (isCdpLike) {
        return { mode, ...(await cdpMarkdown(effectivePort, { tab: tabSpec, selector, maxLength, includeLinks }) as object) };
      }
      if (mode === "extension") {
        return {
          mode,
          ...(await callExtensionBridge<object>(
            "markdown",
            { ...buildExtTabParams(tabSpec), selector, maxLength, includeLinks },
            bridgePort,
          )),
        };
      }
      return { mode, ...(await asMarkdown({ tab: tabSpec, selector, maxLength, includeLinks }) as object) };
    }

    case "html": {
      const selector = args.str("ref") ?? args.str("selector") ?? args.positionals[1];
      const maxLength = args.int("max-length") ?? 50_000;
      if (isCdpLike) return { mode, ...(await cdpHtml(effectivePort, { tab: tabSpec, selector, maxLength }) as object) };
      if (mode === "extension") {
        return { mode, ...(await callExtensionBridge<object>("html", { ...buildExtTabParams(tabSpec), selector, maxLength }, bridgePort)) };
      }
      return { mode, ...(await asHtml({ tab: tabSpec, selector, maxLength }) as object) };
    }

    case "snapshot": {
      const maxElements = args.int("max-elements") ?? 150;
      if (isCdpLike) return { mode, ...(await cdpSnapshot(effectivePort, { tab: tabSpec, maxElements }) as object) };
      if (mode === "extension") {
        return { mode, ...(await callExtensionBridge<object>("snapshot", { ...buildExtTabParams(tabSpec), maxElements }, bridgePort)) };
      }
      return { mode, ...(await asSnapshot({ tab: tabSpec, maxElements }) as object) };
    }

    case "ax": {
      if (!isCdpLike) {
        throw new DeskError("UNSUPPORTED_MODE", "chrome ax requires --mode cdp or --mode managed");
      }
      return { mode, ...(await cdpAxTree(effectivePort, { tab: tabSpec, maxNodes: args.int("max-nodes") ?? 200 }) as object) };
    }

    case "click": {
      const posTarget = args.positionals[1];
      const isPosRef = Boolean(posTarget && /^@?e\d+$/i.test(posTarget.trim()));
      const selector = args.str("ref") ?? args.str("selector") ?? (isPosRef ? posTarget : undefined);
      const text = args.str("text") ?? (!selector && posTarget ? posTarget : undefined);
      const index = args.int("index") ?? 0;
      if (!selector && !text) {
        throw new DeskError("INVALID_ARGS", "chrome click requires @eN ref, --selector, or --text");
      }
      if (isCdpLike) return { mode, ...(await cdpClick(effectivePort, { tab: tabSpec, selector, text, index }) as object) };
      if (mode === "extension") {
        return { mode, ...(await callExtensionBridge<object>("click", { ...buildExtTabParams(tabSpec), selector, text, index }, bridgePort)) };
      }
      return { mode, ...(await asClick({ tab: tabSpec, selector, text, index }) as object) };
    }

    case "type":
    case "fill": {
      const pos1 = args.positionals[1];
      const pos1IsRef = Boolean(pos1 && /^@?e\d+$/i.test(pos1.trim()));
      const selector = args.str("ref") ?? args.str("selector") ?? (pos1IsRef ? pos1 : undefined);
      const positionalText = pos1IsRef ? args.positionals[2] : pos1;
      const text = args.bool("stdin") ? await readStdin() : (args.str("text") ?? positionalText);
      if (text === undefined) throw new DeskError("INVALID_ARGS", "chrome type requires --text (or `chrome-ctl type @e1 'text'`) or --stdin");
      const clear = args.has("append") ? false : true;
      const submit = args.bool("submit");
      if (isCdpLike) return { mode, ...(await cdpType(effectivePort, { tab: tabSpec, selector, text, clear, submit }) as object) };
      if (mode === "extension") {
        return { mode, ...(await callExtensionBridge<object>("type", { ...buildExtTabParams(tabSpec), selector, text, clear, submit }, bridgePort)) };
      }
      return { mode, ...(await asType({ tab: tabSpec, selector, text, clear, submit }) as object) };
    }

    case "eval": {
      const expr = args.bool("stdin") ? await readStdin() : (args.str("expr") ?? args.positionals.slice(1).join(" "));
      if (!expr) throw new DeskError("INVALID_ARGS", "chrome eval requires an expression or --stdin");
      if (isCdpLike) return { mode, ...(await cdpEval(effectivePort, expr, tabSpec)) };
      if (mode === "extension") {
        return { mode, ...(await callExtensionBridge<object>("eval", { ...buildExtTabParams(tabSpec), expression: expr }, bridgePort)) };
      }
      return { mode, ...(await asEval(expr, tabSpec)) };
    }

    case "wait": {
      const selector = args.str("selector");
      const text = args.str("text");
      const timeoutMs = args.int("timeout-ms") ?? 10_000;
      if (!selector && !text) throw new DeskError("INVALID_ARGS", "chrome wait requires --selector or --text");
      if (isCdpLike) return { mode, ...(await cdpWait(effectivePort, { tab: tabSpec, selector, text, timeoutMs })) };
      // Generic polling fallback for extension / applescript
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        const res =
          mode === "extension"
            ? ((await callExtensionBridge<{ text?: string }>("text", { ...buildExtTabParams(tabSpec), selector }, bridgePort).catch(() => null)) ?? null)
            : ((await asText({ tab: tabSpec, selector }).catch(() => null)) as { text?: string } | null);
        if (res && (!text || (res.text ?? "").includes(text))) {
          return { mode, matched: true, elapsedMs: Date.now() - start };
        }
        await new Promise((r) => setTimeout(r, 300));
      }
      throw new DeskError("WAIT_TIMEOUT", `Timed out after ${timeoutMs}ms`);
    }

    case "screenshot": {
      const out = args.str("out");
      if (isCdpLike) {
        return { mode, ...(await cdpScreenshot(effectivePort, { tab: tabSpec, out, fullPage: args.bool("full-page") })) };
      }
      if (mode === "extension") {
        return { mode, ...(await extensionScreenshot({ tab: tabSpec, out, bridgePort })) };
      }
      throw new DeskError(
        "UNSUPPORTED_MODE",
        "screenshot in applescript mode is not supported directly; use --mode cdp, --mode extension, or `computer-use screenshot --app 'Google Chrome'`",
      );
    }

    default:
      throw new DeskError("INVALID_ARGS", `Unknown chrome subcommand: ${sub}`);
  }
}

---
name: chrome-ctl
description: >-
  Cross-platform Google Chrome / Chromium control CLI (macOS, Windows, Linux) across 4 modes: CDP debug port 9222, unpacked MV3 Chrome Extension WebSocket bridge (port 9333), isolated Managed Chrome (port 9223), and macOS AppleScript/JXA. Features @e1/@e2 short element refs and zero-API-key DOM-to-Markdown conversion.
  Use this skill whenever a task involves inspecting, reading as Markdown, navigating, clicking, filling forms, running JS, or screenshotting web pages in Chrome.
---

# chrome-ctl — Cross-Platform Chrome Automation CLI

CLI: `chrome-ctl` (or `./bin/chrome-ctl` inside this skill directory).
Supported OS: **macOS, Windows, Linux** (auto-discovers Chrome/Chromium/Edge or respects `CHROME_BIN`).
All commands return JSON: `{"ok": true, "data": ...}` or `{"ok": false, "error": {"code", "message"}}`. Add `--compact` for one-line JSON.

## Operating Modes (`--mode`)

| Mode | Port / Channel | Platforms | When to use |
| --- | --- | --- | --- |
| `auto` (default) | Extension → CDP → AppleScript | All | Best default when any channel may be active |
| `cdp` | `127.0.0.1:9222` (`--port`) | macOS / Win / Linux | Full DevTools power (AX tree, full-page screenshots, `wait`). Start via `chrome-ctl launch` |
| `extension` | `127.0.0.1:9333` (`--bridge-port`) | macOS / Win / Linux | Deeply control user's **existing main Chrome** without 9222 (load `./extension/` + run `chrome-ctl bridge start`) |
| `managed` | `127.0.0.1:9223` (`--managed-port`) | macOS / Win / Linux | Isolated persistent profile (`~/.agent-tools/chrome-managed`), auto-launched without touching user's Chrome |
| `applescript` | Apple Events | macOS only | Zero-setup tab/URL control of running Chrome on macOS |

## Fast `@e1 / @e2` Ref Loop (Recommended)

`chrome-ctl snapshot` tags every visible interactive element with a deterministic short reference (`@e1`, `@e2`, ...):

```bash
chrome-ctl snapshot --compact                       # Returns elements with ref: "@e1", "@e2", ...
chrome-ctl type @e1 "user@example.com"              # Fill input @e1 directly
chrome-ctl click @e2                                # Click button @e2 directly
chrome-ctl markdown --compact                       # Read clean GFM Markdown of the page
```

## Commands

```bash
chrome-ctl status
chrome-ctl launch --port 9222 [--headless] [--url https://example.com] [--profile /path]
chrome-ctl stop [--mode cdp|managed]
chrome-ctl bridge start [--bridge-port 9333]
chrome-ctl bridge status [--bridge-port 9333]

chrome-ctl tabs [--mode ...]
chrome-ctl active [--mode ...]
chrome-ctl open https://example.com [--background]
chrome-ctl activate --tab "GitHub"
chrome-ctl navigate https://example.com [--tab 0]
chrome-ctl reload [--tab 0]
chrome-ctl close [--tab 0]

chrome-ctl snapshot [--max-elements 150] [--tab 0]
chrome-ctl markdown [--selector "article"] [--max-length 30000] [--no-links]
chrome-ctl text [--selector "main"] [--max-length 20000]
chrome-ctl html [--selector "#app"] [--max-length 50000]
chrome-ctl ax [--max-nodes 200]                     # cdp / managed
chrome-ctl screenshot [--out /tmp/page.png] [--full-page]

chrome-ctl click @e2                                # or: --selector "button.submit" | --text "Login"
chrome-ctl type @e1 "hello" [--submit] [--append]   # or: --selector "input[name=q]" --text "hello"
printf "multi\nline" | chrome-ctl type @e1 --stdin
chrome-ctl eval "document.title"
chrome-ctl wait --selector ".loaded" [--text "Done"] [--timeout-ms 10000]
```

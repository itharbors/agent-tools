---
name: chrome-ctl
description: >-
  Cross-platform Google Chrome / Chromium control CLI (macOS, Windows, Linux) across 4 modes: CDP debug port 9222, unpacked MV3 Chrome Extension WebSocket bridge (port 9333), isolated Managed Chrome (port 9223), and macOS AppleScript/JXA.
  Use this skill whenever a task involves inspecting, navigating, clicking, filling forms, running JS, or screenshotting web pages in Chrome.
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
chrome-ctl text [--selector "main"] [--max-length 20000]
chrome-ctl html [--selector "#app"] [--max-length 50000]
chrome-ctl ax [--max-nodes 200]                     # cdp / managed
chrome-ctl screenshot [--out /tmp/page.png] [--full-page]

chrome-ctl click --selector "button.submit"         # or: --text "Login" [--index 0]
chrome-ctl type --selector "input[name=q]" --text "hello" [--submit] [--append]
printf "multi\nline" | chrome-ctl type --selector "textarea" --stdin
chrome-ctl eval "document.title"
chrome-ctl wait --selector ".loaded" [--text "Done"] [--timeout-ms 10000]
```

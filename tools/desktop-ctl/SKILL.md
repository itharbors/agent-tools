---
name: desktop-ctl
description: >-
  Cross-platform desktop & native application control CLI (macOS, Windows, Linux): check environment & permissions (doctor), launch/activate/quit apps, list/focus/move/tile windows, read/write clipboard text & PNG images, and inspect/click/edit native UI accessibility trees (macOS AXUIElement, Windows UIAutomation, Linux AT-SPI2).
  Use this skill whenever a task needs OS window/app management, clipboard access, or structured native app UI control—preferring `desktop-ctl ui` over screenshots/mouse clicks.
---

# desktop-ctl — Cross-Platform System & Native UI Control

CLI: `desktop-ctl` (or `./bin/desktop-ctl` inside this skill directory).
Supported OS: **macOS** (`AXUIElement`/AppKit), **Windows** (`User32`/`.NET UIAutomation`), **Linux** (X11/Wayland/`AT-SPI2`).
All commands return JSON: `{"ok": true, "data": ...}` or `{"ok": false, "error": {"code", "message"}}`.

## Commands

```bash
# 1. Environment, permissions & missing helper check
desktop-ctl doctor [--prompt]

# 2. Applications & OS integration
desktop-ctl app list [--all]
desktop-ctl app frontmost
desktop-ctl app activate "Slack"                   # or --pid / --bundle-id
desktop-ctl app launch "notepad"                   # app name or executable
desktop-ctl app quit "notepad" [--force]
desktop-ctl app hide "Slack"
desktop-ctl app open "https://example.com"         # macOS open / Windows start / Linux xdg-open
desktop-ctl app notify "Task finished" --title "Agent"
# macOS-only extras:
desktop-ctl app finder-selection
desktop-ctl app shortcut "Shortcut Name"
desktop-ctl app applescript 'tell application "Finder" to get name of front window'
desktop-ctl app jxa 'Application("Finder").windows[0].name()'

# 3. Windows & tiling
desktop-ctl window list [--app "Chrome"] [--all]
desktop-ctl window focus --app "Chrome" [--title "GitHub"] [--index 0]
desktop-ctl window move --app "Notes" --x 100 --y 80 --width 900 --height 700
desktop-ctl window tile left --app "Chrome"        # left|right|top|bottom|center|maximize [--display 1]

# 4. Clipboard (text, PNG images, file paths)
desktop-ctl clipboard get
desktop-ctl clipboard set "plain text"
printf "multi\nline" | desktop-ctl clipboard set --stdin
desktop-ctl clipboard set-image /tmp/img.png
desktop-ctl clipboard save-image /tmp/out.png
desktop-ctl clipboard clear

# 5. Native UI Accessibility Tree (`ui` or alias `ax`)
desktop-ctl ui tree [--app "Finder"] [--depth 5] [--max-nodes 300] [--interactive]
desktop-ctl ui find "Save" [--app "Notes"] [--role Button] [--title "Save"]
desktop-ctl ui click [--app "Finder"] (--path "0.2.1" | --role Button --title "OK") [--fallback-click]
desktop-ctl ui set --app "Notes" --role TextArea --value "Hello" --focus
printf "line 1\nline 2" | desktop-ctl ui set --app "Notes" --role TextArea --stdin --focus
```

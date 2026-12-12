<div align="center">

<img src="./assets/banner.svg" alt="agent-tools — Cross-platform CLI & Skills for AI Agents" width="100%" />

<br />

[![CI](https://img.shields.io/github/actions/workflow/status/itharbors/agent-tools/ci.yml?branch=main&style=flat-square&label=CI%20%28macOS%20%7C%20Linux%20%7C%20Windows%29)](https://github.com/itharbors/agent-tools/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/itharbors/agent-tools?style=flat-square&color=0284c7)](https://github.com/itharbors/agent-tools/releases)
[![Node](https://img.shields.io/badge/node-%3E%3D22.6-339933?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org)
[![Dependencies](https://img.shields.io/badge/runtime%20deps-0-10b981?style=flat-square)](#architecture)
[![License](https://img.shields.io/badge/license-Apache--2.0-6366f1?style=flat-square)](./LICENSE)

**English** · [简体中文](./README.zh-CN.md)

</div>

---

**`agent-tools`** is a collection of three standalone, zero-dependency CLI tools and [Agent Skills](https://github.com/itharbors/agent-tools/tree/main/tools) that give AI coding agents (Claude Code, Cursor, Codex, Antigravity, GitHub Copilot) deterministic control over **Google Chrome**, **native desktop apps**, and **OS-level GUI input** across **macOS, Windows, and Linux**.

## Why `agent-tools`?

Most desktop & browser setups for AI agents break down in practice:

- **Bloated MCP schemas burn context**: Loading dozens of browser and OS tool schemas into every turn wastes thousands of tokens before the agent even acts. Terminal-native CLIs paired with progressive `SKILL.md` files load **only on demand**.
- **Pure screenshot "Computer Use" is slow and fragile**: Guessing pixel coordinates on Retina / HiDPI displays leads to constant off-by-2x misclicks. `agent-tools` enforces a **3-tier reliability ladder**—preferring structured DOM and OS Accessibility trees first, local on-device OCR second, and 1:1 logical-coordinate screenshots last.
- **Single-OS lock-in**: Browser tools ignore native OS dialogs; macOS-only wrappers break on Windows and Linux. Every command and JSON response in `agent-tools` works identically across all three platforms.
- **Truly modular distribution**: Each tool (`chrome-ctl`, `desktop-ctl`, `computer-use`) is packaged and published independently. Install the whole suite or drop a single 29 KB CLI into your agent's skill folder.

---

## Quick Start

Requires **Node.js >= 22.6** (Node 24 LTS recommended). Prebuilt releases include a Universal (`arm64 + x86_64`) native binary for macOS, a zero-install PowerShell/C# bridge for Windows, and an X11/Wayland Python bridge for Linux.

### Install All Tools + Agent Skills

```bash
# macOS & Linux
curl -fsSL https://raw.githubusercontent.com/itharbors/agent-tools/main/install.sh | bash
```

```powershell
# Windows (PowerShell)
irm https://raw.githubusercontent.com/itharbors/agent-tools/main/install.ps1 | iex
```

### Install a Single Tool Only

Pick only what your workflow needs—no monorepo baggage:

```bash
# Install only chrome-ctl (~29 KB, pure Node + MV3 extension)
curl -fsSL https://raw.githubusercontent.com/itharbors/agent-tools/main/install.sh | bash -s -- chrome-ctl

# Or via npm / npx
npm install -g @itharbors/chrome-ctl
npx @itharbors/desktop-ctl doctor

# Or via the open Agent Skills CLI
npx skills add itharbors/agent-tools --skill chrome-ctl
```

---

## The 3-Tier Toolkit

```mermaid
flowchart LR
    Task["Agent GUI Task"] --> T1{"Web Page?"}
    T1 -- Yes --> C["chrome-ctl<br/>(CDP / Extension / Managed)"]
    T1 -- No --> T2{"Native UI Tree?"}
    T2 -- Yes --> D["desktop-ctl<br/>(AX / UIAutomation / AT-SPI2)"]
    T2 -- Sparse / Canvas --> O["computer-use<br/>(Local OCR & 1:1 Mouse/Key)"]
```

| Tool | Package | Footprint | What It Controls | Skill |
| :--- | :--- | :--- | :--- | :--- |
| **[`chrome-ctl`](./tools/chrome-ctl)** | `@itharbors/chrome-ctl` | ~29 KB | **4 Chrome modes**: CDP `:9222`, MV3 Extension WS bridge `:9333` (controls your live logged-in Chrome without restarting), isolated Managed profile `:9223`, and macOS AppleScript. | [`SKILL.md`](./tools/chrome-ctl/SKILL.md) |
| **[`desktop-ctl`](./tools/desktop-ctl)** | `@itharbors/desktop-ctl` | ~198 KB | **OS & Native UI**: Launch/focus/quit apps, window tiling, text & PNG clipboard, **structured UI Accessibility trees** (`ui`), and permission diagnostics (`doctor`). | [`SKILL.md`](./tools/desktop-ctl/SKILL.md) |
| **[`computer-use`](./tools/computer-use)** | `@itharbors/computer-use` | ~198 KB | **Visual & Input Fallback**: On-device CJK/English OCR & click-by-text (`ocr`), 1:1 HiDPI-normalized screenshots, mouse move/click/drag/scroll, and smart keyboard typing. | [`SKILL.md`](./tools/computer-use/SKILL.md) |

> A fourth lightweight routing skill, **[`desktop-agent-router`](./skills/desktop-agent-router/SKILL.md)**, teaches agents how to escalate cleanly across the three tools (`Observe → Act → Verify`).

---

## Usage Examples

Every command returns a deterministic JSON envelope (`{"ok": true, "data": ...}` or `{"ok": false, "error": {"code", "message"}}`) with exit code `0` or `1`. Pass `--compact` to minimize token usage.

### 1. Control Chrome Without Burning Tokens (`chrome-ctl`)

```bash
# Inspect interactive elements with generated CSS selectors & bounding boxes
$ chrome-ctl snapshot --mode auto --compact
{"ok":true,"data":{"mode":"cdp","title":"Sign in","count":3,"elements":[{"index":0,"tag":"input","selector":"#email","rect":{"x":420,"y":260,"width":320,"height":40}},{"index":1,"tag":"button","text":"Continue","selector":"form > button:nth-of-type(1)"}]}}

# Fill inputs (dispatches React/Vue input & change events) and click
$ chrome-ctl type --selector "#email" --text "dev@itharbors.com"
$ chrome-ctl click --text "Continue"
$ chrome-ctl wait --text "Dashboard" --timeout-ms 8000
```

<details>
<summary><strong>Using Chrome Extension Bridge Mode (control your main Chrome without port 9222)</strong></summary>

Modern Chrome (136+) blocks `--remote-debugging-port` on your default user profile. To let an agent operate your **existing, logged-in main Chrome** safely:

1. Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select the `extension/` folder inside `chrome-ctl` (`~/.agent-tools/packages/chrome-ctl/extension` or `tools/chrome-ctl/extension`).
2. Start the local WebSocket bridge daemon:
   ```bash
   chrome-ctl bridge start --bridge-port 9333
   ```
3. Run any command with `--mode extension` (or leave `--mode auto`, which prioritizes an active extension bridge):
   ```bash
   chrome-ctl tabs --mode extension
   chrome-ctl screenshot --out /tmp/tab.png --mode extension
   ```

</details>

### 2. Operate Native Desktop Apps Structurally (`desktop-ctl`)

```bash
# Check OS bridge health, permissions, and display geometry
$ desktop-ctl doctor

# Tile a window to the left half of the primary display
$ desktop-ctl window tile left --app "Slack"

# Inspect & click native UI buttons directly via Accessibility / UIAutomation / AT-SPI2
$ desktop-ctl ui tree --app "Notes" --depth 4 --interactive
$ desktop-ctl ui click --app "System Settings" --role Button --title "Allow" --fallback-click

# Copy & save PNG images or multiline text via the OS clipboard
$ printf "Hello\nWorld" | desktop-ctl clipboard set --stdin
$ desktop-ctl clipboard save-image /tmp/clipboard.png
```

### 3. On-Device OCR & 1:1 Visual Fallback (`computer-use`)

```bash
# Find and click a visible button by text (Apple Vision / Windows WinRT OCR / Tesseract)
$ computer-use ocr click "Confirm" --app "WeChat"

# Capture a 1:1 logical-coordinate screenshot (Retina 2x is auto-normalized so 1px == 1 mouse pt)
$ computer-use screenshot --out /tmp/screen.png
$ computer-use click 540 320

# Smart keyboard input (auto-uses Cmd+V on macOS / Ctrl+V on Windows & Linux for CJK/multiline, then restores clipboard)
$ printf "中文多行输入\n稳定不丢字" | computer-use type --stdin --method paste
```

---

## Cross-Platform Native Drivers

All platform differences are isolated behind a unified JSON bridge protocol while keeping **zero external npm dependencies**:

| Capability | macOS (`darwin`) | Windows 10/11 (`win32`) | Linux (`linux`) |
| :--- | :--- | :--- | :--- |
| **Runtime Bridge** | Compiled Swift Universal binary (`arm64` + `x86_64`) | Built-in PowerShell 5.1+ `-STA` + inline C# Win32 P/Invoke | Python 3 (X11 + Wayland dual stack) |
| **Native UI Tree** | `ApplicationServices` (`AXUIElement`) | `.NET UIAutomation` (`AutomationElement`) | `AT-SPI2` (`gi.repository.Atspi`) |
| **On-Device OCR** | Apple `Vision` (`VNRecognizeTextRequest`) | Built-in WinRT `Windows.Media.Ocr` | `tesseract-ocr` TSV bounding-box mapper |
| **Input & Screen** | `CGEvent` · `screencapture` + `sips` | DPI-aware `User32` (`SendInput`) · `CopyFromScreen` | `xdotool` / `libX11` · `grim` / `maim` / `scrot` |
| **Clipboard** | `AppKit` (`NSPasteboard` PNG + UTF-8) | `System.Windows.Forms.Clipboard` | `wl-clipboard` / `xclip` |

<details>
<summary><strong>OS Permissions & Linux Packages</strong></summary>

- **macOS**: Run `desktop-ctl doctor --prompt` once to grant **Accessibility** (for `ui` / mouse / keyboard) and **Screen Recording** (for `screenshot` / `ocr screen`) to your terminal or agent host.
- **Windows**: Works out of the box on Windows 10/11 with zero extra downloads.
- **Linux**: Install standard X11 or Wayland utilities (`desktop-ctl doctor` automatically detects and reports any missing tool):
  ```bash
  # Ubuntu / Debian (X11)
  sudo apt-get install -y xdotool wmctrl xclip scrot tesseract-ocr tesseract-ocr-chi-sim python3-gi gir1.2-atspi-2.0
  ```

</details>

---

## Repository Architecture & Development

In source, `shared/` holds the single source of truth for argument parsing, RFC 6455 WebSocket framing, and the three OS bridges. Running `npm run build` traces each tool's actual import graph and emits **100% standalone, zero-shared-dependency packages** into `release/<tool>/`.

```text
agent-tools/
├── tools/
│   ├── chrome-ctl/            # Standalone Chrome CLI + MV3 extension + SKILL.md
│   ├── desktop-ctl/           # Standalone OS/Window/Clipboard/UI-Tree CLI + SKILL.md
│   └── computer-use/          # Standalone Screenshot/OCR/Mouse/Keyboard CLI + SKILL.md
├── skills/
│   └── desktop-agent-router/  # Escalation & safety router SKILL.md
├── shared/                    # Dev-only shared core (bundled & stripped at release build time)
│   ├── lib/
│   └── platforms/{darwin,win32,linux}/
├── scripts/
│   ├── build-native.sh        # Compiles macOS Swift bridge (UNIVERSAL=1 for arm64+x86_64)
│   └── build-release.ts       # Emits standalone packages into release/<tool>/
├── install.sh / install.ps1   # Remote one-line installers
└── tests/smoke.test.ts        # Cross-platform + isolated tmpdir test suite
```

```bash
npm run build          # Compile native bridge + emit standalone release/* packages
npm test               # Run full test suite (verified on macOS, Ubuntu Xvfb, and Windows CI)
```

---

## License & Attribution

Licensed under the **[Apache License, Version 2.0](./LICENSE)**.

You are free to use, modify, and distribute these tools in personal, open-source, or commercial/proprietary products. In accordance with **Section 4(d)** of the Apache-2.0 License, any redistribution or derivative product must retain the attribution notice in **[`NOTICE`](./NOTICE)** acknowledging [`itharbors/agent-tools`](https://github.com/itharbors/agent-tools).

<div align="center">

<img src="./assets/banner.svg" alt="agent-tools — 7 Modular CLI Tools & Skills for AI Agents" width="100%" />

<br />

[![CI](https://img.shields.io/github/actions/workflow/status/itharbors/agent-tools/ci.yml?branch=main&style=flat-square&label=CI%20%28macOS%20%7C%20Linux%20%7C%20Windows%29)](https://github.com/itharbors/agent-tools/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/itharbors/agent-tools?style=flat-square&color=0284c7)](https://github.com/itharbors/agent-tools/releases)
[![Node](https://img.shields.io/badge/node-%3E%3D22.6-339933?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org)
[![Dependencies](https://img.shields.io/badge/runtime%20deps-0-10b981?style=flat-square)](#repository-architecture--development)
[![License](https://img.shields.io/badge/license-Apache--2.0-6366f1?style=flat-square)](./LICENSE)

**English** · [简体中文](./README.zh-CN.md)

</div>

---

**`agent-tools`** is a suite of **7 standalone, zero-dependency CLI tools and [Agent Skills](./tools)** that give AI coding agents (Claude Code, Cursor, Codex, Antigravity, GitHub Copilot) deterministic control over **web browsers, native desktop apps, interactive PTY terminals, Office/PDF documents, screen recordings, and human-in-the-loop IM notifications** across **macOS, Windows, and Linux**.

## Why `agent-tools`?

- **Zero permanent token tax**: Bloated MCP servers inject dozens of tool schemas into every turn. Terminal-native CLIs paired with progressive `SKILL.md` files load **only when needed**.
- **3-tier GUI reliability ladder**: Instead of slow, fragile screenshot coordinate guessing, agents escalate cleanly from **Browser DOM (`@e1` refs & Markdown)** → **OS Native Accessibility Trees** → **On-Device OCR (`ocr click`)** → **1:1 HiDPI-normalized screenshots**.
- **True cross-platform parity**: Every CLI flag and JSON envelope (`{"ok": true, "data": ...}`) behaves identically on macOS, Windows 10/11, and Linux (X11 & Wayland).
- **Atomic distribution**: Every tool compiles into an isolated, zero-shared-dependency package. Install the full suite or pick a single 20 KB tool.

---

## Quick Start

Requires **Node.js >= 22.6** (Node 24 LTS recommended). Prebuilt releases include a Universal (`arm64 + x86_64`) macOS binary, a zero-install Windows PowerShell/C# bridge, and an X11/Wayland Python bridge.

### Install Full Suite (7 CLIs + 8 Agent Skills)

```bash
# macOS & Linux
curl -fsSL https://raw.githubusercontent.com/itharbors/agent-tools/main/install.sh | bash
```

```powershell
# Windows (PowerShell)
irm https://raw.githubusercontent.com/itharbors/agent-tools/main/install.ps1 | iex
```

### Install Individual Tools Only

```bash
# Pick one or more specific tools
curl -fsSL https://raw.githubusercontent.com/itharbors/agent-tools/main/install.sh | bash -s -- chrome-ctl doc-ctl

# Or via npm / npx
npm install -g @itharbors/chrome-ctl @itharbors/term-ctl
npx @itharbors/doc-ctl read report.xlsx

# Or via the open Agent Skills CLI
npx skills add itharbors/agent-tools --skill chrome-ctl
```

---

## The 7 Modular Tools

| Tool | Package | What It Gives Your Agent | Skill |
| :--- | :--- | :--- | :--- |
| **[`chrome-ctl`](./tools/chrome-ctl)** | `@itharbors/chrome-ctl` | **4 Chrome modes** (CDP `:9222`, MV3 Extension bridge `:9333` for logged-in main Chrome, Managed `:9223`, AppleScript), **`@e1/@e2` short refs**, and **zero-API-key DOM→Markdown**. | [`SKILL.md`](./tools/chrome-ctl/SKILL.md) |
| **[`desktop-ctl`](./tools/desktop-ctl)** | `@itharbors/desktop-ctl` | **OS & Native UI**: Launch/focus/quit apps, window tiling, text & PNG clipboard, **structured Accessibility UI trees** (`ui`: AX / UIAutomation / AT-SPI2), and `doctor`. | [`SKILL.md`](./tools/desktop-ctl/SKILL.md) |
| **[`computer-use`](./tools/computer-use)** | `@itharbors/computer-use` | **Visual & Input Fallback**: On-device CJK/English OCR & click-by-text (`ocr`), 1:1 logical-coordinate screenshots, mouse move/click/drag/scroll, and smart keyboard input. | [`SKILL.md`](./tools/computer-use/SKILL.md) |
| **[`term-ctl`](./tools/term-ctl)** | `@itharbors/term-ctl` | **Persistent Interactive PTY**: Drive `ssh`, REPLs (`python -i`, `sqlite3`), interactive CLI wizards, and background dev servers (`start`, `wait`, `send`, `key`, `read`, `stop`). | [`SKILL.md`](./tools/term-ctl/SKILL.md) |
| **[`doc-ctl`](./tools/doc-ctl)** | `@itharbors/doc-ctl` | **Zero-Dep Office & PDF**: Read `.pdf`, `.docx`, `.xlsx`, `.pptx`, `.csv`, `.html` into clean GFM Markdown & JSON tables, and generate `.docx` / `.xlsx` files natively via `node:zlib`. | [`SKILL.md`](./tools/doc-ctl/SKILL.md) |
| **[`media-ctl`](./tools/media-ctl)** | `@itharbors/media-ctl` | **Video Audit & Speech**: Record desktop action videos (`record start/stop`), extract video PNG keyframes (`frames`), and run local TTS/STT (`speak`, `transcribe`). | [`SKILL.md`](./tools/media-ctl/SKILL.md) |
| **[`notify-ctl`](./tools/notify-ctl)** | `@itharbors/notify-ctl` | **Human-in-the-Loop Alerts**: Push notifications via OS desktop, **Feishu/Lark** (HMAC signed), **DingTalk** (signed), **WeCom**, **Slack**, **Discord**, or **Telegram** (with screenshots). | [`SKILL.md`](./tools/notify-ctl/SKILL.md) |

> Plus **[`desktop-agent-router`](./skills/desktop-agent-router/SKILL.md)**, a lightweight orchestration skill teaching agents how to combine all 7 tools safely.

---

## 60-Second Tour

### 1. Browser Automation with `@e1` Short Refs & Clean Markdown (`chrome-ctl`)

```bash
# Tag interactive elements with deterministic @e1, @e2 refs
$ chrome-ctl snapshot --compact
{"ok":true,"data":{"mode":"cdp","count":2,"elements":[{"ref":"@e1","tag":"input","selector":"#email"},{"ref":"@e2","tag":"button","text":"Continue"}]}}

# Act directly by short ref & extract clean GFM Markdown without any external API key
$ chrome-ctl type @e1 "dev@itharbors.com"
$ chrome-ctl click @e2
$ chrome-ctl markdown --selector "article"
```

### 2. Native OS UI Trees & Local OCR Fallback (`desktop-ctl` + `computer-use`)

```bash
$ desktop-ctl window tile left --app "Slack"
$ desktop-ctl ui click --app "System Settings" --role Button --title "Allow" --fallback-click

# When an app uses custom Canvas/Electron rendering, click visible text via on-device OCR
$ computer-use ocr click "Confirm" --app "WeChat"
```

### 3. Interactive REPLs, Office Docs & Human Alerts (`term-ctl` + `doc-ctl` + `notify-ctl`)

```bash
# Drive an interactive Python REPL without hanging
$ term-ctl start --name py "python3 -i"
$ term-ctl wait --name py --text ">>>"
$ term-ctl send --name py "print(6 * 7)"
$ term-ctl wait --name py --text "42" && term-ctl stop --name py

# Read an Excel workbook into Markdown tables or generate a new .xlsx from JSON
$ doc-ctl read Q4-budget.xlsx --sheet "Summary"
$ printf '[{"Item":"GPU","Cost":1200}]' | doc-ctl write-xlsx --out out.xlsx --stdin

# Ping a human on Feishu / Slack / Desktop when approval is required
$ notify-ctl send "Ready to submit order — awaiting confirmation" --level warn
```

<details>
<summary><strong>Chrome Extension Bridge Setup (control your logged-in main Chrome without port 9222)</strong></summary>

1. Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select `extension/` inside `chrome-ctl` (`~/.agent-tools/packages/chrome-ctl/extension` or `tools/chrome-ctl/extension`).
2. Start the local bridge: `chrome-ctl bridge start --bridge-port 9333`.
3. Commands with `--mode auto` or `--mode extension` will now operate your main Chrome directly.

</details>

<details>
<summary><strong>OS Permissions & Linux Packages</strong></summary>

- **macOS**: Run `desktop-ctl doctor --prompt` once to grant **Accessibility** and **Screen Recording** permissions.
- **Windows**: Works out of the box on Windows 10/11 (PowerShell + UIAutomation + WinRT OCR + `.NET Speech` are built in).
- **Linux**: `sudo apt-get install -y xdotool wmctrl xclip scrot tesseract-ocr tesseract-ocr-chi-sim python3-gi gir1.2-atspi-2.0` (`desktop-ctl doctor` reports any missing optional tool).

</details>

---

## Repository Architecture & Development

In source, `shared/` holds the single source of truth for CLI parsing, RFC 6455 WebSocket framing, and the three OS native bridges (`darwin`, `win32`, `linux`). Running `npm run build` traces each tool's actual import graph and emits **100% standalone packages** into `release/<tool>/`—stripping native bridges from pure-Node tools (`chrome-ctl`, `term-ctl`, `doc-ctl`, `media-ctl`, `notify-ctl`).

```bash
npm run build          # Build macOS Universal binary + emit 7 standalone release/* packages
npm test               # Run cross-platform + isolated tmpdir verification suite
```

---

## License & Attribution

Licensed under the **[Apache License, Version 2.0](./LICENSE)**.

Free for personal, open-source, and commercial use. Under **Section 4(d)** of Apache-2.0, any redistribution or derivative product must retain the attribution notice in **[`NOTICE`](./NOTICE)** acknowledging [`itharbors/agent-tools`](https://github.com/itharbors/agent-tools).

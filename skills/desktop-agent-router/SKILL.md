---
name: desktop-agent-router
description: >-
  Cross-platform routing guide for the 7 modular AI agent tools in itharbors/agent-tools (chrome-ctl, desktop-ctl, computer-use, term-ctl, doc-ctl, media-ctl, notify-ctl) across macOS, Windows, and Linux.
  Use this skill whenever a task involves web browsers, native desktop apps, interactive PTY terminals, Office/PDF documents, screen recording/audio/video, or notifying a human.
---

# desktop-agent-router — 7-Tool Agent Capability Router

Seven standalone, zero-dependency CLI tools give the agent complete local capabilities across **macOS, Windows, and Linux**, all returning `{"ok": true, "data": ...}` JSON:

| Tool & Skill | Domain | When to Use |
| --- | --- | --- |
| **`chrome-ctl`** | Web / Chrome | Operate Chrome (`cdp` 9222, `extension` 9333, `managed` 9223, macOS `applescript`), use `@e1/@e2` refs, or extract clean GFM `markdown`. |
| **`desktop-ctl`** | OS & Native UI | Switch/launch apps (`app`), focus/tile windows (`window`), read/write text & PNG clipboard (`clipboard`), inspect/click structured UI trees (`ui`), run `doctor`. |
| **`computer-use`** | Visual Fallback | Click visible labels via local OCR (`ocr`), capture 1:1 logical screenshots (`screenshot`), or simulate raw mouse/keyboard (`mouse`, `keyboard`). |
| **`term-ctl`** | Interactive PTY | Run interactive REPLs/SSH/wizards or watch long-running background dev servers (`start`, `wait`, `send`, `key`, `read`, `stop`). |
| **`doc-ctl`** | Office & PDF | Read `.pdf`, `.docx`, `.xlsx`, `.pptx`, `.csv`, `.html` into clean Markdown/JSON tables, or generate `.docx` and `.xlsx` files locally. |
| **`media-ctl`** | Video & Speech | Record audit videos of desktop actions (`record`), extract video PNG keyframes (`frames`), or run local TTS/STT (`speak`, `transcribe`). |
| **`notify-ctl`** | Human Alerts | Ping the human via OS desktop notifications, Feishu/Lark, DingTalk, WeCom, Slack, Discord, or Telegram (with screenshot attachments). |

## Operating Discipline (Observe → Act → Verify)

1. **Follow the GUI reliability ladder**: `chrome-ctl` (`@e1` snapshot / `markdown`) → `desktop-ctl ui` (AX / UIAutomation / AT-SPI2) → `computer-use ocr click` → `computer-use screenshot` + `click`.
2. **Never hang on interactive CLIs**: use `term-ctl start` + `term-ctl wait` instead of blocking one-shot shell commands for REPLs, `ssh`, or dev servers.
3. **Human-in-the-loop safety**: before irreversible actions or when blocked by 2FA/CAPTCHA/payment, alert the user via `notify-ctl send` (and optionally record high-stakes GUI flows via `media-ctl record`).
4. Load the specific tool's `SKILL.md` for exact flags before executing commands.

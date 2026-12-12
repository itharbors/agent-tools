---
name: desktop-agent-router
description: >-
  Cross-platform routing guide for combining the 3 desktop & browser automation tools (chrome-ctl, desktop-ctl, computer-use) across macOS, Windows, and Linux.
  Use this skill whenever a user asks the agent to operate local GUI software, web browsers, or desktop workflows so you choose the highest-reliability tool at each step.
---

# desktop-agent-router — 3-Tool Desktop & Browser Automation Guide

Three OS-agnostic CLI tools give the agent hands and eyes across **macOS, Windows, and Linux**, all returning `{"ok": true, "data": ...}` JSON:

| Priority | Tool & Skill | Scope |
| --- | --- | --- |
| **1. Browser** | `chrome-ctl` | All Chrome/Chromium web tasks (`cdp` 9222, `extension` 9333, `managed` 9223, macOS `applescript`) |
| **2. OS & Native UI** | `desktop-ctl` | Apps (`app`), windows & tiling (`window`), clipboard (`clipboard`), structured native UI tree (`ui`: AX / UIAutomation / AT-SPI2), environment check (`doctor`) |
| **3. Visual Fallback** | `computer-use` | Local OCR & click-by-text (`ocr`), 1:1 logical screenshots (`screenshot`), mouse (`mouse`), keyboard (`keyboard`) |

## Operating Discipline (Observe → Act → Verify)

1. **Climb down the ladder only when needed**:
   - Web page → `chrome-ctl snapshot` / `click` / `type`
   - Native app → `desktop-ctl app activate` + `desktop-ctl ui tree --interactive` / `ui click --fallback-click`
   - Sparse UI tree (Canvas/Electron/games) → `computer-use ocr screen` / `computer-use ocr click "Label"`
   - Icon/canvas/drag target without text → `computer-use screenshot` + `computer-use click` / `drag`
2. **Preflight once on failures**: run `desktop-ctl doctor --compact`. Never loop on `PERMISSION_DENIED` or `MISSING_TOOL`; tell the user what to enable/install.
3. **Focus & Guardrails**: verify frontmost app before raw mouse/keyboard events, use `--stdin` for multiline text, and ask confirmation before irreversible actions (sending external messages, deleting data, payments).
4. Load the specific tool's skill (`chrome-ctl`, `desktop-ctl`, or `computer-use`) for exact flags before running commands.

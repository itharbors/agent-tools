---
name: computer-use
description: >-
  Cross-platform visual & input fallback CLI (macOS, Windows, Linux): 1:1 logical-coordinate screenshots, local OCR & click-by-text (macOS Vision, Windows WinRT OCR, Linux Tesseract), mouse simulation (move/click/drag/scroll), and keyboard simulation (hotkeys + Unicode/clipboard-paste typing).
  Use this skill when structured browser APIs (chrome-ctl) or native UI trees (desktop-ctl ui) cannot reach a target—preferring `computer-use ocr click` for text buttons before raw coordinate clicks.
---

# computer-use — Cross-Platform Screenshots, Local OCR, Mouse & Keyboard

CLI: `computer-use` (or `./bin/computer-use` inside this skill directory).
Supported OS: **macOS** (Vision + CGEvent), **Windows** (WinRT OCR + User32 DPI-aware), **Linux** (Tesseract TSV + X11/Wayland).

## 1:1 Coordinate Rule

`computer-use screenshot` and `computer-use ocr` always normalize HiDPI/Retina coordinates to **1:1 logical mouse coordinates** (`coordinateSpace: "logical-points-1to1"`):
- Full-screen screenshot pixel `(px, py)` maps directly to `computer-use click px py`.
- Window/region screenshot pixel `(px, py)` maps to `(logicalBounds.x + px, logicalBounds.y + py)`.

## Commands

```bash
# 1. Local OCR & Click-by-Text (try before raw coordinate guessing!)
computer-use ocr screen [--app "WeChat"] [--region x,y,w,h] --compact
computer-use ocr find "Send" [--app "WeChat"] --compact
computer-use ocr click "Allow" [--app "WeChat"] [--index 0]
computer-use click-text "Confirm"                  # top-level shortcut for `ocr click`
computer-use ocr image /tmp/shot.png --compact

# 2. Displays & Screenshots
computer-use displays
computer-use screenshot --out /tmp/screen.png
computer-use screenshot --app "Figma" --out /tmp/figma.png
computer-use screenshot --region 0,0,800,600 --out /tmp/part.png

# 3. Mouse
computer-use pos
computer-use move 500 300 [--steps 10 --duration-ms 120]
computer-use click 500 300 [--button left|right|middle --count 1]
computer-use double-click 500 300
computer-use right-click 500 300
computer-use drag 100 200 500 200 [--steps 20 --duration-ms 300]
computer-use scroll --dy -400 [--dx 0 --x 500 --y 400]

# 4. Keyboard (paste mode uses Cmd+V on macOS and Ctrl+V on Windows/Linux automatically!)
computer-use press cmd+c                           # modifiers: ctrl, shift, alt/opt, cmd/meta/super
computer-use press ctrl+shift+p
computer-use press enter [--repeat 2]
computer-use type "short text" [--method auto|unicode|paste]
printf "中文与多行\n文本" | computer-use type --stdin --method paste
```

## Safety Rules

- Verify focus (`desktop-ctl app frontmost` / `desktop-ctl window focus`) immediately before `mouse` or `keyboard` actions.
- Pipe multiline or untrusted text via `--stdin`.
- If `PERMISSION_DENIED` or `MISSING_TOOL` is returned, run `desktop-ctl doctor` and report the exact requirement to the user.

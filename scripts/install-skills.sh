#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

SKILLS=(
  "desktop-agent-router:$ROOT_DIR/skills/desktop-agent-router"
  "chrome-ctl:$ROOT_DIR/tools/chrome-ctl"
  "desktop-ctl:$ROOT_DIR/tools/desktop-ctl"
  "computer-use:$ROOT_DIR/tools/computer-use"
  "term-ctl:$ROOT_DIR/tools/term-ctl"
  "doc-ctl:$ROOT_DIR/tools/doc-ctl"
  "media-ctl:$ROOT_DIR/tools/media-ctl"
  "notify-ctl:$ROOT_DIR/tools/notify-ctl"
)

LEGACY_NAMES=("deskctl" "mac-agent-router" "mac-desktop" "mac-ax" "mac-ocr")

link_set() {
  local base_dir="$1"
  local label="$2"
  mkdir -p "$base_dir"
  for old in "${LEGACY_NAMES[@]}"; do
    if [ -L "$base_dir/$old" ]; then
      rm -f "$base_dir/$old"
    fi
  done
  for entry in "${SKILLS[@]}"; do
    local name="${entry%%:*}"
    local src="${entry#*:}"
    rm -rf "$base_dir/$name"
    ln -s "$src" "$base_dir/$name"
  done
  echo "Linked ${#SKILLS[@]} skills into $label ($base_dir)"
}

link_set "$HOME/.gemini/config/skills" "Antigravity global"
link_set "$HOME/.agents/skills" "Universal ~/.agents"

if [ -d "$HOME/.claude" ]; then
  link_set "$HOME/.claude/skills" "Claude Code global"
fi

echo ""
echo "Done! To put all 7 CLI binaries on PATH, run:"
echo "  cd $ROOT_DIR && npm link"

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

link_set() {
  local base_dir="$1"
  local label="$2"
  mkdir -p "$base_dir"
  for entry in "${SKILLS[@]}"; do
    local name="${entry%%:*}"
    local src="${entry#*:}"
    if [ -e "$base_dir/$name" ] || [ -L "$base_dir/$name" ]; then
      echo "Keeping existing skill: $base_dir/$name"
      continue
    fi
    ln -s "$src" "$base_dir/$name"
  done
  echo "Checked skills for $label ($base_dir)"
}

link_set "$HOME/.gemini/config/skills" "Antigravity global"
link_set "$HOME/.agents/skills" "Universal ~/.agents"

if [ -d "$HOME/.claude" ]; then
  link_set "$HOME/.claude/skills" "Claude Code global"
fi

echo ""
echo "Done! To put all 7 CLI binaries on PATH, run:"
echo "  cd $ROOT_DIR && npm link"

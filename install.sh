#!/usr/bin/env bash
# itharbors/agent-tools installer for macOS & Linux
# Usage:
#   Install all tools + skills:
#     curl -fsSL https://raw.githubusercontent.com/itharbors/agent-tools/main/install.sh | bash
#   Install specific tool(s) only:
#     curl -fsSL https://raw.githubusercontent.com/itharbors/agent-tools/main/install.sh | bash -s -- chrome-ctl
#     curl -fsSL https://raw.githubusercontent.com/itharbors/agent-tools/main/install.sh | bash -s -- desktop-ctl computer-use
set -euo pipefail

REPO="${AGENT_TOOLS_REPO:-itharbors/agent-tools}"
VERSION="${AGENT_TOOLS_VERSION:-latest}"
INSTALL_ROOT="${AGENT_TOOLS_HOME:-$HOME/.agent-tools}"
BIN_DIR="${AGENT_TOOLS_BIN_DIR:-$HOME/.local/bin}"
LINK_SKILLS=1

SELECTED=()
while [ $# -gt 0 ]; do
  case "$1" in
    --version)
      VERSION="$2"
      shift 2
      ;;
    --no-skills)
      LINK_SKILLS=0
      shift
      ;;
    chrome-ctl|desktop-ctl|computer-use|term-ctl|doc-ctl|media-ctl|notify-ctl|desktop-agent-router)
      SELECTED+=("$1")
      shift
      ;;
    all)
      SELECTED=("chrome-ctl" "desktop-ctl" "computer-use" "term-ctl" "doc-ctl" "media-ctl" "notify-ctl" "desktop-agent-router")
      shift
      ;;
    *)
      echo "Unknown argument or tool: $1 (valid tools: chrome-ctl, desktop-ctl, computer-use, term-ctl, doc-ctl, media-ctl, notify-ctl, desktop-agent-router)" >&2
      exit 1
      ;;
  esac
done

if [ ${#SELECTED[@]} -eq 0 ]; then
  SELECTED=("chrome-ctl" "desktop-ctl" "computer-use" "term-ctl" "doc-ctl" "media-ctl" "notify-ctl" "desktop-agent-router")
fi

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js (>= 22.6) is required. Install Node.js from https://nodejs.org first." >&2
  exit 1
fi

if ! node -e 'const [major, minor] = process.versions.node.split(".").map(Number); process.exit(major > 22 || (major === 22 && minor >= 6) ? 0 : 1)'; then
  echo "Error: Node.js >= 22.6 is required (detected $(node -v))." >&2
  exit 1
fi

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

if [ "$VERSION" = "latest" ]; then
  RELEASE_JSON="$(curl -fsSL "https://api.github.com/repos/${REPO}/releases/latest")"
  TAG="$(printf '%s' "$RELEASE_JSON" | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8")); console.log(d.tag_name);')"
else
  TAG="$VERSION"
  case "$TAG" in
    v*) ;;
    *) TAG="v$TAG" ;;
  esac
fi

BASE_URL="https://github.com/${REPO}/releases/download/${TAG}"
echo "Installing from ${REPO} (${TAG}) ..."

CHECKSUM_FILE="$TMP_DIR/checksums.txt"
curl -fsSL "${BASE_URL}/checksums.txt" -o "$CHECKSUM_FILE"

verify_sha256() {
  node - "$1" "$2" "$CHECKSUM_FILE" <<'NODE'
const fs = require("node:fs");
const [name, path, manifest] = process.argv.slice(2);
const matches = fs.readFileSync(manifest, "utf8").split(/\r?\n/)
  .map(line => line.split(/\s+/)).filter(([, file]) => file === name);
const actual = require("node:crypto").createHash("sha256").update(fs.readFileSync(path)).digest("hex");
if (matches.length !== 1 || matches[0][0].toLowerCase() !== actual) {
  throw new Error("Missing, duplicate or invalid SHA256 for " + name);
}
NODE
}

mkdir -p "$INSTALL_ROOT/packages" "$BIN_DIR"

link_skill_to_agents() {
  local name="$1"
  local pkg_dir="$2"
  if [ "$LINK_SKILLS" -ne 1 ]; then return 0; fi

  local bases=("$HOME/.agents/skills" "$HOME/.gemini/config/skills")
  if [ -d "$HOME/.claude" ]; then bases+=("$HOME/.claude/skills"); fi
  for target_base in "${bases[@]}"; do
    mkdir -p "$target_base"
    local target="$target_base/$name"
    if [ -L "$target" ] && [ "$(readlink "$target")" = "$pkg_dir" ]; then continue; fi
    if [ -e "$target" ] || [ -L "$target" ]; then
      echo "Keeping existing skill: $target" >&2
      continue
    fi
    ln -s "$pkg_dir" "$target"
    echo "     Linked skill: $target"
  done
}

for pkg in "${SELECTED[@]}"; do
  ARCHIVE="${pkg}-${TAG}.tar.gz"
  echo "  -> Downloading ${ARCHIVE} ..."
  curl -fsSL "${BASE_URL}/${ARCHIVE}" -o "$TMP_DIR/$ARCHIVE"
  verify_sha256 "$ARCHIVE" "$TMP_DIR/$ARCHIVE"

  DEST="$INSTALL_ROOT/packages/$pkg"
  STAGE="$(mktemp -d "$INSTALL_ROOT/packages/.stage.XXXXXXXX")"
  tar -xzf "$TMP_DIR/$ARCHIVE" -C "$STAGE" --strip-components=1
  test -f "$STAGE/SKILL.md"
  if [ -e "$DEST" ] || [ -L "$DEST" ]; then
    BACKUP="$(mktemp -d "$INSTALL_ROOT/packages/.previous.XXXXXXXX")"
    mv "$DEST" "$BACKUP/$pkg"
    if ! mv "$STAGE" "$DEST"; then mv "$BACKUP/$pkg" "$DEST"; exit 1; fi
    echo "     Previous package: $BACKUP/$pkg"
  else
    mv "$STAGE" "$DEST"
  fi

  if [ -f "$DEST/bin/$pkg" ]; then
    chmod +x "$DEST/bin/$pkg"
    ln -sfn "$DEST/bin/$pkg" "$BIN_DIR/$pkg"
    echo "     Installed CLI: $BIN_DIR/$pkg"
  fi
  if [ -f "$DEST/platforms/darwin/bin/mac-bridge" ]; then
    chmod +x "$DEST/platforms/darwin/bin/mac-bridge"
    # Clear macOS quarantine attribute if added by download tools
    if [ "$(uname -s)" = "Darwin" ] && command -v xattr >/dev/null 2>&1; then
      xattr -dr com.apple.quarantine "$DEST" 2>/dev/null || true
    fi
  fi
  if [ -f "$DEST/SKILL.md" ]; then
    link_skill_to_agents "$pkg" "$DEST"
  fi
done

echo ""
echo "Installation complete (${TAG})!"
case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *)
    echo "Note: $BIN_DIR is not in your PATH yet. Add this to ~/.zshrc or ~/.bashrc:"
    echo "  export PATH=\"$BIN_DIR:\$PATH\""
    ;;
esac

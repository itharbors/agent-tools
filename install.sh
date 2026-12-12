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

NODE_MAJOR="$(node -p 'Number(process.versions.node.split(".")[0])')"
if [ "$NODE_MAJOR" -lt 22 ]; then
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
HAVE_CHECKSUMS=0
if curl -fsSL "${BASE_URL}/checksums.txt" -o "$CHECKSUM_FILE" 2>/dev/null; then
  HAVE_CHECKSUMS=1
fi

verify_sha256() {
  local archive_name="$1"
  local archive_path="$2"
  if [ "$HAVE_CHECKSUMS" -ne 1 ]; then return 0; fi
  local expected
  expected="$(grep "  ${archive_name}\$" "$CHECKSUM_FILE" | awk '{print $1}' || true)"
  if [ -z "$expected" ]; then return 0; fi
  local actual=""
  if command -v shasum >/dev/null 2>&1; then
    actual="$(shasum -a 256 "$archive_path" | awk '{print $1}')"
  elif command -v sha256sum >/dev/null 2>&1; then
    actual="$(sha256sum "$archive_path" | awk '{print $1}')"
  fi
  if [ -n "$actual" ] && [ "$actual" != "$expected" ]; then
    echo "Error: SHA256 mismatch for ${archive_name} (expected ${expected}, got ${actual})" >&2
    exit 1
  fi
}

mkdir -p "$INSTALL_ROOT/packages" "$BIN_DIR"

link_skill_to_agents() {
  local name="$1"
  local pkg_dir="$2"
  if [ "$LINK_SKILLS" -ne 1 ]; then return 0; fi

  for target_base in "$HOME/.agents/skills" "$HOME/.gemini/config/skills"; do
    mkdir -p "$target_base"
    rm -rf "$target_base/$name"
    ln -s "$pkg_dir" "$target_base/$name"
  done
  if [ -d "$HOME/.claude" ]; then
    mkdir -p "$HOME/.claude/skills"
    rm -rf "$HOME/.claude/skills/$name"
    ln -s "$pkg_dir" "$HOME/.claude/skills/$name"
  fi
}

for pkg in "${SELECTED[@]}"; do
  ARCHIVE="${pkg}-${TAG}.tar.gz"
  echo "  -> Downloading ${ARCHIVE} ..."
  curl -fsSL "${BASE_URL}/${ARCHIVE}" -o "$TMP_DIR/$ARCHIVE"
  verify_sha256 "$ARCHIVE" "$TMP_DIR/$ARCHIVE"

  DEST="$INSTALL_ROOT/packages/$pkg"
  rm -rf "$DEST"
  mkdir -p "$DEST"
  tar -xzf "$TMP_DIR/$ARCHIVE" -C "$DEST" --strip-components=1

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
    echo "     Linked Skill : $pkg"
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

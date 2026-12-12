#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OS_NAME="$(uname -s)"

if [ "$OS_NAME" != "Darwin" ]; then
  echo "Platform is $OS_NAME: no compilation step needed (win32 uses PowerShell/C# JIT, linux uses Python 3)."
  exit 0
fi

SRC_FILE="$ROOT_DIR/shared/platforms/darwin/src/main.swift"
OUT_DIR="$ROOT_DIR/shared/platforms/darwin/bin"
OUT_BIN="$OUT_DIR/mac-bridge"

mkdir -p "$OUT_DIR"

SWIFTC=""
DEV_DIR=""

if [ -x "/Library/Developer/CommandLineTools/usr/bin/swiftc" ]; then
  SWIFTC="/Library/Developer/CommandLineTools/usr/bin/swiftc"
  DEV_DIR="/Library/Developer/CommandLineTools"
elif command -v swiftc >/dev/null 2>&1; then
  SWIFTC="$(command -v swiftc)"
else
  echo "Error: swiftc not found. Install Xcode Command Line Tools via: xcode-select --install" >&2
  exit 1
fi

SDK_FLAGS=()
if [ -n "$DEV_DIR" ] && [ -d "$DEV_DIR/SDKs/MacOSX.sdk" ]; then
  SDK_FLAGS=(-sdk "$DEV_DIR/SDKs/MacOSX.sdk")
fi

CACHE_DIR="/tmp/mac-bridge-swift-cache"
mkdir -p "$CACHE_DIR"

COMMON_FRAMEWORKS=(
  -framework Foundation
  -framework AppKit
  -framework CoreGraphics
  -framework ApplicationServices
  -framework Vision
  -framework Carbon
)

compile_slice() {
  local target="$1"
  local output="$2"
  local extra=()
  if [ -n "$target" ]; then
    extra=(-target "$target")
  fi
  if [ -n "$DEV_DIR" ]; then
    CLANG_MODULE_CACHE_PATH="$CACHE_DIR" DEVELOPER_DIR="$DEV_DIR" "$SWIFTC" \
      -O -module-cache-path "$CACHE_DIR" "${SDK_FLAGS[@]}" "${extra[@]}" \
      "${COMMON_FRAMEWORKS[@]}" "$SRC_FILE" -o "$output"
  else
    CLANG_MODULE_CACHE_PATH="$CACHE_DIR" "$SWIFTC" \
      -O -module-cache-path "$CACHE_DIR" "${extra[@]}" \
      "${COMMON_FRAMEWORKS[@]}" "$SRC_FILE" -o "$output"
  fi
}

if [ "${UNIVERSAL:-0}" = "1" ]; then
  LIPO_BIN="lipo"
  if [ -n "$DEV_DIR" ] && [ -x "$DEV_DIR/usr/bin/lipo" ]; then
    LIPO_BIN="$DEV_DIR/usr/bin/lipo"
  fi
  echo "Building Universal macOS binary (arm64 + x86_64) for $OUT_BIN ..."
  TMP_ARM="$OUT_DIR/mac-bridge-arm64"
  TMP_X86="$OUT_DIR/mac-bridge-x86_64"
  compile_slice "arm64-apple-macosx14.0" "$TMP_ARM"
  compile_slice "x86_64-apple-macosx14.0" "$TMP_X86"
  DEVELOPER_DIR="${DEV_DIR:-}" "$LIPO_BIN" -create -output "$OUT_BIN" "$TMP_ARM" "$TMP_X86"
  rm -f "$TMP_ARM" "$TMP_X86"
else
  echo "Building native darwin bridge ($OUT_BIN) with $SWIFTC ..."
  compile_slice "" "$OUT_BIN"
fi

chmod +x "$OUT_BIN"
echo "Built $OUT_BIN successfully."

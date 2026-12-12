import { tmpdir } from "node:os";
import ts from "typescript";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, "..");
const temporary = process.argv.includes("--temporary");
const RELEASE_DIR = temporary ? mkdtempSync(join(tmpdir(), "agent-release-")) : join(ROOT, "release");
const SHARED_LIB_DIR = join(ROOT, "shared/lib");
const SHARED_PLATFORMS_DIR = join(ROOT, "shared/platforms");
const REPO_URL = "https://github.com/itharbors/agent-tools";
const NPM_SCOPE = "@itharbors";

interface ToolSpec {
  name: string;
  description: string;
  needsPlatforms: boolean;
  extraDirs?: string[];
}

const TOOLS: ToolSpec[] = [
  {
    name: "chrome-ctl",
    description: "Cross-platform Google Chrome / Chromium automation CLI for AI agents (CDP 9222, MV3 Extension bridge, Managed profile, @e1 refs, DOM-to-Markdown)",
    needsPlatforms: false,
    extraDirs: ["extension"],
  },
  {
    name: "desktop-ctl",
    description: "Cross-platform desktop & native UI automation CLI for AI agents (macOS, Windows, Linux): apps, windows, clipboard, native UI accessibility tree, and doctor",
    needsPlatforms: true,
  },
  {
    name: "computer-use",
    description: "Cross-platform visual & input fallback CLI for AI agents (macOS, Windows, Linux): 1:1 screenshots, local OCR & click-by-text, mouse, and keyboard",
    needsPlatforms: true,
  },
  {
    name: "term-ctl",
    description: "Cross-platform persistent interactive terminal (PTY) & background process controller for AI agents",
    needsPlatforms: false,
  },
  {
    name: "doc-ctl",
    description: "Zero-dependency local document reader & writer for AI agents: PDF, Word (.docx), Excel (.xlsx), PowerPoint (.pptx), CSV/TSV, and HTML",
    needsPlatforms: false,
  },
  {
    name: "media-ctl",
    description: "Cross-platform screen recording audit trail, video keyframe extraction, media inspection, and offline TTS/STT for AI agents",
    needsPlatforms: false,
  },
  {
    name: "notify-ctl",
    description: "Human-in-the-loop notifications for AI agents across OS desktop, Feishu/Lark, DingTalk, WeCom, Slack, Discord, Telegram, and webhooks",
    needsPlatforms: false,
  },
];

const STANDALONE_BUILD_NATIVE_SH = `#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "\${BASH_SOURCE[0]}")/.." && pwd)"
if [ "$(uname -s)" != "Darwin" ]; then
  echo "Non-Darwin platform: no compilation needed."
  exit 0
fi

SRC_FILE="$ROOT_DIR/platforms/darwin/src/main.swift"
OUT_DIR="$ROOT_DIR/platforms/darwin/bin"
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
  echo "Error: swiftc not found. Run: xcode-select --install" >&2
  exit 1
fi

SDK_FLAGS=()
if [ -n "$DEV_DIR" ] && [ -d "$DEV_DIR/SDKs/MacOSX.sdk" ]; then
  SDK_FLAGS=(-sdk "$DEV_DIR/SDKs/MacOSX.sdk")
fi
CACHE_DIR="/tmp/mac-bridge-swift-cache"
mkdir -p "$CACHE_DIR"

CLANG_MODULE_CACHE_PATH="$CACHE_DIR" DEVELOPER_DIR="\${DEV_DIR:-}" "$SWIFTC" \\
  -O -module-cache-path "$CACHE_DIR" "\${SDK_FLAGS[@]}" \\
  -framework Foundation -framework AppKit -framework CoreGraphics \\
  -framework ApplicationServices -framework Vision -framework Carbon \\
  "$SRC_FILE" -o "$OUT_BIN"
chmod +x "$OUT_BIN"
echo "Built $OUT_BIN"
`;

function collectSharedDeps(toolSrcDir: string): Set<string> {
  const needed = new Set<string>();
  const queue: string[] = [];

  const sharedImportRe = /from\s+["']\.\.\/\.\.\/\.\.\/shared\/lib\/([^"']+)["']/g;
  for (const file of readdirSync(toolSrcDir)) {
    if (!file.endsWith(".ts")) continue;
    const content = readFileSync(join(toolSrcDir, file), "utf8");
    for (const match of content.matchAll(sharedImportRe)) {
      if (!needed.has(match[1])) {
        needed.add(match[1]);
        queue.push(match[1]);
      }
    }
  }

  const localImportRe = /from\s+["']\.\/([^"']+\.ts)["']/g;
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const content = readFileSync(join(SHARED_LIB_DIR, cur), "utf8");
    for (const match of content.matchAll(localImportRe)) {
      if (!needed.has(match[1])) {
        needed.add(match[1]);
        queue.push(match[1]);
      }
    }
  }

  return needed;
}

function buildStandaloneReadme(spec: ToolSpec, version: string): string {
  return `# ${NPM_SCOPE}/${spec.name} (v${version})

${spec.description}

Part of [**itharbors/agent-tools**](${REPO_URL}).

## Quick Install

### Option 1: One-liner (CLI + Agent Skill)
\`\`\`bash
# macOS / Linux
curl -fsSL https://raw.githubusercontent.com/itharbors/agent-tools/main/install.sh | bash -s -- ${spec.name}
\`\`\`

\`\`\`powershell
# Windows PowerShell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/itharbors/agent-tools/main/install.ps1))) -Tools ${spec.name}
\`\`\`

### Option 2: npm
\`\`\`bash
npm install -g ${NPM_SCOPE}/${spec.name}
${spec.name} help
\`\`\`

## Agent Skill

This package includes [\`SKILL.md\`](./SKILL.md) at its root and can be dropped directly into \`.agents/skills/${spec.name}\`, \`~/.gemini/config/skills/${spec.name}\`, or \`~/.claude/skills/${spec.name}\`.

## License & Attribution

Licensed under the **Apache License 2.0** — free for personal and commercial use, provided you retain the attribution notice in [\`NOTICE\`](./NOTICE) when redistributing.
`;
}

function emitModule(outDir: string, file: string, source: string): void {
  const { outputText } = ts.transpileModule(source, {
    fileName: file,
    compilerOptions: {
      target: ts.ScriptTarget.ES2024,
      module: ts.ModuleKind.ESNext,
      rewriteRelativeImportExtensions: true,
    },
  });
  writeFileSync(join(outDir, file.replace(/\.ts$/, ".js")), outputText);
}

function buildToolRelease(spec: ToolSpec, version: string): { name: string; npmName: string; sharedFiles: string[]; hasPlatforms: boolean } {
  const srcRoot = join(ROOT, "tools", spec.name);
  const outRoot = join(RELEASE_DIR, spec.name);
  mkdirSync(outRoot, { recursive: true });

  // 1. Copy bin/, SKILL.md, LICENSE, NOTICE, and optional extra dirs
  mkdirSync(join(outRoot, "bin"), { recursive: true });
  writeFileSync(join(outRoot, "bin", spec.name), `#!/usr/bin/env node
import { main } from "../src/cli.js";
await main(process.argv.slice(2));
`);
  chmodSync(join(outRoot, "bin", spec.name), 0o755);
  cpSync(join(srcRoot, "SKILL.md"), join(outRoot, "SKILL.md"));
  cpSync(join(ROOT, "LICENSE"), join(outRoot, "LICENSE"));
  cpSync(join(ROOT, "NOTICE"), join(outRoot, "NOTICE"));
  writeFileSync(join(outRoot, "README.md"), buildStandaloneReadme(spec, version), "utf8");

  for (const extra of spec.extraDirs ?? []) {
    const extraSrc = join(srcRoot, extra);
    if (existsSync(extraSrc)) {
      cpSync(extraSrc, join(outRoot, extra), { recursive: true });
    }
  }

  // 2. Copy tool src/*.ts with rewritten `./shared/...` imports
  const toolSrcDir = join(srcRoot, "src");
  const outSrcDir = join(outRoot, "src");
  mkdirSync(outSrcDir, { recursive: true });

  for (const file of readdirSync(toolSrcDir)) {
    if (!file.endsWith(".ts")) continue;
    const raw = readFileSync(join(toolSrcDir, file), "utf8");
    const rewritten = raw
      .replaceAll("../../../shared/lib/", "./shared/")
      .replaceAll("tools/chrome-ctl/extension/", "extension/");
    if (rewritten.includes("../../../shared")) {
      throw new Error(`Unrewritten shared import remained in ${spec.name}/src/${file}`);
    }
    emitModule(outSrcDir, file, rewritten);
  }

  // 3. Copy ONLY transitively required shared/lib files into src/shared/
  const sharedFiles = Array.from(collectSharedDeps(toolSrcDir)).sort();
  const outSharedDir = join(outSrcDir, "shared");
  mkdirSync(outSharedDir, { recursive: true });
  for (const sf of sharedFiles) {
    emitModule(outSharedDir, sf, readFileSync(join(SHARED_LIB_DIR, sf), "utf8"));
  }

  // 4. Copy platforms/ + standalone build-native.sh only for tools that need OS native bridges
  if (spec.needsPlatforms) {
    cpSync(SHARED_PLATFORMS_DIR, join(outRoot, "platforms"), {
      recursive: true,
      filter: (src) => !src.includes("__pycache__") && !src.endsWith(".pyc"),
    });
    const macBin = join(outRoot, "platforms/darwin/bin/mac-bridge");
    if (existsSync(macBin)) chmodSync(macBin, 0o755);
    const linuxPy = join(outRoot, "platforms/linux/linux_bridge.py");
    if (existsSync(linuxPy)) chmodSync(linuxPy, 0o755);

    mkdirSync(join(outRoot, "scripts"), { recursive: true });
    const buildSh = join(outRoot, "scripts/build-native.sh");
    writeFileSync(buildSh, STANDALONE_BUILD_NATIVE_SH, "utf8");
    chmodSync(buildSh, 0o755);
  }

  const npmName = `${NPM_SCOPE}/${spec.name}`;
  const pkgJson: Record<string, unknown> = {
    name: npmName,
    version,
    description: spec.description,
    type: "module",
    bin: {
      [spec.name]: `./bin/${spec.name}`,
    },
    files: [
      "bin",
      "src",
      "SKILL.md",
      "README.md",
      "LICENSE",
      "NOTICE",
      ...(spec.extraDirs ?? []),
      ...(spec.needsPlatforms ? ["platforms", "scripts"] : []),
    ],
    engines: {
      node: ">=22.6.0",
    },
    repository: {
      type: "git",
      url: `git+${REPO_URL}.git`,
      directory: `tools/${spec.name}`,
    },
    homepage: REPO_URL,
    bugs: {
      url: `${REPO_URL}/issues`,
    },
    publishConfig: {
      access: "public",
    },
    scripts: {
      ...(spec.needsPlatforms ? { "build:native": "bash ./scripts/build-native.sh" } : {}),
    },
    license: "Apache-2.0",
  };
  writeFileSync(join(outRoot, "package.json"), JSON.stringify(pkgJson, null, 2) + "\n", "utf8");

  return { name: spec.name, npmName, sharedFiles, hasPlatforms: spec.needsPlatforms };
}

function main(): void {
  const rootPkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { version: string };
  if (!temporary) rmSync(RELEASE_DIR, { recursive: true, force: true });
  mkdirSync(RELEASE_DIR, { recursive: true });

  const built = TOOLS.map((t) => buildToolRelease(t, rootPkg.version));

  const routerOut = join(RELEASE_DIR, "desktop-agent-router");
  mkdirSync(routerOut, { recursive: true });
  cpSync(join(ROOT, "skills/desktop-agent-router/SKILL.md"), join(routerOut, "SKILL.md"));
  cpSync(join(ROOT, "LICENSE"), join(routerOut, "LICENSE"));
  cpSync(join(ROOT, "NOTICE"), join(routerOut, "NOTICE"));

  console.log(
    JSON.stringify(
      {
        ok: true,
        version: rootPkg.version,
        releaseDir: RELEASE_DIR,
        packages: built,
        routerSkill: "release/desktop-agent-router/SKILL.md",
      },
      null,
      2,
    ),
  );
}

main();

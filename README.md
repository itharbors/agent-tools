# agent-tools

[![CI](https://github.com/itharbors/agent-tools/actions/workflows/ci.yml/badge.svg)](https://github.com/itharbors/agent-tools/actions/workflows/ci.yml)
[![Release](https://github.com/itharbors/agent-tools/actions/workflows/release.yml/badge.svg)](https://github.com/itharbors/agent-tools/releases)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](./LICENSE)

给 AI Agent 装上跨平台的“眼与手”——面向 **macOS、Windows、Linux** 的 **3 个独立原子化 CLI 工具 + 配套 Agent Skills**（零外部 npm 运行时依赖，全部统一返回 `{ ok, data, error }` JSON）。

## 3 个独立工具一览

每个工具都可以**单独安装、单独使用**，也可以组合使用：

| 优先级 | 工具 / 包名 | 职责 | 配套 Skill |
| --- | --- | --- | --- |
| **1. 浏览器** | `chrome-ctl`<br>(`@itharbors/chrome-ctl`) | Google Chrome / Chromium 四模式操控：CDP `9222`、MV3 扩展桥接 `9333`、隔离托管 `9223`、macOS AppleScript | [`tools/chrome-ctl/SKILL.md`](./tools/chrome-ctl/SKILL.md) |
| **2. 系统与原生 UI** | `desktop-ctl`<br>(`@itharbors/desktop-ctl`) | 应用启停切换 (`app`)、窗口聚焦与分屏 (`window`)、剪贴板文本/图片读写 (`clipboard`)、**原生 UI 无障碍控件树 (`ui`)**、环境自检 (`doctor`) | [`tools/desktop-ctl/SKILL.md`](./tools/desktop-ctl/SKILL.md) |
| **3. 视觉与输入兜底** | `computer-use`<br>(`@itharbors/computer-use`) | 本地 OCR 识字与按文字点击 (`ocr` / `click-text`)、1:1 逻辑坐标截屏 (`screenshot`)、鼠标模拟 (`mouse`)、键盘模拟 (`keyboard`) | [`tools/computer-use/SKILL.md`](./tools/computer-use/SKILL.md) |
| **路由指南** | `desktop-agent-router` | 轻量总路由 Skill，指导 Agent 按可靠性阶梯组合调用上述 3 个工具 | [`skills/desktop-agent-router/SKILL.md`](./skills/desktop-agent-router/SKILL.md) |

---

## 安装与使用（3 种主流方式）

> 前置要求：**Node.js >= 22.6**（推荐 Node 24 LTS，原生直跑 TypeScript）。

### 方式 1：一键脚本安装（推荐，同时装好 CLI 命令 + Agent Skills，支持只装单个工具）

直接从 GitHub Releases 下载预编译好的独立包（macOS 已内置 `arm64 + x86_64` 通用二进制，无需本机编译 Swift），并自动把 `SKILL.md` 链接到 `~/.agents/skills/`、`~/.gemini/config/skills/`、`~/.claude/skills/`：

**macOS / Linux：**
```bash
# 安装全部 3 个工具 + 路由 Skill
curl -fsSL https://raw.githubusercontent.com/itharbors/agent-tools/main/install.sh | bash

# 或者只单独安装某 1 个工具（例如只装 chrome-ctl）
curl -fsSL https://raw.githubusercontent.com/itharbors/agent-tools/main/install.sh | bash -s -- chrome-ctl
```

**Windows (PowerShell)：**
```powershell
# 安装全部工具 + Skills
irm https://raw.githubusercontent.com/itharbors/agent-tools/main/install.ps1 | iex

# 只安装单个工具
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/itharbors/agent-tools/main/install.ps1))) -Tools chrome-ctl
```

### 方式 2：通过 npm 单独安装或 `npx` 直接运行

```bash
# 按需全局安装任意单个包
npm install -g @itharbors/chrome-ctl
npm install -g @itharbors/desktop-ctl
npm install -g @itharbors/computer-use

# 或免安装直接通过 npx 调用
npx @itharbors/chrome-ctl status
```

### 方式 3：通过 Agent Skills 生态（`npx skills add`）引入项目

支持主流 Coding Agent（Antigravity、Claude Code、Cursor、Codex、GitHub Copilot）的 `.agents/skills` 规范：

```bash
npx skills add itharbors/agent-tools --skill chrome-ctl
npx skills add itharbors/agent-tools --skill desktop-ctl
npx skills add itharbors/agent-tools --skill computer-use
npx skills add itharbors/agent-tools --skill desktop-agent-router
```

---

## 三大平台底层驱动对照

对外 CLI 参数与 JSON 输出三端完全一致，底层自动按系统分发：

| 能力 | macOS (`darwin`) | Windows 10/11 (`win32`) | Linux (`linux`) |
| --- | --- | --- | --- |
| **驱动实现** | Swift Universal Binary `mac-bridge` | PowerShell + C# Win32 P/Invoke `win-bridge.ps1`（系统内置，零安装） | Python 3 `linux_bridge.py`（X11 + Wayland） |
| **原生 UI 树 (`desktop-ctl ui`)** | `AXUIElement` | `.NET UIAutomation` | `AT-SPI2` (`gi.repository.Atspi`) |
| **本地 OCR (`computer-use ocr`)** | Apple `Vision` | Windows 原生 WinRT `Windows.Media.Ocr` | `tesseract-ocr` TSV 坐标解析 |
| **鼠键 / 截屏 / 剪贴板** | `CGEvent` / `screencapture` / `NSPasteboard` | `User32` DPI-Aware / `CopyFromScreen` / `Clipboard` | `xdotool` / `grim`·`scrot` / `wl-clipboard`·`xclip` |

安装完成后可随时运行自检：

```bash
desktop-ctl doctor
```

---

## 本地开发与 CI / 自动发版架构

```text
.
├── tools/                        # 3 个独立工具源码
│   ├── chrome-ctl/
│   ├── desktop-ctl/
│   └── computer-use/
├── shared/                       # 开发态共享内核（构建发布包时会自动按依赖内聚并剥离顶层 shared/）
│   ├── lib/
│   └── platforms/{darwin,win32,linux}/
├── skills/desktop-agent-router/  # 轻量总路由 Skill
├── scripts/
│   ├── build-native.sh           # 编译 macOS 原生驱动（UNIVERSAL=1 产出 arm64+x86_64 通用二进制）
│   ├── build-release.ts          # 生成 release/<tool>/ 完全自包含独立发布包
│   └── install-skills.sh         # 本地开发软链脚本
├── install.sh / install.ps1      # 面向终端用户的一键远程安装脚本
└── .github/workflows/
    ├── ci.yml                    # Push / PR 自动跑 macOS + Ubuntu (Xvfb) + Windows 三端矩阵测试
    └── release.yml               # main 版本变更或推送 v* Tag 时，三端验证后自动发 GitHub Release + npm
```

### 发布新版本流程

1. 修改根 [`package.json`](./package.json) 中的 `"version"`（例如 `"0.3.1"`）并推送到 `main` 分支（或直接推送 `git tag v0.3.1 && git push origin v0.3.1`）。
2. GitHub Actions [`release.yml`](./.github/workflows/release.yml) 会自动：
   - 在 **macOS、Ubuntu、Windows** 三端跑通全部测试；
   - 编译 macOS Universal (`arm64 + x86_64`) 原生引擎并打包 4 个零外部依赖的独立产物（`.tar.gz` + `.zip` + `checksums.txt`）发布到 **GitHub Releases**；
   - 若仓库 Secrets 中配置了 `NPM_TOKEN`，自动将 `@itharbors/chrome-ctl`、`@itharbors/desktop-ctl`、`@itharbors/computer-use` 同步发布到 npm。

---

## 开源协议与署名声明（License & Attribution）

本项目采用 **[Apache License 2.0](./LICENSE)** 开源协议：
- 你可以自由地**使用、修改、分发、商用或闭源集成**本项目的全部或单个工具；
- **唯一核心义务（署名声明）**：根据 Apache-2.0 第 4(d) 条，任何包含或衍生自本项目的分发版本，必须在文档、关于页或随附的 `NOTICE` 文件中保留 [`NOTICE`](./NOTICE) 中的来源归属声明（标明使用了 `itharbors/agent-tools`）。

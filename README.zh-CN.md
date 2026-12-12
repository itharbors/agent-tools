<div align="center">

<img src="./assets/banner.svg" alt="agent-tools — 跨平台 AI Agent CLI 与 Skills 工具集" width="100%" />

<br />

[![CI](https://img.shields.io/github/actions/workflow/status/itharbors/agent-tools/ci.yml?branch=main&style=flat-square&label=CI%20%28macOS%20%7C%20Linux%20%7C%20Windows%29)](https://github.com/itharbors/agent-tools/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/itharbors/agent-tools?style=flat-square&color=0284c7)](https://github.com/itharbors/agent-tools/releases)
[![Node](https://img.shields.io/badge/node-%3E%3D22.6-339933?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org)
[![Dependencies](https://img.shields.io/badge/runtime%20deps-0-10b981?style=flat-square)](#仓库架构与本地开发)
[![License](https://img.shields.io/badge/license-Apache--2.0-6366f1?style=flat-square)](./LICENSE)

[English](./README.md) · **简体中文**

</div>

---

**`agent-tools`** 是一套面向 AI Coding Agent（Claude Code、Cursor、Codex、Antigravity、GitHub Copilot 等）的 **3 个独立、零外部运行时依赖的终端 CLI 工具与配套 `SKILL.md`**，在 **macOS、Windows、Linux** 上为 Agent 提供稳定可控的 **Chrome 浏览器操控**、**系统与原生应用 UI 树操控** 以及 **本地 OCR + 1:1 视觉鼠键兜底**。

## 为什么做 `agent-tools`？

给 Agent 接入本机软件操作时，传统方案通常卡在四个痛点上：

- **重型 MCP Server 挤占上下文**：动辄把几十个工具的 JSON Schema 常驻塞进每次对话，还没开始干活先烧掉上万 Token。终端原生 CLI + 渐进式 `SKILL.md` 让 Agent **按需加载、零常驻开销**。
- **纯看图点坐标（Computer Use）既慢又容易点偏**：Retina / HiDPI 屏幕普遍存在 2x 物理像素与 1x 逻辑坐标错位。`agent-tools` 采用 **3 层可靠性阶梯**——优先走协议/DOM 与系统无障碍控件树，次选本地端侧 OCR 按文字点击，最后才退回到自动 1:1 坐标归一化的截屏与鼠键模拟。
- **单系统绑定**：纯浏览器工具管不了系统弹窗与桌面软件，纯 macOS 工具到 Windows / Linux 就失效。本项目的命令参数、JSON 输出格式与 `SKILL.md` **三端完全一致**。
- **真正原子化独立分发**：`chrome-ctl`、`desktop-ctl`、`computer-use` 构建后互不依赖（`chrome-ctl` 仅 ~29 KB），既可整套安装，也可只挑单个工具装进你的项目。

---

## 快速开始

环境要求：**Node.js >= 22.6**（推荐 Node 24 LTS，原生直跑 TypeScript）。Release 预编译包已内置 macOS Universal（`arm64 + x86_64`）原生引擎、Windows 零安装 PowerShell/C# 驱动及 Linux X11/Wayland 驱动。

### 一键安装全套工具 + Agent Skills

```bash
# macOS & Linux
curl -fsSL https://raw.githubusercontent.com/itharbors/agent-tools/main/install.sh | bash
```

```powershell
# Windows (PowerShell)
irm https://raw.githubusercontent.com/itharbors/agent-tools/main/install.ps1 | iex
```

### 按需只安装单个工具

每个包完全独立，不需要拉取整仓：

```bash
# 例如只安装 chrome-ctl（约 29 KB，纯 Node + MV3 浏览器扩展）
curl -fsSL https://raw.githubusercontent.com/itharbors/agent-tools/main/install.sh | bash -s -- chrome-ctl

# 或通过 npm / npx 使用
npm install -g @itharbors/chrome-ctl
npx @itharbors/desktop-ctl doctor

# 或通过通用 Agent Skills CLI 引入当前项目
npx skills add itharbors/agent-tools --skill chrome-ctl
```

---

## 三层工具体系

```mermaid
flowchart LR
    Task["Agent 桌面任务"] --> T1{"网页 / 浏览器?"}
    T1 -- 是 --> C["chrome-ctl<br/>(CDP / 扩展桥接 / 隔离托管)"]
    T1 -- 否 --> T2{"原生 UI 控件树可读?"}
    T2 -- 是 --> D["desktop-ctl<br/>(AX / UIAutomation / AT-SPI2)"]
    T2 -- 稀疏 / Canvas --> O["computer-use<br/>(端侧 OCR & 1:1 截屏鼠键)"]
```

| 工具命令 | npm 包名 | 体积 | 操控范围 | 配套 Skill |
| :--- | :--- | :--- | :--- | :--- |
| **[`chrome-ctl`](./tools/chrome-ctl)** | `@itharbors/chrome-ctl` | ~29 KB | **Chrome 4 种模式**：CDP `:9222`、MV3 扩展本地桥接 `:9333`（免重启直接操控已登录主 Chrome）、隔离托管 `:9223`、macOS AppleScript。 | [`SKILL.md`](./tools/chrome-ctl/SKILL.md) |
| **[`desktop-ctl`](./tools/desktop-ctl)** | `@itharbors/desktop-ctl` | ~198 KB | **系统与原生应用 UI**：应用启停切换、窗口移动与一键分屏、文本/PNG 剪贴板、**跨平台无障碍 UI 控件树 (`ui`)**、环境与权限自检 (`doctor`)。 | [`SKILL.md`](./tools/desktop-ctl/SKILL.md) |
| **[`computer-use`](./tools/computer-use)** | `@itharbors/computer-use` | ~198 KB | **视觉与输入兜底**：本地中英文 OCR 与按文字点击 (`ocr`)、1:1 逻辑坐标归一化截屏、鼠标模拟、智能键盘输入。 | [`SKILL.md`](./tools/computer-use/SKILL.md) |

> 另附第 4 个轻量路由 Skill **[`desktop-agent-router`](./skills/desktop-agent-router/SKILL.md)**，用来指导 Agent 按 `Observe → Act → Verify` 闭环自动选路与降级。

---

## 30 秒上手示例

所有命令统一输出结构化 JSON（`{"ok": true, "data": ...}` 或 `{"ok": false, "error": {"code", "message"}}`），支持 `--compact` 压缩单行输出以节省上下文 Token。

### 1. 低 Token 操控浏览器 (`chrome-ctl`)

```bash
# 提取页面可交互元素、自动生成的 CSS 选择器与坐标（无需每次截图）
$ chrome-ctl snapshot --mode auto --compact
{"ok":true,"data":{"mode":"cdp","title":"Sign in","count":3,"elements":[{"index":0,"tag":"input","selector":"#email","rect":{"x":420,"y":260,"width":320,"height":40}},{"index":1,"tag":"button","text":"Continue","selector":"form > button:nth-of-type(1)"}]}}

# 自动兼容 React/Vue 受控输入框事件并点击等待跳转
$ chrome-ctl type --selector "#email" --text "dev@itharbors.com"
$ chrome-ctl click --text "Continue"
$ chrome-ctl wait --text "Dashboard" --timeout-ms 8000
```

<details>
<summary><strong>使用 MV3 扩展桥接模式（不重启、不开 9222 直接操控你日常已登录的 Chrome）</strong></summary>

Chrome 136+ 已禁止在默认用户配置目录直接开启 `--remote-debugging-port`。如果你希望 Agent 直接操作**当前正在使用、保留全部登录态的主浏览器**：

1. 打开 `chrome://extensions` → 开启右上角**开发者模式** → 点击**加载已解压的扩展程序** → 选择 `chrome-ctl` 内的 `extension/` 目录（`~/.agent-tools/packages/chrome-ctl/extension` 或源码 `tools/chrome-ctl/extension`）。
2. 启动本地 WebSocket 桥接服务：
   ```bash
   chrome-ctl bridge start --bridge-port 9333
   ```
3. 之后所有命令在 `--mode auto` 或 `--mode extension` 下都会自动走扩展通道：
   ```bash
   chrome-ctl tabs --mode extension
   chrome-ctl screenshot --out /tmp/tab.png --mode extension
   ```

</details>

### 2. 结构化操控桌面与原生软件 (`desktop-ctl`)

```bash
# 自检当前系统驱动、权限与显示器缩放信息
$ desktop-ctl doctor

# 将窗口一键分屏到主显示器左半屏
$ desktop-ctl window tile left --app "Slack"

# 直接读取并点击原生控件树（macOS AX / Windows UIAutomation / Linux AT-SPI2）
$ desktop-ctl ui tree --app "Notes" --depth 4 --interactive
$ desktop-ctl ui click --app "System Settings" --role Button --title "允许" --fallback-click

# 读写剪贴板文本与 PNG 图片
$ printf "第一行\n第二行" | desktop-ctl clipboard set --stdin
$ desktop-ctl clipboard save-image /tmp/clipboard.png
```

### 3. 本地端侧 OCR 与 1:1 视觉鼠键兜底 (`computer-use`)

```bash
# 对无障碍树稀疏的应用（微信、Electron、自定义弹窗）直接按屏幕文字定位点击
$ computer-use ocr click "确定" --app "WeChat"

# 1:1 逻辑坐标截屏（自动把 Retina 2x 缩放到逻辑点尺寸，图片像素坐标可直接传给 click）
$ computer-use screenshot --out /tmp/screen.png
$ computer-use click 540 320

# 智能中文/多行输入（自动备份剪贴板 -> macOS Cmd+V / Win&Linux Ctrl+V -> 还原原剪贴板）
$ printf "中文与多行输入\n稳定不丢字" | computer-use type --stdin --method paste
```

---

## 跨平台原生驱动矩阵

零外部 npm 依赖，系统差异全部收敛在统一 JSON 桥接协议之下：

| 能力模块 | macOS (`darwin`) | Windows 10/11 (`win32`) | Linux (`linux`) |
| :--- | :--- | :--- | :--- |
| **驱动形态** | Swift 编译 Universal 二进制 (`arm64` + `x86_64`) | 系统内置 PowerShell 5.1+ `-STA` + 内联 C# Win32 P/Invoke | Python 3（X11 + Wayland 双栈） |
| **原生 UI 控件树** | `ApplicationServices` (`AXUIElement`) | `.NET UIAutomation` (`AutomationElement`) | `AT-SPI2` (`gi.repository.Atspi`) |
| **端侧本地 OCR** | Apple `Vision` (`VNRecognizeTextRequest`) | Windows 内置 WinRT `Windows.Media.Ocr` | `tesseract-ocr` TSV 坐标映射 |
| **鼠键与截屏** | `CGEvent` · `screencapture` + `sips` | DPI-Aware `User32` (`SendInput`) · `CopyFromScreen` | `xdotool` / `libX11` · `grim` / `maim` / `scrot` |
| **系统剪贴板** | `AppKit` (`NSPasteboard` PNG + UTF-8) | `System.Windows.Forms.Clipboard` | `wl-clipboard` / `xclip` |

<details>
<summary><strong>系统权限与 Linux 依赖说明</strong></summary>

- **macOS**：首次使用在终端运行 `desktop-ctl doctor --prompt`，按提示在「系统设置 → 隐私与安全性」中为终端或 Agent 宿主开启 **辅助功能（Accessibility）** 与 **录屏（Screen Recording）**。
- **Windows**：Windows 10/11 开箱即用，无需额外安装任何组件。
- **Linux**：按需安装桌面工具（`desktop-ctl doctor` 会自动检测并提示缺失项）：
  ```bash
  # Ubuntu / Debian (X11)
  sudo apt-get install -y xdotool wmctrl xclip scrot tesseract-ocr tesseract-ocr-chi-sim python3-gi gir1.2-atspi-2.0
  ```

</details>

---

## 仓库架构与本地开发

源码态通过 `shared/` 维护单一事实源；执行 `npm run build` 时，`scripts/build-release.ts` 会自动追踪每个工具的真实 import 依赖图，在 `release/<tool>/` 下生成**彻底剥离外部 `shared/`、可独立分发或 `npm publish` 的自包含包**。

```text
agent-tools/
├── tools/
│   ├── chrome-ctl/            # 浏览器操控 CLI + MV3 扩展 + SKILL.md
│   ├── desktop-ctl/           # 系统/窗口/剪贴板/UI 树 CLI + SKILL.md
│   └── computer-use/          # 截屏/端侧 OCR/鼠键兜底 CLI + SKILL.md
├── skills/
│   └── desktop-agent-router/  # 跨工具优先级路由 SKILL.md
├── shared/                    # 开发态共享层（构建发布包时自动按需内联并剥离）
│   ├── lib/
│   └── platforms/{darwin,win32,linux}/
├── scripts/
│   ├── build-native.sh        # 编译 macOS Swift 驱动（UNIVERSAL=1 产出双架构通用二进制）
│   └── build-release.ts       # 生成 release/<tool>/ 独立可发布包
├── install.sh / install.ps1   # 远程一键安装器
└── tests/smoke.test.ts        # 三端 CI + /tmp 仓库外隔离运行测试套件
```

```bash
npm run build          # 编译原生桥接 + 生成 release/* 独立包
npm test               # 运行全套测试（已在 GitHub Actions macOS / Ubuntu / Windows 三端实测通过）
```

> **版本发布**：修改根 `package.json` 的 `"version"` 并推送到 `main` 分支（或推送 `v*` Tag），GitHub Actions 会自动跑完三端测试并发布新版本 GitHub Release 独立包（若配置了 `NPM_TOKEN` Secret 还会自动同步发到 npm）。

---

## 开源协议与署名要求

本项目基于 **[Apache License 2.0](./LICENSE)** 开源：

- 允许自由**使用、修改、分发、商用及闭源集成**；
- 根据 Apache-2.0 **第 4(d) 条**，任何包含或衍生自本项目的软件在分发时，必须在文档、关于页或随附声明中保留 **[`NOTICE`](./NOTICE)** 中的归属声明（注明使用了 [`itharbors/agent-tools`](https://github.com/itharbors/agent-tools)）。

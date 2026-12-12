<div align="center">

<img src="./assets/banner.svg" alt="agent-tools — 7 个模块化跨平台 AI Agent CLI 与 Skills 工具集" width="100%" />

<br />

[![CI](https://img.shields.io/github/actions/workflow/status/itharbors/agent-tools/ci.yml?branch=main&style=flat-square&label=CI%20%28macOS%20%7C%20Linux%20%7C%20Windows%29)](https://github.com/itharbors/agent-tools/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/itharbors/agent-tools?style=flat-square&color=0284c7)](https://github.com/itharbors/agent-tools/releases)
[![Node](https://img.shields.io/badge/node-%3E%3D22.6-339933?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org)
[![Dependencies](https://img.shields.io/badge/runtime%20deps-0-10b981?style=flat-square)](#仓库架构与本地开发)
[![License](https://img.shields.io/badge/license-Apache--2.0-6366f1?style=flat-square)](./LICENSE)

[English](./README.md) · **简体中文**

</div>

---

**`agent-tools`** 是一套面向 AI Coding Agent（Claude Code、Cursor、Codex、Antigravity、GitHub Copilot 等）的 **7 个独立、零外部运行时依赖的终端 CLI 工具与配套 `SKILL.md`**，在 **macOS、Windows、Linux** 上为 Agent 一次性配齐 **浏览器操控、系统与原生应用 UI 树、端侧 OCR 与 1:1 视觉兜底、持久交互式伪终端（PTY）、零依赖 Office/PDF 文档读写、操作录屏与本地语音、以及多渠道人类通知审批**。

## 为什么选择 `agent-tools`？

- **零常驻上下文税**：重型 MCP Server 每次对话都要塞入大量 Schema；终端原生 CLI + 渐进式 `SKILL.md` 让 Agent **按需加载、平时零 Token 消耗**。
- **三层 GUI 可靠性阶梯**：告别高延迟且容易在 Retina/HiDPI 屏幕上点偏 2 倍坐标的纯视觉方案，按 **浏览器 `@e1` 短引用 / DOM→Markdown** → **系统原生无障碍控件树 (`ui`)** → **端侧本地 OCR 按文字点击** → **1:1 逻辑坐标截屏鼠键** 逐级降级。
- **三大系统完全对齐**：所有命令参数与 JSON 返回信封（`{"ok": true, "data": ...}`）在 macOS、Windows 10/11、Linux (X11 & Wayland) 上完全一致。
- **真正原子化独立分发**：构建后 7 个工具互不依赖（纯 Node 工具仅 15～30 KB），既可整套安装，也可只挑任意 1 个装进项目。

---

## 快速开始

环境要求：**Node.js >= 22.6**（推荐 Node 24 LTS）。Release 预编译包已内置 macOS Universal（`arm64 + x86_64`）原生二进制、Windows 零安装 PowerShell/C# 驱动及 Linux X11/Wayland 驱动。

### 一键安装全套（7 个 CLI + 8 个 Agent Skills）

```bash
# macOS & Linux
curl -fsSL https://raw.githubusercontent.com/itharbors/agent-tools/main/install.sh | bash
```

```powershell
# Windows (PowerShell)
irm https://raw.githubusercontent.com/itharbors/agent-tools/main/install.ps1 | iex
```

### 按需只安装指定工具

```bash
# 只装你需要的单个或多个工具
curl -fsSL https://raw.githubusercontent.com/itharbors/agent-tools/main/install.sh | bash -s -- chrome-ctl doc-ctl

# 或通过 npm / npx 使用
npm install -g @itharbors/chrome-ctl @itharbors/term-ctl
npx @itharbors/doc-ctl read report.xlsx

# 或通过通用 Agent Skills CLI 引入项目
npx skills add itharbors/agent-tools --skill chrome-ctl
```

---

## 7 个模块化原子工具

| 工具命令 | npm 包名 | 赋予 Agent 的能力 | 配套 Skill |
| :--- | :--- | :--- | :--- |
| **[`chrome-ctl`](./tools/chrome-ctl)** | `@itharbors/chrome-ctl` | **Chrome 四模式操控**（CDP `:9222`、MV3 扩展桥接 `:9333` 免重启控主浏览器、隔离托管 `:9223`、macOS AppleScript）、**`@e1/@e2` 短编号引用**、**免 API Key 网页转干净 Markdown**。 | [`SKILL.md`](./tools/chrome-ctl/SKILL.md) |
| **[`desktop-ctl`](./tools/desktop-ctl)** | `@itharbors/desktop-ctl` | **系统与原生应用 UI**：应用启停切换、窗口一键分屏、文本/PNG 剪贴板、**跨平台无障碍 UI 控件树 (`ui`)**、环境与权限自检 (`doctor`)。 | [`SKILL.md`](./tools/desktop-ctl/SKILL.md) |
| **[`computer-use`](./tools/computer-use)** | `@itharbors/computer-use` | **视觉与输入兜底**：本地中英文 OCR 与按文字点击 (`ocr`)、1:1 逻辑坐标截屏、鼠标模拟、智能键盘输入（自动适配 `Cmd+V` / `Ctrl+V`）。 | [`SKILL.md`](./tools/computer-use/SKILL.md) |
| **[`term-ctl`](./tools/term-ctl)** | `@itharbors/term-ctl` | **持久交互式伪终端 (PTY)**：操控 `ssh`、`python/sqlite` REPL、交互式 CLI 向导及后台常驻开发服务（`start/wait/send/key/read/stop`），永不卡死单次 shell。 | [`SKILL.md`](./tools/term-ctl/SKILL.md) |
| **[`doc-ctl`](./tools/doc-ctl)** | `@itharbors/doc-ctl` | **零依赖 Office & PDF 套件**：基于 `node:zlib` 原生将 `.pdf`、`.docx`、`.xlsx`、`.pptx`、`.csv`、`.html` 转为干净 Markdown 与结构化 JSON，并支持直接生成 `.docx` 和 `.xlsx`。 | [`SKILL.md`](./tools/doc-ctl/SKILL.md) |
| **[`media-ctl`](./tools/media-ctl)** | `@itharbors/media-ctl` | **录屏审计与本地音视频**：录制 Agent 桌面操作回放视频 (`record start/stop`)、提取视频关键帧供视觉模型审阅 (`frames`)、本地离线语音合成/转写 (`speak/transcribe`)。 | [`SKILL.md`](./tools/media-ctl/SKILL.md) |
| **[`notify-ctl`](./tools/notify-ctl)** | `@itharbors/notify-ctl` | **远程拍人与审批通知**：支持系统原生弹窗、**飞书**（含加签卡片）、**钉钉**（含加签）、**企业微信**、**Slack**、**Discord**、**Telegram**（支持附带现场截图）。 | [`SKILL.md`](./tools/notify-ctl/SKILL.md) |

> 另配第 8 个轻量总路由 Skill **[`desktop-agent-router`](./skills/desktop-agent-router/SKILL.md)**，指导 Agent 按场景选择并安全组合以上 7 个工具。

---

## 60 秒实战速览

### 1. `@e1` 短编号极速操控浏览器 + 网页一键转 Markdown (`chrome-ctl`)

```bash
# 自动为可见交互元素打上 @e1, @e2 短编号
$ chrome-ctl snapshot --compact
{"ok":true,"data":{"mode":"cdp","count":2,"elements":[{"ref":"@e1","tag":"input","selector":"#email"},{"ref":"@e2","tag":"button","text":"Continue"}]}}

# 直接用 @e1 / @e2 填表点击，并将当前页面净化为干净的 GFM Markdown
$ chrome-ctl type @e1 "dev@itharbors.com"
$ chrome-ctl click @e2
$ chrome-ctl markdown --selector "article"
```

### 2. 原生无障碍树与端侧 OCR 文字定位 (`desktop-ctl` + `computer-use`)

```bash
$ desktop-ctl window tile left --app "Slack"
$ desktop-ctl ui click --app "System Settings" --role Button --title "允许" --fallback-click

# 遇到自绘 Canvas / Electron 软件直接用本地 OCR 按按钮文字点击
$ computer-use ocr click "确定" --app "WeChat"
```

### 3. 交互式 REPL、Office 文档读写与飞书/桌面拍人 (`term-ctl` + `doc-ctl` + `notify-ctl`)

```bash
# 驱动交互式 Python REPL（实时识别无换行的 ">>>" 提示符）
$ term-ctl start --name py "python3 -i"
$ term-ctl wait --name py --text ">>>"
$ term-ctl send --name py "print(6 * 7)"
$ term-ctl wait --name py --text "42" && term-ctl stop --name py

# 免装 Python 依赖直接读取 Excel 为 Markdown 表格，或从 JSON 生成 .xlsx
$ doc-ctl read Q4-budget.xlsx --sheet "Summary"
$ printf '[{"项目":"算力","金额":1200}]' | doc-ctl write-xlsx --out out.xlsx --stdin

# 遇到需要人类确认的节点，一键发飞书/Slack/系统通知
$ notify-ctl send "订单金额已核对，等待你确认提交" --level warn
```

---

## 仓库架构与本地开发

源码态由 `shared/` 维护单一事实源；执行 `npm run build` 时，打包器会自动按各工具真实的 import 依赖图生成 `release/<tool>/` 独立交付包（纯 Node 工具自动剔除原生驱动二进制）。

```bash
npm run build          # 编译 macOS Universal 二进制 + 生成 7 个独立 release/* 发布包
npm test               # 运行三端 CI + 仓库外 /tmp 隔离测试套件
```

---

## 开源协议与署名要求

本项目基于 **[Apache License 2.0](./LICENSE)** 开源：允许自由使用、修改、分发、商用及闭源集成；根据第 **4(d)** 条，任何再分发或衍生作品须保留 **[`NOTICE`](./NOTICE)** 中的归属声明（注明使用了 [`itharbors/agent-tools`](https://github.com/itharbors/agent-tools)）。

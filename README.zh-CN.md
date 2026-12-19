<img src="./assets/banner.svg" width="100%" alt="agent-tools · macOS / Windows / Linux">

<p align="center">
  <a href="#快速安装">快速安装</a>　·　<a href="#按任务选择工具">工具索引</a>　·　<a href="#使用示例">使用示例</a>　·　<a href="./README.md">English</a>
</p>

# 让 Agent 从命令行操作电脑

7 个独立的命令行工具，配套 8 个 Agent Skills。按需安装，通过 JSON 读取每一步的执行结果。

<img src="./assets/demo-zh-CN.gif" width="100%" alt="chrome-ctl 通过页面快照定位 @e1，点击「查看更新记录」，再把展开的内容提取为 Markdown">

> 演示使用本地样例页。终端仅展示关键返回字段，省略了连接参数。

## 快速安装

需要 [Node.js](https://nodejs.org/) 22.6 或更高版本。从最新 GitHub Release 一键安装全部 7 个命令行工具和 8 个 Agent Skills，安装后运行 `chrome-ctl help` 验证。

**macOS / Linux**

```bash
curl -fsSL https://raw.githubusercontent.com/itharbors/agent-tools/main/install.sh | bash
chrome-ctl help
```

<details>
<summary><strong>Windows · PowerShell</strong></summary>

```powershell
irm https://raw.githubusercontent.com/itharbors/agent-tools/main/install.ps1 | iex
chrome-ctl help
```

</details>

<details>
<summary><strong>只安装需要的工具</strong></summary>

传入工具名即可按需安装指定的命令行工具及配套 Skills。

**macOS / Linux**

```bash
curl -fsSL https://raw.githubusercontent.com/itharbors/agent-tools/main/install.sh | bash -s -- chrome-ctl doc-ctl
```

**Windows · PowerShell**

```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/itharbors/agent-tools/main/install.ps1))) -Tools chrome-ctl,doc-ctl
```

</details>

## 按任务选择工具

点击工具名查看对应的 Skill、命令参数和使用示例。

| 工具 | 适用场景 | 示例命令 |
| --- | --- | --- |
| [`chrome-ctl`](./tools/chrome-ctl/SKILL.md) | 浏览网页、填写表单、提取 Markdown | `chrome-ctl snapshot` |
| [`desktop-ctl`](./tools/desktop-ctl/SKILL.md) | 查找窗口、操作应用控件、管理剪贴板 | `desktop-ctl window list` |
| [`computer-use`](./tools/computer-use/SKILL.md) | 截图、识别文字、模拟鼠标和键盘 | `computer-use displays` |
| [`term-ctl`](./tools/term-ctl/SKILL.md) | 运行交互式程序、管理终端会话 | `term-ctl list` |
| [`doc-ctl`](./tools/doc-ctl/SKILL.md) | 读取 PDF 和 Office 文件、生成 Word 和 Excel | `doc-ctl read report.xlsx` |
| [`media-ctl`](./tools/media-ctl/SKILL.md) | 录制屏幕、提取关键帧、处理音频 | `media-ctl doctor` |
| [`notify-ctl`](./tools/notify-ctl/SKILL.md) | 发送桌面通知或团队消息 | `notify-ctl send "任务完成" --channel desktop` |

第 8 个 Skill [`desktop-agent-router`](./skills/desktop-agent-router/SKILL.md) 帮助 Agent 选择工具。比如点击按钮时，在网页中优先定位 DOM 元素，在桌面应用中先查找原生控件，找不到时再尝试 OCR。

## 使用示例

### 从浏览器提取更新记录

连接 Chrome 后，先用快照查看当前页面上的按钮和链接。演示中“查看更新记录”按钮的编号是 `@e1`。请按实际快照替换编号，页面变化后重新获取快照。

```bash
chrome-ctl snapshot
chrome-ctl click @e1
chrome-ctl markdown
```

<details>
<summary><strong>如何连接 Chrome？</strong></summary>

使用独立的浏览器配置启动 Chrome，打开项目的发布记录。

```bash
chrome-ctl launch --url https://github.com/itharbors/agent-tools/releases
chrome-ctl snapshot --mode cdp
```

如果要操作已经登录的 Chrome，可以使用扩展桥接。

1. 打开 `chrome://extensions`，启用开发者模式，选择“加载已解压的扩展程序”。
2. 选择安装目录中的 `~/.agent-tools/packages/chrome-ctl/extension`，或源码中的 [extension](./tools/chrome-ctl/extension)。
3. 运行 `chrome-ctl bridge start --bridge-port 9333`，保持该终端开启。
4. 在另一个终端运行 `chrome-ctl snapshot --mode extension`。后续命令也可指定 `--mode extension`。

</details>

<details>
<summary><strong>在同一个终端会话中运行 Python</strong></summary>

```bash
term-ctl start --name py "python3 -i"
term-ctl wait --name py --text ">>>"
term-ctl send --name py "print(6 * 7)"
term-ctl wait --name py --text "42"
term-ctl stop --name py
```

</details>

<details>
<summary><strong>创建 Excel 表格并读回内容</strong></summary>

在 Bash 中执行以下命令，会在当前目录写入 `out.xlsx`。

```bash
printf '[{"项目":"算力","金额":1200}]' | doc-ctl write-xlsx --out out.xlsx --stdin
doc-ctl read out.xlsx
```

</details>

<details>
<summary><strong>检查桌面权限和系统依赖</strong></summary>

先运行 `desktop-ctl doctor` 检查桌面环境，运行 `media-ctl doctor` 检查录屏及音视频工具。

- **macOS** 可运行 `desktop-ctl doctor --prompt` 请求权限，按需在系统设置中开启辅助功能和屏幕录制。
- **Windows** 的桌面功能使用 PowerShell 和 UI Automation。
- **Linux** 的部分功能依赖 X11、AT-SPI 和 Tesseract。Ubuntu 上可以按需安装以下软件包。

```bash
sudo apt-get install xdotool wmctrl xclip scrot tesseract-ocr tesseract-ocr-chi-sim python3-gi gir1.2-atspi-2.0
```

</details>

## 本地开发

推荐使用 Node.js 24。在仓库根目录执行以下命令。

```bash
npm ci
npm run typecheck
npm run build
npm test
```

构建脚本将 7 个独立工具包和路由 Skill 输出到 `release/`。本地测试默认跳过真实剪贴板写入。

[持续集成](https://github.com/itharbors/agent-tools/actions/workflows/ci.yml) · [发布记录](https://github.com/itharbors/agent-tools/releases)

## 开源协议

[Apache License 2.0](./LICENSE) · [署名声明](./NOTICE)

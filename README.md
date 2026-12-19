<img src="./assets/banner.svg" width="100%" alt="agent-tools · macOS / Windows / Linux">

<p align="center">
  <a href="#quick-start">Quick start</a>　·　<a href="#choose-a-tool">Tools</a>　·　<a href="#examples">Examples</a>　·　<a href="./README.zh-CN.md">简体中文</a>
</p>

# Let agents use your computer from the command line

Seven independent CLI tools and eight Agent Skills. Install the tools you need and read the results of each step as JSON.

<img src="./assets/demo.gif" width="100%" alt="chrome-ctl finds the View release notes button as @e1 in a snapshot, clicks it and extracts the expanded notes as Markdown">

> This demo runs on a local sample page. The terminal shows selected output fields and omits connection flags.

## Quick start

Requires [Node.js](https://nodejs.org/) 22.6 or later. Install all seven CLI tools and eight Agent Skills from the latest GitHub Release, then run `chrome-ctl help` to verify.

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
<summary><strong>Install individual tools</strong></summary>

Pass the tool names you need to install only selected CLIs and their matching Skills.

**macOS / Linux**

```bash
curl -fsSL https://raw.githubusercontent.com/itharbors/agent-tools/main/install.sh | bash -s -- chrome-ctl doc-ctl
```

**Windows · PowerShell**

```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/itharbors/agent-tools/main/install.ps1))) -Tools chrome-ctl,doc-ctl
```

</details>

## Choose a tool

Select a tool to open its Skill with command options and examples.

| Tool | What it does | Example |
| --- | --- | --- |
| [`chrome-ctl`](./tools/chrome-ctl/SKILL.md) | Browse pages, fill forms and extract Markdown | `chrome-ctl snapshot` |
| [`desktop-ctl`](./tools/desktop-ctl/SKILL.md) | Find windows, use native controls and manage the clipboard | `desktop-ctl window list` |
| [`computer-use`](./tools/computer-use/SKILL.md) | Capture screenshots, recognize text and control the mouse and keyboard | `computer-use displays` |
| [`term-ctl`](./tools/term-ctl/SKILL.md) | Run interactive programs and manage terminal sessions | `term-ctl list` |
| [`doc-ctl`](./tools/doc-ctl/SKILL.md) | Read PDFs and Office files, create Word documents and Excel workbooks | `doc-ctl read report.xlsx` |
| [`media-ctl`](./tools/media-ctl/SKILL.md) | Record the screen, extract keyframes and process audio | `media-ctl doctor` |
| [`notify-ctl`](./tools/notify-ctl/SKILL.md) | Send desktop alerts or team messages | `notify-ctl send "Done" --channel desktop` |

The eighth Skill, [`desktop-agent-router`](./skills/desktop-agent-router/SKILL.md), helps agents choose a tool. To click a button, for example, an agent can find the DOM element on a web page or a native control in a desktop app, then fall back to OCR if needed.

## Examples

### Extract release notes from a browser

After connecting to Chrome, take a snapshot to find the buttons and links on the page. In the demo, the **View release notes** button is `@e1`. Use the reference from your own snapshot and take a new snapshot when the page changes.

```bash
chrome-ctl snapshot
chrome-ctl click @e1
chrome-ctl markdown
```

<details>
<summary><strong>Connect to Chrome</strong></summary>

Launch Chrome with an isolated profile and open the project's releases page.

```bash
chrome-ctl launch --url https://github.com/itharbors/agent-tools/releases
chrome-ctl snapshot --mode cdp
```

To work in a Chrome profile where you're already signed in, use the extension bridge.

1. Open `chrome://extensions`, enable **Developer mode** and select **Load unpacked**.
2. Choose `~/.agent-tools/packages/chrome-ctl/extension` from the installation or [extension](./tools/chrome-ctl/extension) from the source tree.
3. Run `chrome-ctl bridge start --bridge-port 9333` and keep that terminal open.
4. Run `chrome-ctl snapshot --mode extension` in another terminal. Use `--mode extension` on subsequent commands to keep using the bridge.

</details>

<details>
<summary><strong>Run Python in a persistent terminal session</strong></summary>

```bash
term-ctl start --name py "python3 -i"
term-ctl wait --name py --text ">>>"
term-ctl send --name py "print(6 * 7)"
term-ctl wait --name py --text "42"
term-ctl stop --name py
```

</details>

<details>
<summary><strong>Create an Excel workbook and read it back</strong></summary>

Run these commands in Bash to write `out.xlsx` in the current directory.

```bash
printf '[{"Item":"Compute","Amount":1200}]' | doc-ctl write-xlsx --out out.xlsx --stdin
doc-ctl read out.xlsx
```

</details>

<details>
<summary><strong>Check desktop permissions and system dependencies</strong></summary>

Run `desktop-ctl doctor` to inspect your desktop environment and `media-ctl doctor` to check recording and media tools.

- **macOS** users can run `desktop-ctl doctor --prompt` and grant Accessibility and Screen Recording permissions in System Settings as needed.
- **Windows** desktop commands use PowerShell and UI Automation.
- **Linux** features may require X11, AT-SPI or Tesseract. On Ubuntu, install the packages you need from this list.

```bash
sudo apt-get install xdotool wmctrl xclip scrot tesseract-ocr tesseract-ocr-chi-sim python3-gi gir1.2-atspi-2.0
```

</details>

## Local development

We recommend Node.js 24. Run these commands from the repository root.

```bash
npm ci
npm run typecheck
npm run build
npm test
```

The build writes seven standalone packages and the router Skill to `release/`. Local tests skip clipboard writes by default.

[CI runs](https://github.com/itharbors/agent-tools/actions/workflows/ci.yml) · [Releases](https://github.com/itharbors/agent-tools/releases)

## License

[Apache License 2.0](./LICENSE) · [Attribution notice](./NOTICE)

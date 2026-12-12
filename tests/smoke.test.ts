import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseCliArgs } from "../shared/lib/args.ts";
import { execCmd } from "../shared/lib/exec.ts";
import {
  LINUX_BRIDGE_SCRIPT,
  pasteModifier,
  resolveBridgeInvocation,
  WIN32_BRIDGE_SCRIPT,
} from "../shared/lib/platform.ts";
import { callExtensionBridge, getBridgeStatus, startBridgeServer } from "../tools/chrome-ctl/src/bridge.ts";
import { buildZipArchive } from "../tools/doc-ctl/src/zip.ts";
import { computeFeishuSign } from "../tools/notify-ctl/src/providers.ts";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const BINS = {
  chrome: join(ROOT, "tools/chrome-ctl/bin/chrome-ctl"),
  desktop: join(ROOT, "tools/desktop-ctl/bin/desktop-ctl"),
  cu: join(ROOT, "tools/computer-use/bin/computer-use"),
  term: join(ROOT, "tools/term-ctl/bin/term-ctl"),
  doc: join(ROOT, "tools/doc-ctl/bin/doc-ctl"),
  media: join(ROOT, "tools/media-ctl/bin/media-ctl"),
  notify: join(ROOT, "tools/notify-ctl/bin/notify-ctl"),
};

function hasCommand(cmd: string): boolean {
  const checker = process.platform === "win32" ? "where.exe" : "which";
  return spawnSync(checker, [cmd], { stdio: "ignore" }).status === 0;
}

async function runBin(binPath: string, args: string[], opts: { stdin?: string; env?: NodeJS.ProcessEnv } = {}) {
  const res = await execCmd(process.execPath, [binPath, ...args, "--compact"], {
    stdin: opts.stdin,
    env: opts.env ?? process.env,
    timeoutMs: 30_000,
  });
  return { code: res.code, json: JSON.parse(res.stdout.trim()), stderr: res.stderr };
}

test("parseCliArgs and cross-platform helpers (darwin / win32 / linux)", () => {
  const parsed = parseCliArgs(["scroll", "--dy", "-350", "--x=-120", "--compact", "--", "--not-a-flag"]);
  assert.deepEqual(parsed.positionals, ["scroll", "--not-a-flag"]);
  assert.equal(parsed.int("dy"), -350);
  assert.equal(parsed.int("x"), -120);

  assert.equal(pasteModifier("darwin"), "cmd");
  assert.equal(pasteModifier("win32"), "ctrl");
  assert.equal(pasteModifier("linux"), "ctrl");

  assert.equal(resolveBridgeInvocation("win32").ready, true);
  assert.equal(resolveBridgeInvocation("linux").ready, true);
  if (process.platform === "darwin") {
    assert.equal(resolveBridgeInvocation("darwin").ready, true);
  }
});

test("all 7 standalone CLI tools respond cleanly to help", async () => {
  for (const [key, bin] of Object.entries(BINS)) {
    const { code, json } = await runBin(bin, ["help"]);
    assert.equal(code, 0, `${key} help failed`);
    assert.equal(json.ok, true, `${key} help ok=false`);
  }
});

test("desktop-ctl doctor, app, window, clipboard, and ui work on current host OS", async () => {
  const doc = await runBin(BINS.desktop, ["doctor"]);
  assert.equal(doc.code, 0, JSON.stringify(doc.json));
  assert.equal(doc.json.ok, true);
  assert.equal(doc.json.data.nativeBridge.ready, true);

  const apps = await runBin(BINS.desktop, ["app", "list"]);
  assert.equal(apps.code, 0, JSON.stringify(apps.json));
  assert.ok(Array.isArray(apps.json.data.apps));

  const wins = await runBin(BINS.desktop, ["window", "list"]);
  assert.equal(wins.code, 0, JSON.stringify(wins.json));
  assert.ok(Array.isArray(wins.json.data.windows));

  const ui = await runBin(BINS.desktop, ["ui", "tree", "--depth", "2", "--max-nodes", "10", "--interactive"]);
  if (ui.json.ok) {
    assert.ok(Array.isArray(ui.json.data.nodes));
  } else {
    assert.ok(
      ["PERMISSION_DENIED", "AT_SPI_UNAVAILABLE", "NOT_FOUND", "WIN32_BRIDGE_ERROR"].includes(ui.json.error.code),
      `Unexpected UI error code: ${JSON.stringify(ui.json)}`,
    );
  }

  const canRunClipboard =
    process.platform === "darwin" ||
    process.platform === "win32" ||
    (process.platform === "linux" && Boolean(process.env.DISPLAY) && hasCommand("xclip"));

  if (canRunClipboard && process.env.AGENT_TOOLS_TEST_CLIPBOARD === "1") {
    const orig = await runBin(BINS.desktop, ["clipboard", "get"]);
    if (orig.json.ok) {
      const inPng = join(tmpdir(), `agent-tools-in-${Date.now()}.png`);
      const outPng = join(tmpdir(), `agent-tools-out-${Date.now()}.png`);
      try {
        const token = "desktop-ctl-cross-platform\nline2";
        const setRes = await runBin(BINS.desktop, ["clipboard", "set", "--stdin"], { stdin: token });
        assert.equal(setRes.code, 0, JSON.stringify(setRes.json));
        const getRes = await runBin(BINS.desktop, ["clipboard", "get"]);
        assert.equal(getRes.json.data.text?.replace(/\r\n/g, "\n"), token);

        writeFileSync(
          inPng,
          Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aRX0AAAAASUVORK5CYII=", "base64"),
        );
        const setImg = await runBin(BINS.desktop, ["clipboard", "set-image", inPng]);
        assert.equal(setImg.code, 0, JSON.stringify(setImg.json));
        const saveImg = await runBin(BINS.desktop, ["clipboard", "save-image", outPng]);
        assert.equal(saveImg.code, 0, JSON.stringify(saveImg.json));
        assert.ok(existsSync(outPng) && statSync(outPng).size > 0);
        await runBin(BINS.desktop, ["clipboard", "clear"]);
      } finally {
        if (typeof orig.json.data?.text === "string" && orig.json.data.text.length > 0) {
          await runBin(BINS.desktop, ["clipboard", "set", "--stdin"], { stdin: orig.json.data.text });
        }
        for (const p of [inPng, outPng]) {
          try { if (existsSync(p)) unlinkSync(p); } catch {}
        }
      }
    }
  }
});

test("computer-use displays, mouse pos, keyboard validation, and native OCR work", async () => {
  const disp = await runBin(BINS.cu, ["displays"]);
  assert.equal(disp.code, 0, JSON.stringify(disp.json));
  assert.ok(Array.isArray(disp.json.data.displays) && disp.json.data.displays.length >= 1);

  const pos = await runBin(BINS.cu, ["pos"]);
  assert.equal(pos.code, 0, JSON.stringify(pos.json));
  assert.equal(typeof pos.json.data.x, "number");

  const badKey = await runBin(BINS.cu, ["press", "not_a_real_key_123"]);
  assert.equal(badKey.code, 1);
  assert.equal(badKey.json.error.code, "INVALID_KEY");

  if (process.platform === "darwin") {
    const imgPath = join(tmpdir(), `cu-ocr-test-${Date.now()}.png`);
    const swiftBin = existsSync("/Library/Developer/CommandLineTools/usr/bin/swift")
      ? "/Library/Developer/CommandLineTools/usr/bin/swift"
      : "swift";
    const swiftScript = `
import AppKit
let size = NSSize(width: 600, height: 200)
let img = NSImage(size: size)
img.lockFocus()
NSColor.white.setFill()
NSRect(origin: .zero, size: size).fill()
let attrs: [NSAttributedString.Key: Any] = [
  .font: NSFont.boldSystemFont(ofSize: 42),
  .foregroundColor: NSColor.black
]
("HELLO COMPUTER USE" as NSString).draw(at: NSPoint(x: 30, y: 75), withAttributes: attrs)
img.unlockFocus()
if let tiff = img.tiffRepresentation,
   let rep = NSBitmapImageRep(data: tiff),
   let png = rep.representation(using: .png, properties: [:]) {
  try png.write(to: URL(fileURLWithPath: ${JSON.stringify(imgPath)}))
}
`;
    const swiftEnv = existsSync("/Library/Developer/CommandLineTools")
      ? { ...process.env, DEVELOPER_DIR: "/Library/Developer/CommandLineTools", CLANG_MODULE_CACHE_PATH: "/tmp/mac-bridge-swift-cache" }
      : process.env;
    const render = await execCmd(swiftBin, ["-"], { stdin: swiftScript, env: swiftEnv, timeoutMs: 30_000 });
    assert.equal(render.code, 0, render.stderr);

    try {
      const ocr = await runBin(BINS.cu, [
        "ocr",
        "image",
        imgPath,
        "--origin-x",
        "100",
        "--origin-y",
        "50",
        "--logical-width",
        "300",
        "--logical-height",
        "100",
      ]);
      assert.equal(ocr.code, 0, JSON.stringify(ocr.json));
      assert.ok(ocr.json.data.text.toUpperCase().includes("HELLO"));
      const first = ocr.json.data.items[0];
      assert.ok(first.centerX >= 100 && first.centerX <= 400);
      assert.ok(first.centerY >= 50 && first.centerY <= 150);
    } finally {
      try { unlinkSync(imgPath); } catch {}
    }
  }
});

test("chrome-ctl extension bridge supports @e1/@e2 refs, markdown extraction, and >100KB payloads", async () => {
  const handle = await startBridgeServer(0);
  try {
    const ws = new WebSocket(`ws://127.0.0.1:${handle.port}/ws`);
    await new Promise<void>((resolveOpen, rejectOpen) => {
      ws.addEventListener("open", () => resolveOpen(), { once: true });
      ws.addEventListener("error", (e) => rejectOpen(e), { once: true });
    });

    const largePayload = "B".repeat(110_000);
    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.type === "rpc") {
        if (msg.method === "tabs") {
          ws.send(JSON.stringify({ type: "rpc_result", id: msg.id, ok: true, data: { tabs: [{ id: 7, title: "CrossPlatform" }] } }));
        } else if (msg.method === "click") {
          ws.send(JSON.stringify({ type: "rpc_result", id: msg.id, ok: true, data: { clicked: true, ref: msg.params.selector } }));
        } else if (msg.method === "type") {
          ws.send(JSON.stringify({ type: "rpc_result", id: msg.id, ok: true, data: { typed: true, ref: msg.params.selector, text: msg.params.text } }));
        } else if (msg.method === "markdown") {
          ws.send(JSON.stringify({ type: "rpc_result", id: msg.id, ok: true, data: { title: "Doc", markdown: "# Clean Heading\n\nParagraph" } }));
        } else if (msg.method === "large") {
          ws.send(JSON.stringify({ type: "rpc_result", id: msg.id, ok: true, data: { payload: largePayload } }));
        }
      }
    });
    ws.send(JSON.stringify({ type: "hello", version: "0.4.0" }));
    await new Promise((r) => setTimeout(r, 50));

    assert.equal((await getBridgeStatus(handle.port)).extensionConnected, true);

    const typeRef = await runBin(BINS.chrome, ["type", "@e1", "hello@itharbors.com", "--mode", "extension", "--bridge-port", String(handle.port)]);
    assert.equal(typeRef.code, 0, JSON.stringify(typeRef.json));
    assert.equal(typeRef.json.data.ref, "@e1");
    assert.equal(typeRef.json.data.text, "hello@itharbors.com");

    const clickRef = await runBin(BINS.chrome, ["click", "@e2", "--mode", "extension", "--bridge-port", String(handle.port)]);
    assert.equal(clickRef.code, 0, JSON.stringify(clickRef.json));
    assert.equal(clickRef.json.data.ref, "@e2");

    const mdRes = await runBin(BINS.chrome, ["markdown", "--mode", "extension", "--bridge-port", String(handle.port)]);
    assert.equal(mdRes.code, 0, JSON.stringify(mdRes.json));
    assert.ok(mdRes.json.data.markdown.includes("# Clean Heading"));

    const big = await callExtensionBridge<{ payload: string }>("large", {}, handle.port);
    assert.equal(big.payload.length, 110_000);
    ws.close();
  } finally {
    await handle.close();
  }

  const winAs = await runBin(BINS.chrome, ["tabs", "--mode", "applescript"], {
    env: { ...process.env, AGENT_TOOLS_PLATFORM: "win32" },
  });
  assert.equal(winAs.code, 1);
  assert.equal(winAs.json.error.code, "UNSUPPORTED_PLATFORM_MODE");
});

test("term-ctl drives an interactive persistent REPL session across start/wait/send/read/stop", async () => {
  const sessName = `repl-${Date.now()}`;
  const replFile = join(tmpdir(), `repl-script-${Date.now()}.mjs`);
  writeFileSync(
    replFile,
    `
import readline from "node:readline";
process.stdout.write("READY> ");
const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: false });
rl.on("line", (line) => {
  const t = line.trim();
  if (t === "quit") { console.log("BYE"); process.exit(0); }
  console.log("PONG:" + t.toUpperCase());
  process.stdout.write("READY> ");
});
`,
    "utf8",
  );

  try {
    const cmd = `"${process.execPath}" "${replFile}"`;
    const started = await runBin(BINS.term, ["start", "--name", sessName, cmd]);
    assert.equal(started.code, 0, JSON.stringify(started.json));
    assert.equal(started.json.data.status, "running");

    const waitReady = await runBin(BINS.term, ["wait", "--name", sessName, "--text", "READY>", "--timeout-ms", "8000"]);
    assert.equal(waitReady.code, 0, JSON.stringify(waitReady.json));

    const sent = await runBin(BINS.term, ["send", "--name", sessName, "agent_tools"]);
    assert.equal(sent.code, 0, JSON.stringify(sent.json));

    const waitPong = await runBin(BINS.term, ["wait", "--name", sessName, "--text", "PONG:AGENT_TOOLS", "--timeout-ms", "8000"]);
    assert.equal(waitPong.code, 0, JSON.stringify(waitPong.json));

    const listed = await runBin(BINS.term, ["list"]);
    assert.equal(listed.code, 0);
    assert.ok(listed.json.data.sessions.some((s: { name: string }) => s.name === sessName));
  } finally {
    await runBin(BINS.term, ["stop", "--name", sessName, "--force"]).catch(() => null);
    try { unlinkSync(replFile); } catch {}
  }
});

test("doc-ctl reads and generates DOCX, XLSX, PPTX, PDF, and HTML with zero external dependencies", async () => {
  const base = join(tmpdir(), `doc-ctl-test-${Date.now()}`);
  mkdirSync(base, { recursive: true });
  try {
    // 1. DOCX write & read round-trip
    const docxPath = join(base, "report.docx");
    const wDocx = await runBin(BINS.doc, ["write-docx", "--out", docxPath, "--stdin"], {
      stdin: "# Quarterly Summary\n\n- Shipped 7 cross-platform tools\n- Zero external npm deps",
    });
    assert.equal(wDocx.code, 0, JSON.stringify(wDocx.json));
    const rDocx = await runBin(BINS.doc, ["read", docxPath]);
    assert.equal(rDocx.code, 0, JSON.stringify(rDocx.json));
    assert.ok(rDocx.json.data.markdown.includes("# Quarterly Summary"));
    assert.ok(rDocx.json.data.markdown.includes("Shipped 7 cross-platform tools"));

    // 2. XLSX write & read round-trip
    const xlsxPath = join(base, "metrics.xlsx");
    const wXlsx = await runBin(BINS.doc, ["write-xlsx", "--out", xlsxPath, "--sheet", "KPIs", "--stdin"], {
      stdin: JSON.stringify([
        { Tool: "chrome-ctl", FootprintKB: 29 },
        { Tool: "doc-ctl", FootprintKB: 22 },
      ]),
    });
    assert.equal(wXlsx.code, 0, JSON.stringify(wXlsx.json));
    const rXlsx = await runBin(BINS.doc, ["read", xlsxPath]);
    assert.equal(rXlsx.code, 0, JSON.stringify(rXlsx.json));
    assert.equal(rXlsx.json.data.sheets[0].name, "KPIs");
    assert.ok(rXlsx.json.data.markdown.includes("| chrome-ctl | 29 |"));

    // 3. PPTX read
    const pptxPath = join(base, "deck.pptx");
    const slideXml = `<?xml version="1.0" encoding="UTF-8"?><p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Agent Architecture 2026</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`;
    writeFileSync(pptxPath, buildZipArchive({ "ppt/slides/slide1.xml": slideXml }));
    const rPptx = await runBin(BINS.doc, ["read", pptxPath]);
    assert.equal(rPptx.code, 0, JSON.stringify(rPptx.json));
    assert.ok(rPptx.json.data.markdown.includes("Agent Architecture 2026"));

    // 4. PDF pure-Node extraction
    const pdfPath = join(base, "sample.pdf");
    const minimalPdf = `%PDF-1.4\n1 0 obj << /Type /Page >> endobj\n2 0 obj << /Length 44 >>\nstream\nBT /F1 18 Tf 72 720 Td (Hello ZeroDep PDF) Tj ET\nendstream\nendobj\n%%EOF\n`;
    writeFileSync(pdfPath, minimalPdf, "latin1");
    const rPdf = await runBin(BINS.doc, ["read", pdfPath]);
    assert.equal(rPdf.code, 0, JSON.stringify(rPdf.json));
    assert.ok(rPdf.json.data.markdown.includes("Hello ZeroDep PDF"));

    // 5. HTML -> Markdown table
    const htmlPath = join(base, "page.html");
    writeFileSync(htmlPath, "<h1>Title</h1><table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>");
    const rHtml = await runBin(BINS.doc, ["read", htmlPath]);
    assert.equal(rHtml.code, 0);
    assert.ok(rHtml.json.data.markdown.includes("# Title"));
    assert.ok(rHtml.json.data.markdown.includes("| 1 | 2 |"));
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("media-ctl doctor and WAV header inspection work cross-platform", async () => {
  const doc = await runBin(BINS.media, ["doctor"]);
  assert.equal(doc.code, 0, JSON.stringify(doc.json));
  assert.equal(doc.json.ok, true);

  // Build a valid 44-byte PCM WAV header + 16000 bytes (0.5s @ 16kHz 16-bit mono)
  const wavPath = join(tmpdir(), `media-test-${Date.now()}.wav`);
  const dataLen = 16000;
  const wav = Buffer.alloc(44 + dataLen);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + dataLen, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); // PCM
  wav.writeUInt16LE(1, 22); // mono
  wav.writeUInt32LE(16000, 24);
  wav.writeUInt32LE(32000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(dataLen, 40);
  writeFileSync(wavPath, wav);

  try {
    const info = await runBin(BINS.media, ["info", wavPath]);
    assert.equal(info.code, 0, JSON.stringify(info.json));
    assert.equal(info.json.data.format, "wav");
    assert.ok(info.json.data.bytes >= 16044);
  } finally {
    try { unlinkSync(wavPath); } catch {}
  }
});

test("notify-ctl delivers signed Feishu, signed DingTalk, and Slack payloads to webhook endpoints", async () => {
  const received: Array<{ url: string; body: Record<string, unknown> }> = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      received.push({
        url: req.url ?? "/",
        body: JSON.parse(Buffer.concat(chunks).toString("utf8")),
      });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ errcode: 0, ok: true }));
    });
  });

  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const hookUrl = `http://127.0.0.1:${port}/hook`;

  try {
    const feishu = await runBin(BINS.notify, [
      "send",
      "Need 2FA code",
      "--title",
      "Approval Gate",
      "--level",
      "warn",
      "--channel",
      "feishu",
      "--url",
      hookUrl,
      "--secret",
      "feishu-sec-123",
    ]);
    assert.equal(feishu.code, 0, JSON.stringify(feishu.json));
    const fReq = received[0];
    assert.equal(fReq.body.msg_type, "interactive");
    assert.equal(fReq.body.sign, computeFeishuSign(Number(fReq.body.timestamp), "feishu-sec-123"));

    const ding = await runBin(BINS.notify, [
      "send",
      "Deploy v0.4.0 succeeded",
      "--channel",
      "dingtalk",
      "--url",
      hookUrl,
      "--secret",
      "ding-sec-456",
    ]);
    assert.equal(ding.code, 0, JSON.stringify(ding.json));
    assert.ok(received[1].url.includes("timestamp=") && received[1].url.includes("sign="));
    assert.equal(received[1].body.msgtype, "markdown");

    const slack = await runBin(BINS.notify, ["send", "Hello Slack", "--channel", "slack", "--url", hookUrl]);
    assert.equal(slack.code, 0, JSON.stringify(slack.json));
    assert.ok(String(received[2].body.text).includes("Hello Slack"));
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test("linux_bridge.py compiles, executes live via CLI dispatch, and passes parser unit tests", async (t) => {
  const pyCmd = hasCommand("python3") ? "python3" : hasCommand("python") ? "python" : null;
  if (!pyCmd) {
    t.skip("Python not installed on this runner");
    return;
  }

  const pyCompile = await execCmd(pyCmd, ["-m", "py_compile", LINUX_BRIDGE_SCRIPT]);
  assert.equal(pyCompile.code, 0, pyCompile.stderr);

  const linuxEnv = { ...process.env, AGENT_TOOLS_PLATFORM: "linux" };
  const doc = await runBin(BINS.desktop, ["doctor"], { env: linuxEnv });
  assert.equal(doc.code, 0);
  assert.equal(doc.json.data.platform, "linux");
  assert.equal(doc.json.data.nativeBridge.ready, true);

  const pyUnit = await execCmd(pyCmd, [
    "-c",
    `
import importlib.util
spec = importlib.util.spec_from_file_location("lb", ${JSON.stringify(LINUX_BRIDGE_SCRIPT)})
lb = importlib.util.module_from_spec(spec)
spec.loader.exec_module(lb)

xr = lb.parse_xrandr_output("DP-1 connected primary 2560x1440+0+0\\nHDMI-1 connected 1920x1080+2560+0")
assert len(xr) == 2 and xr[0]["isMain"] and xr[1]["x"] == 2560.0

tsv = "level\\tpage_num\\tblock_num\\tpar_num\\tline_num\\tword_num\\tleft\\ttop\\twidth\\theight\\tconf\\ttext\\n5\\t1\\t1\\t1\\t1\\t1\\t100\\t200\\t80\\t40\\t92.5\\tConfirm"
ocr = lb.parse_tesseract_tsv(tsv, 10.0, 20.0, 500.0, 500.0, 1000.0, 1000.0)
assert ocr["count"] == 1 and ocr["items"][0]["centerX"] == 80.0 and ocr["items"][0]["centerY"] == 130.0
print("OK")
`,
  ]);
  assert.equal(pyUnit.code, 0, pyUnit.stderr);
  assert.equal(pyUnit.stdout.trim(), "OK");
});

test("win-bridge.ps1 passes structural & domain coverage checks", () => {
  const src = readFileSync(WIN32_BRIDGE_SCRIPT, "utf8");
  for (const domain of [
    '"permissions"',
    '"displays"',
    '"screenshot"',
    '"mouse"',
    '"keyboard"',
    '"clipboard"',
    '"apps"',
    '"windows"',
    '"ax"',
    '"ocr"',
  ]) {
    assert.ok(src.includes(domain), `win-bridge.ps1 missing domain ${domain}`);
  }
});

test("npm run build:release emits all 7 standalone packages that run isolated in tmpdir without shared/", async (t) => {
  const buildRes = await execCmd(process.execPath, [join(ROOT, "scripts/build-release.ts"), "--temporary"]);
  assert.equal(buildRes.code, 0, buildRes.stderr);
  const buildInfo = JSON.parse(buildRes.stdout.trim());
  assert.equal(buildInfo.ok, true);
  assert.equal(buildInfo.packages.length, 7);

  const releaseRoot = buildInfo.releaseDir;
  t.after(() => rmSync(releaseRoot, { recursive: true, force: true }));
  // Pure-Node packages must NOT carry native OS platform bridges
  for (const purePkg of ["chrome-ctl", "term-ctl", "doc-ctl", "media-ctl", "notify-ctl"]) {
    assert.equal(existsSync(join(releaseRoot, purePkg, "platforms")), false, `${purePkg} should not bundle platforms/`);
    assert.equal(existsSync(join(releaseRoot, purePkg, "LICENSE")), true);
    assert.equal(existsSync(join(releaseRoot, purePkg, "NOTICE")), true);
  }
  assert.equal(existsSync(join(releaseRoot, "desktop-ctl/platforms/win32/win-bridge.ps1")), true);
  assert.equal(existsSync(join(releaseRoot, "computer-use/platforms/linux/linux_bridge.py")), true);

  const allTools = ["chrome-ctl", "desktop-ctl", "computer-use", "term-ctl", "doc-ctl", "media-ctl", "notify-ctl"];
  const isolatedRaw = join(tmpdir(), `isolated-7tools-${Date.now()}`);
  mkdirSync(isolatedRaw, { recursive: true });
  const isolatedBase = join(realpathSync(isolatedRaw), "node_modules", "@itharbors");
  try {
    for (const tool of allTools) {
      cpSync(join(releaseRoot, tool), join(isolatedBase, tool), { recursive: true });
      const helpRes = await runBin(join(isolatedBase, tool, "bin", tool), ["help"]);
      assert.equal(helpRes.code, 0, `Isolated ${tool} help failed: ${helpRes.stderr}`);
      assert.equal(helpRes.json.ok, true);
    }

    const isoDesktop = await runBin(join(isolatedBase, "desktop-ctl/bin/desktop-ctl"), ["doctor"]);
    assert.equal(isoDesktop.code, 0);
    assert.ok(
      realpathSync(String(isoDesktop.json.data.nativeBridge.path)).toLowerCase().startsWith(isolatedBase.toLowerCase()),
    );
  } finally {
    rmSync(isolatedRaw, { recursive: true, force: true });
  }
});

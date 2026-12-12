import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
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

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const BINS = {
  chrome: join(ROOT, "tools/chrome-ctl/bin/chrome-ctl"),
  desktop: join(ROOT, "tools/desktop-ctl/bin/desktop-ctl"),
  cu: join(ROOT, "tools/computer-use/bin/computer-use"),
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

test("all 3 standalone CLI tools respond cleanly to help", async () => {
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

  // Clipboard round-trip (runs on darwin, win32, and linux with DISPLAY + xclip)
  const canRunClipboard =
    process.platform === "darwin" ||
    process.platform === "win32" ||
    (process.platform === "linux" && Boolean(process.env.DISPLAY) && hasCommand("xclip"));

  if (canRunClipboard) {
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

test("chrome-ctl extension WebSocket bridge and non-darwin applescript guard work", async () => {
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
        } else if (msg.method === "large") {
          ws.send(JSON.stringify({ type: "rpc_result", id: msg.id, ok: true, data: { payload: largePayload } }));
        }
      }
    });
    ws.send(JSON.stringify({ type: "hello", version: "0.3.0" }));
    await new Promise((r) => setTimeout(r, 50));

    assert.equal((await getBridgeStatus(handle.port)).extensionConnected, true);
    const tabsCli = await runBin(BINS.chrome, ["tabs", "--mode", "extension", "--bridge-port", String(handle.port)]);
    assert.equal(tabsCli.code, 0);
    assert.equal(tabsCli.json.data.tabs[0].id, 7);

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

  const disp = await runBin(BINS.cu, ["displays"], { env: linuxEnv });
  assert.equal(disp.code, 0);
  assert.ok(disp.json.data.displays.length >= 1);

  const badKey = await runBin(BINS.cu, ["press", "invalid_linux_key_999"], { env: linuxEnv });
  assert.equal(badKey.code, 1);
  assert.equal(badKey.json.error.code, "INVALID_KEY");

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
assert ocr["count"] == 1 and ocr["items"][0]["text"] == "Confirm"
assert ocr["items"][0]["centerX"] == 80.0 and ocr["items"][0]["centerY"] == 130.0

assert lb.normalize_role_match("push button", "AXButton")
assert lb.normalize_role_match("entry", "TextField")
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
  assert.ok(src.includes("SetProcessDPIAware"));
  assert.ok(src.includes("Windows.Media.Ocr.OcrEngine"));
  assert.ok(src.includes("System.Windows.Automation.AutomationElement"));
  assert.ok(src.includes("SendUnicodeChar"));
});

test("npm run build:release produces 100% standalone packages with LICENSE & NOTICE that run isolated in tmpdir", async () => {
  const buildRes = await execCmd(process.execPath, [join(ROOT, "scripts/build-release.ts")]);
  assert.equal(buildRes.code, 0, buildRes.stderr);
  const buildInfo = JSON.parse(buildRes.stdout.trim());
  assert.equal(buildInfo.ok, true);

  const releaseRoot = join(ROOT, "release");
  assert.equal(existsSync(join(releaseRoot, "chrome-ctl/platforms")), false);
  assert.equal(existsSync(join(releaseRoot, "chrome-ctl/src/shared/native.ts")), false);
  assert.equal(existsSync(join(releaseRoot, "chrome-ctl/LICENSE")), true);
  assert.equal(existsSync(join(releaseRoot, "chrome-ctl/NOTICE")), true);
  assert.equal(existsSync(join(releaseRoot, "desktop-ctl/platforms/win32/win-bridge.ps1")), true);
  assert.equal(existsSync(join(releaseRoot, "computer-use/platforms/linux/linux_bridge.py")), true);
  if (process.platform === "darwin") {
    assert.equal(existsSync(join(releaseRoot, "desktop-ctl/platforms/darwin/bin/mac-bridge")), true);
  }

  const isolatedRaw = join(tmpdir(), `isolated-release-${Date.now()}`);
  mkdirSync(isolatedRaw, { recursive: true });
  const isolatedBase = realpathSync(isolatedRaw);
  try {
    for (const tool of ["chrome-ctl", "desktop-ctl", "computer-use"]) {
      cpSync(join(releaseRoot, tool), join(isolatedBase, tool), { recursive: true });
    }

    const isoChrome = await runBin(join(isolatedBase, "chrome-ctl/bin/chrome-ctl"), ["status"]);
    assert.equal(isoChrome.code, 0, JSON.stringify(isoChrome.json));
    assert.equal(isoChrome.json.ok, true);

    const isoDesktop = await runBin(join(isolatedBase, "desktop-ctl/bin/desktop-ctl"), ["doctor"]);
    assert.equal(isoDesktop.code, 0, JSON.stringify(isoDesktop.json));
    assert.equal(isoDesktop.json.data.nativeBridge.ready, true);
    assert.ok(
      realpathSync(String(isoDesktop.json.data.nativeBridge.path)).toLowerCase().startsWith(isolatedBase.toLowerCase()),
    );

    const isoCu = await runBin(join(isolatedBase, "computer-use/bin/computer-use"), ["displays"]);
    assert.equal(isoCu.code, 0, JSON.stringify(isoCu.json));
    assert.ok(isoCu.json.data.displays.length >= 1);
  } finally {
    rmSync(isolatedBase, { recursive: true, force: true });
  }
});

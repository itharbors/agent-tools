import { createHash } from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildMarkdownExpr } from "../tools/chrome-ctl/src/dom-scripts.ts";
import { createXlsxFromRows, parseXlsxBuffer } from "../tools/doc-ctl/src/ooxml.ts";
import { buildZipArchive, readZipEntries } from "../tools/doc-ctl/src/zip.ts";
import { dispatchNotification } from "../tools/notify-ctl/src/providers.ts";

test("XLSX styled blanks preserve the next cell and implicit column", () => {
  const files = Object.fromEntries(readZipEntries(createXlsxFromRows([["placeholder"]])));
  files["xl/worksheets/sheet1.xml"] = Buffer.from(
    '<worksheet><sheetData><row r="1"/><row r="2"><c s="1"/><c t="inlineStr"><is><t>second</t></is></c>' +
    '<c r="C2" s="2" /><c r="D2"><v>42</v></c></row></sheetData></worksheet>',
  );
  assert.deepEqual(parseXlsxBuffer(buildZipArchive(files)).sheets[0].rows, [["", "second", "", "42"]]);
});

test("Markdown resolves snapshot references and passes regular CSS selectors through", () => {
  for (const selector of ["@e1", "E1", ".article"]) {
    const evaluate = new Function("document", "return " + buildMarkdownExpr(selector));
    evaluate({ querySelector(css: string) {
      assert.equal(css, selector === ".article" ? selector : '[data-agent-ref="e1"]');
      return null;
    } });
  }
});

test("HTTP 200 with provider rejection fails delivery", async (t) => {
  const fetchMock = t.mock.method(globalThis, "fetch", async () => Response.json({ errcode: 1, code: 1, ok: false }));
  for (const channel of ["feishu", "lark", "dingtalk", "wecom", "telegram", "slack"] as const) {
    await assert.rejects(dispatchNotification({
      channel, url: "https://example.invalid", title: "test", message: "test", level: "info", botToken: "mock", chatId: "mock",
    }), { code: "WEBHOOK_REJECTED" });
  }
  fetchMock.mock.mockImplementation(async () => Response.json({ code: 0 }));
  assert.equal((await dispatchNotification({
    channel: "feishu", url: "https://example.invalid", title: "test", message: "test", level: "info",
  })).sent, true);
});

test("term list keeps unreachable metadata and never prints tokens", (t) => {
  const home = mkdtempSync(join(tmpdir(), "term-test-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const dir = join(home, ".agent-tools", "term-sessions");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "lost.json");
  const meta = JSON.stringify({ name: "lost", port: -1, token: "private-token", daemonPid: process.pid });
  writeFileSync(file, meta);
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  const result = spawnSync(process.execPath, ["tools/term-ctl/bin/term-ctl", "list"], { env, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).data.sessions, [{ name: "lost", status: "unreachable" }]);
  assert.equal(readFileSync(file, "utf8"), meta);
});

test("fake recorder handles early failure, explicit stop and max duration", { skip: process.platform === "win32" }, async (t) => {
  const home = mkdtempSync(join(tmpdir(), "recorder-test-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  // Only the test double can be discovered on PATH.
  const env = { ...process.env, HOME: home, PATH: home, AGENT_TOOLS_PLATFORM: "linux" };
  const script = join(home, "wf-recorder");
  writeFileSync(join(home, "which"), '#!/bin/sh\n[ "$1" = wf-recorder ] && echo "$HOME/wf-recorder"\n', { mode: 0o755 });
  const record = (...args: string[]) => {
    const res = spawnSync(process.execPath, ["tools/media-ctl/bin/media-ctl", "record", ...args, "--out", join(home, "out.mp4")], {
      env, encoding: "utf8", timeout: 12000,
    });
    assert.ok(res.stdout, res.stderr);
    return JSON.parse(res.stdout);
  };
  writeFileSync(script, "#!/bin/sh\nexit 2\n", { mode: 0o755 });
  assert.equal(record("start").error.code, "RECORD_START_ERROR");
  writeFileSync(script, "#!/bin/sh\necho frame > \"$2\"\ntrap 'exit 0' INT\nwhile :; do /bin/sleep 0.1; done\n");
  assert.equal(record("start", "--max-seconds", "5").data.recording, true);
  assert.equal(record("stop").data.stopped, true);
  assert.equal(record("start", "--max-seconds", "1").data.recording, true);
  await new Promise((resolve) => setTimeout(resolve, 1200));
  assert.equal(record("status").data.recordings[0].alive, false);
  assert.equal(readFileSync(join(home, "out.mp4"), "utf8").trim(), "frame");
});

test("installer preserves custom skills and refuses modified archives", { skip: process.platform === "win32" }, (t) => {
  const home = mkdtempSync(join(tmpdir(), "install-test-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const custom = join(home, ".agents/skills/doc-ctl");
  mkdirSync(custom, { recursive: true });
  writeFileSync(join(custom, "SKILL.md"), "custom");
  const env = {
    ...process.env, HOME: home, PATH: home + ":" + process.env.PATH,
    AGENT_TOOLS_HOME: join(home, "installed"), AGENT_TOOLS_BIN_DIR: join(home, "bin"),
  };
  writeFileSync(join(home, "curl"), '#!/bin/sh\ncp "$HOME/${2##*/}" "$4"\n', { mode: 0o755 });
  const archive = "doc-ctl-v1.tar.gz";
  const tar = spawnSync("tar", ["-czf", join(home, archive), "-C", "tools", "doc-ctl"]);
  assert.equal(tar.status, 0);
  const hash = createHash("sha256").update(readFileSync(join(home, archive))).digest("hex");
  writeFileSync(join(home, "checksums.txt"), hash + "  " + archive + "\n");
  const install = () => spawnSync("bash", ["install.sh", "--version", "1", "doc-ctl"], { env, encoding: "utf8" });
  const res = install();
  assert.equal(res.status, 0, res.stderr);
  assert.equal(readFileSync(join(custom, "SKILL.md"), "utf8"), "custom");
  const dest = join(home, "installed/packages/doc-ctl/SKILL.md");
  assert.ok(existsSync(dest));
  writeFileSync(join(home, archive), "modified");
  assert.match(install().stderr, /invalid SHA256/);
  assert.ok(existsSync(dest));
});

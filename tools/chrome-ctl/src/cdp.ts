import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { DeskError } from "../../../shared/lib/output.ts";
import { resolveChromeBinary } from "../../../shared/lib/platform.ts";
import {
  buildClickExpr,
  buildHtmlExpr,
  buildMarkdownExpr,
  buildSnapshotExpr,
  buildTextExpr,
  buildTypeExpr,
} from "./dom-scripts.ts";

export const DEFAULT_CDP_PORT = 9222;

export interface CdpTarget {
  id: string;
  type: string;
  title: string;
  url: string;
  webSocketDebuggerUrl?: string;
}

async function fetchJson<T>(url: string, init?: RequestInit, timeoutMs = 4000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (!res.ok) {
      throw new DeskError("CDP_HTTP_ERROR", `CDP endpoint ${url} returned HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  } catch (err) {
    if (err instanceof DeskError) throw err;
    throw new DeskError(
      "CDP_UNREACHABLE",
      `Cannot connect to Chrome DevTools at ${url}. Start Chrome with --remote-debugging-port or run: chrome-ctl launch`,
      { cause: err instanceof Error ? err.message : String(err) },
    );
  } finally {
    clearTimeout(timer);
  }
}

export async function cdpStatus(port = DEFAULT_CDP_PORT): Promise<{
  reachable: boolean;
  port: number;
  browser?: string;
  protocolVersion?: string;
  webSocketDebuggerUrl?: string;
}> {
  try {
    const info = await fetchJson<Record<string, string>>(`http://127.0.0.1:${port}/json/version`, undefined, 1500);
    return {
      reachable: true,
      port,
      browser: info["Browser"],
      protocolVersion: info["Protocol-Version"],
      webSocketDebuggerUrl: info["webSocketDebuggerUrl"],
    };
  } catch {
    return { reachable: false, port };
  }
}

export async function launchChromeForCdp(opts: {
  port?: number;
  userDataDir?: string;
  url?: string;
  headless?: boolean;
  waitMs?: number;
}): Promise<{ port: number; pid: number | undefined; userDataDir: string; status: Awaited<ReturnType<typeof cdpStatus>> }> {
  const port = opts.port ?? DEFAULT_CDP_PORT;
  const existing = await cdpStatus(port);
  const userDataDir = opts.userDataDir ?? join(homedir(), ".agent-tools", `chrome-cdp-${port}`);
  if (existing.reachable) {
    return { port, pid: undefined, userDataDir, status: existing };
  }

  const chromeBin = resolveChromeBinary();
  if (!chromeBin) {
    throw new DeskError(
      "CHROME_NOT_FOUND",
      "Google Chrome / Chromium executable not found. Install Chrome or set CHROME_BIN environment variable.",
    );
  }

  mkdirSync(userDataDir, { recursive: true });
  const args = [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${userDataDir}`,
    "--no-first-run",
    "--no-default-browser-check",
  ];
  if (opts.headless) {
    args.push("--headless=new");
  }
  if (opts.url) {
    args.push(opts.url);
  }

  const child = spawn(chromeBin, args, {
    detached: true,
    stdio: "ignore",
  });
  child.unref();

  const deadline = Date.now() + (opts.waitMs ?? 12_000);
  while (Date.now() < deadline) {
    const st = await cdpStatus(port);
    if (st.reachable) {
      return { port, pid: child.pid, userDataDir, status: st };
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new DeskError("CDP_LAUNCH_TIMEOUT", `Chrome launched but port ${port} did not become ready in time`);
}

export async function cdpListTabs(port = DEFAULT_CDP_PORT): Promise<CdpTarget[]> {
  const list = await fetchJson<CdpTarget[]>(`http://127.0.0.1:${port}/json/list`);
  return list.filter((t) => t.type === "page");
}

export async function resolveCdpTarget(port: number, tabSpec?: string): Promise<CdpTarget> {
  const tabs = await cdpListTabs(port);
  if (tabs.length === 0) {
    throw new DeskError("NO_TABS", `No open page tabs found on CDP port ${port}`);
  }
  if (!tabSpec) return tabs[0];
  const byId = tabs.find((t) => t.id === tabSpec || t.id.startsWith(tabSpec));
  if (byId) return byId;
  const idx = Number.parseInt(tabSpec, 10);
  if (String(idx) === tabSpec && idx >= 0 && idx < tabs.length) {
    return tabs[idx];
  }
  const q = tabSpec.toLowerCase();
  const byQuery = tabs.find((t) => t.title.toLowerCase().includes(q) || t.url.toLowerCase().includes(q));
  if (byQuery) return byQuery;
  throw new DeskError("TAB_NOT_FOUND", `No tab matching "${tabSpec}" on port ${port}`);
}

export class CdpClient {
  private readonly ws: WebSocket;
  private nextId = 1;
  private readonly pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private readonly eventListeners = new Map<string, Set<(params: Record<string, unknown>) => void>>();

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener("message", (ev) => {
      let msg: { id?: number; result?: unknown; error?: { code?: number; message?: string }; method?: string; params?: Record<string, unknown> };
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (typeof msg.id === "number") {
        const p = this.pending.get(msg.id);
        if (p) {
          this.pending.delete(msg.id);
          if (msg.error) {
            p.reject(new DeskError("CDP_PROTOCOL_ERROR", msg.error.message ?? "CDP error", msg.error));
          } else {
            p.resolve(msg.result);
          }
        }
      } else if (msg.method) {
        const set = this.eventListeners.get(msg.method);
        if (set) {
          for (const cb of set) cb(msg.params ?? {});
        }
      }
    });
    ws.addEventListener("close", () => {
      for (const [, p] of this.pending) {
        p.reject(new DeskError("CDP_CLOSED", "CDP WebSocket closed unexpectedly"));
      }
      this.pending.clear();
    });
  }

  static connect(wsUrl: string, timeoutMs = 8000): Promise<CdpClient> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const timer = setTimeout(() => {
        try {
          ws.close();
        } catch {}
        reject(new DeskError("CDP_CONNECT_TIMEOUT", `Timed out connecting to ${wsUrl}`));
      }, timeoutMs);
      ws.addEventListener("open", () => {
        clearTimeout(timer);
        resolve(new CdpClient(ws));
      });
      ws.addEventListener("error", () => {
        clearTimeout(timer);
        reject(new DeskError("CDP_WS_ERROR", `Failed to connect WebSocket to ${wsUrl}`));
      });
    });
  }

  send<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}, timeoutMs = 20_000): Promise<T> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new DeskError("CDP_TIMEOUT", `CDP method ${method} timed out`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v as T);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  waitForEvent(method: string, timeoutMs = 15_000): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
      const set = this.eventListeners.get(method) ?? new Set();
      this.eventListeners.set(method, set);
      const timer = setTimeout(() => {
        set.delete(cb);
        reject(new DeskError("CDP_EVENT_TIMEOUT", `Timed out waiting for ${method}`));
      }, timeoutMs);
      const cb = (params: Record<string, unknown>) => {
        clearTimeout(timer);
        set.delete(cb);
        resolve(params);
      };
      set.add(cb);
    });
  }

  close(): void {
    try {
      this.ws.close();
    } catch {}
  }
}

async function withTargetClient<T>(port: number, tabSpec: string | undefined, fn: (client: CdpClient, target: CdpTarget) => Promise<T>): Promise<T> {
  const target = await resolveCdpTarget(port, tabSpec);
  if (!target.webSocketDebuggerUrl) {
    throw new DeskError("CDP_NO_WS_URL", `Target ${target.id} has no webSocketDebuggerUrl (another debugger may be attached)`);
  }
  const client = await CdpClient.connect(target.webSocketDebuggerUrl);
  try {
    return await fn(client, target);
  } finally {
    client.close();
  }
}

async function evalOnClient(client: CdpClient, expression: string): Promise<unknown> {
  const res = await client.send<{
    result?: { value?: unknown; description?: string; type?: string };
    exceptionDetails?: { text?: string; exception?: { description?: string } };
  }>("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (res.exceptionDetails) {
    throw new DeskError(
      "JS_EXCEPTION",
      res.exceptionDetails.exception?.description ?? res.exceptionDetails.text ?? "JavaScript evaluation error",
    );
  }
  const val = res.result?.value;
  if (val && typeof val === "object" && "__error" in (val as Record<string, unknown>)) {
    throw new DeskError("DOM_ERROR", String((val as Record<string, unknown>).__error));
  }
  return val;
}

export async function cdpOpenTab(port: number, url = "about:blank"): Promise<CdpTarget> {
  // Chrome 115+ prefers PUT /json/new?<url>
  const encoded = encodeURIComponent(url);
  try {
    return await fetchJson<CdpTarget>(`http://127.0.0.1:${port}/json/new?${encoded}`, { method: "PUT" });
  } catch {
    const status = await cdpStatus(port);
    if (!status.webSocketDebuggerUrl) {
      throw new DeskError("CDP_OPEN_FAILED", "Could not open new tab via CDP");
    }
    const client = await CdpClient.connect(status.webSocketDebuggerUrl);
    try {
      const { targetId } = await client.send<{ targetId: string }>("Target.createTarget", { url });
      const tabs = await cdpListTabs(port);
      return tabs.find((t) => t.id === targetId) ?? { id: targetId, type: "page", title: "", url };
    } finally {
      client.close();
    }
  }
}

export async function cdpCloseTab(port: number, tabSpec?: string): Promise<{ closed: boolean; id: string }> {
  const target = await resolveCdpTarget(port, tabSpec);
  const res = await fetch(`http://127.0.0.1:${port}/json/close/${target.id}`);
  if (!res.ok) {
    throw new DeskError("CDP_CLOSE_FAILED", `Failed to close tab ${target.id}`);
  }
  return { closed: true, id: target.id };
}

export async function cdpActivateTab(port: number, tabSpec?: string): Promise<CdpTarget> {
  const target = await resolveCdpTarget(port, tabSpec);
  await fetch(`http://127.0.0.1:${port}/json/activate/${target.id}`);
  return target;
}

export async function cdpNavigate(port: number, url: string, tabSpec?: string, wait = true): Promise<Record<string, unknown>> {
  return await withTargetClient(port, tabSpec, async (client, target) => {
    await client.send("Page.enable");
    const loadPromise = wait ? client.waitForEvent("Page.loadEventFired", 15_000).catch(() => null) : Promise.resolve(null);
    const nav = await client.send<{ frameId?: string; errorText?: string }>("Page.navigate", { url });
    if (nav.errorText) {
      throw new DeskError("NAVIGATION_ERROR", nav.errorText);
    }
    await loadPromise;
    const meta = (await evalOnClient(client, `({ title: document.title, url: location.href })`)) as Record<string, unknown>;
    return { id: target.id, ...meta };
  });
}

export async function cdpReload(port: number, tabSpec?: string, bypassCache = false): Promise<Record<string, unknown>> {
  return await withTargetClient(port, tabSpec, async (client, target) => {
    await client.send("Page.enable");
    const loadPromise = client.waitForEvent("Page.loadEventFired", 15_000).catch(() => null);
    await client.send("Page.reload", { ignoreCache: bypassCache });
    await loadPromise;
    const meta = (await evalOnClient(client, `({ title: document.title, url: location.href })`)) as Record<string, unknown>;
    return { id: target.id, reloaded: true, ...meta };
  });
}

export async function cdpEval(port: number, expression: string, tabSpec?: string): Promise<{ value: unknown }> {
  return await withTargetClient(port, tabSpec, async (client) => {
    const value = await evalOnClient(client, expression);
    return { value };
  });
}

export async function cdpText(port: number, opts: { tab?: string; selector?: string; maxLength?: number }): Promise<unknown> {
  return await withTargetClient(port, opts.tab, async (client) => {
    return await evalOnClient(client, buildTextExpr(opts.selector ?? "", opts.maxLength ?? 20_000));
  });
}

export async function cdpHtml(port: number, opts: { tab?: string; selector?: string; maxLength?: number }): Promise<unknown> {
  return await withTargetClient(port, opts.tab, async (client) => {
    return await evalOnClient(client, buildHtmlExpr(opts.selector ?? "", opts.maxLength ?? 50_000));
  });
}

export async function cdpMarkdown(
  port: number,
  opts: { tab?: string; selector?: string; maxLength?: number; includeLinks?: boolean },
): Promise<unknown> {
  return await withTargetClient(port, opts.tab, async (client) => {
    return await evalOnClient(
      client,
      buildMarkdownExpr(opts.selector ?? "", opts.maxLength ?? 30_000, opts.includeLinks !== false),
    );
  });
}

export async function cdpSnapshot(port: number, opts: { tab?: string; maxElements?: number }): Promise<unknown> {
  return await withTargetClient(port, opts.tab, async (client) => {
    return await evalOnClient(client, buildSnapshotExpr(opts.maxElements ?? 150));
  });
}

export async function cdpClick(port: number, opts: { tab?: string; selector?: string; text?: string; index?: number }): Promise<unknown> {
  return await withTargetClient(port, opts.tab, async (client) => {
    return await evalOnClient(client, buildClickExpr(opts.selector ?? "", opts.text ?? "", opts.index ?? 0));
  });
}

export async function cdpType(
  port: number,
  opts: { tab?: string; selector?: string; text: string; clear?: boolean; submit?: boolean },
): Promise<unknown> {
  return await withTargetClient(port, opts.tab, async (client) => {
    return await evalOnClient(client, buildTypeExpr(opts.selector ?? "", opts.text, opts.clear !== false, Boolean(opts.submit)));
  });
}

export async function cdpWait(
  port: number,
  opts: { tab?: string; selector?: string; text?: string; timeoutMs?: number },
): Promise<{ matched: boolean; elapsedMs: number }> {
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const start = Date.now();
  return await withTargetClient(port, opts.tab, async (client) => {
    while (Date.now() - start < timeoutMs) {
      const found = await evalOnClient(
        client,
        `(() => {
          const sel = ${JSON.stringify(opts.selector ?? "")};
          const txt = ${JSON.stringify(opts.text ?? "")};
          function resolveSel(s) {
            const m = /^@?e(\d+)$/i.exec(s.trim());
            return m ? document.querySelector('[data-agent-ref="e' + m[1] + '"]') : document.querySelector(s);
          }
          if (sel && !resolveSel(sel)) return false;
          if (txt && !(document.body?.innerText || "").includes(txt)) return false;
          return true;
        })()`,
      );
      if (found === true) {
        return { matched: true, elapsedMs: Date.now() - start };
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new DeskError("WAIT_TIMEOUT", `Timed out after ${timeoutMs}ms waiting for condition`);
  });
}

export async function cdpAxTree(port: number, opts: { tab?: string; maxNodes?: number }): Promise<unknown> {
  const maxNodes = opts.maxNodes ?? 200;
  return await withTargetClient(port, opts.tab, async (client, target) => {
    await client.send("Accessibility.enable");
    const res = await client.send<{
      nodes: Array<{
        nodeId: string;
        ignored?: boolean;
        role?: { value?: string };
        name?: { value?: string };
        value?: { value?: string };
        description?: { value?: string };
      }>;
    }>("Accessibility.getFullAXTree");
    const compact: Array<Record<string, unknown>> = [];
    for (const n of res.nodes ?? []) {
      if (compact.length >= maxNodes) break;
      if (n.ignored) continue;
      const role = n.role?.value ?? "";
      const name = n.name?.value ?? "";
      const value = n.value?.value ?? "";
      if (!name && !value && (role === "generic" || role === "none" || role === "InlineTextBox")) continue;
      compact.push({
        nodeId: n.nodeId,
        role,
        ...(name ? { name: name.slice(0, 140) } : {}),
        ...(value ? { value: String(value).slice(0, 120) } : {}),
      });
    }
    return { id: target.id, url: target.url, count: compact.length, nodes: compact };
  });
}

export async function cdpScreenshot(
  port: number,
  opts: { tab?: string; out?: string; fullPage?: boolean },
): Promise<{ path: string; bytes: number; tabId: string; url: string }> {
  return await withTargetClient(port, opts.tab, async (client, target) => {
    await client.send("Page.enable");
    const params: Record<string, unknown> = { format: "png" };
    if (opts.fullPage) {
      params.captureBeyondViewport = true;
    }
    const { data } = await client.send<{ data: string }>("Page.captureScreenshot", params);
    const buf = Buffer.from(data, "base64");
    const outPath = opts.out ?? join(tmpdir(), `deskctl-chrome-${Date.now()}.png`);
    writeFileSync(outPath, buf);
    return { path: outPath, bytes: buf.length, tabId: target.id, url: target.url };
  });
}

export async function cdpCloseBrowser(port: number): Promise<{ closed: boolean }> {
  const status = await cdpStatus(port);
  if (!status.reachable || !status.webSocketDebuggerUrl) {
    return { closed: false };
  }
  const client = await CdpClient.connect(status.webSocketDebuggerUrl);
  try {
    await client.send("Browser.close");
    return { closed: true };
  } finally {
    client.close();
  }
}

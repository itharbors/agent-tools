import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SimpleWebSocket, upgradeWebSocket } from "../../../shared/lib/ws-server.ts";
import { DeskError } from "../../../shared/lib/output.ts";

export const DEFAULT_BRIDGE_PORT = 9333;

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export interface BridgeServerHandle {
  port: number;
  server: Server;
  isExtensionConnected: () => boolean;
  close: () => Promise<void>;
}

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? (JSON.parse(raw) as Record<string, unknown>) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

export async function startBridgeServer(port = DEFAULT_BRIDGE_PORT, host = "127.0.0.1"): Promise<BridgeServerHandle> {
  let extWs: SimpleWebSocket | null = null;
  let extInfo: Record<string, unknown> = {};
  const pending = new Map<string, PendingRpc>();

  function invokeExtension(method: string, params: Record<string, unknown>, timeoutMs = 20_000): Promise<unknown> {
    if (!extWs || !extWs.isOpen) {
      return Promise.reject(
        new DeskError(
          "EXTENSION_NOT_CONNECTED",
          `Chrome extension is not connected to bridge ws://${host}:${port}/ws. Load tools/chrome-ctl/extension/ as an unpacked extension in Chrome.`,
        ),
      );
    }
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new DeskError("BRIDGE_RPC_TIMEOUT", `Extension RPC "${method}" timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      extWs!.sendText(JSON.stringify({ type: "rpc", id, method, params }));
    });
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://${host}:${port}`);

    if (req.method === "GET" && url.pathname === "/health") {
      sendJson(res, 200, {
        ok: true,
        bridge: "deskctl-chrome-bridge",
        port,
        extensionConnected: Boolean(extWs && extWs.isOpen),
        extension: extWs && extWs.isOpen ? extInfo : null,
      });
      return;
    }

    if (req.method === "POST" && url.pathname === "/rpc") {
      try {
        const body = await readJsonBody(req);
        const method = String(body.method ?? "");
        const params = (body.params as Record<string, unknown>) ?? {};
        const timeoutMs = typeof body.timeoutMs === "number" ? body.timeoutMs : 20_000;
        const data = await invokeExtension(method, params, timeoutMs);
        sendJson(res, 200, { ok: true, data });
      } catch (err) {
        const code = err instanceof DeskError ? err.code : "BRIDGE_ERROR";
        const message = err instanceof Error ? err.message : String(err);
        sendJson(res, 500, { ok: false, error: { code, message } });
      }
      return;
    }

    sendJson(res, 404, { ok: false, error: { code: "NOT_FOUND", message: "Unknown endpoint" } });
  });

  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url ?? "/", `http://${host}:${port}`);
    if (url.pathname !== "/ws") {
      socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
      socket.destroy();
      return;
    }
    const ws = upgradeWebSocket(req, socket, head);
    if (!ws) return;

    if (extWs && extWs.isOpen) {
      extWs.close(1000, "Replaced by newer connection");
    }
    extWs = ws;
    extInfo = { connectedAt: new Date().toISOString() };

    ws.on("message", (raw: string | Buffer) => {
      const text = typeof raw === "string" ? raw : raw.toString("utf8");
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(text) as Record<string, unknown>;
      } catch {
        return;
      }
      if (msg.type === "hello") {
        extInfo = { ...extInfo, version: msg.version, userAgent: msg.userAgent };
      } else if (msg.type === "ping") {
        ws.sendText(JSON.stringify({ type: "pong", ts: Date.now() }));
      } else if (msg.type === "rpc_result" && typeof msg.id === "string") {
        const p = pending.get(msg.id);
        if (p) {
          clearTimeout(p.timer);
          pending.delete(msg.id);
          if (msg.ok) {
            p.resolve(msg.data);
          } else {
            const errObj = (msg.error as { code?: string; message?: string }) ?? {};
            p.reject(new DeskError(errObj.code ?? "EXTENSION_ERROR", errObj.message ?? "Extension RPC failed"));
          }
        }
      }
    });

    ws.on("close", () => {
      if (extWs === ws) {
        extWs = null;
        extInfo = {};
      }
      for (const [id, p] of pending) {
        clearTimeout(p.timer);
        p.reject(new DeskError("EXTENSION_DISCONNECTED", "Chrome extension disconnected"));
        pending.delete(id);
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      resolve();
    });
  });

  const addr = server.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : port;

  return {
    port: actualPort,
    server,
    isExtensionConnected: () => Boolean(extWs && extWs.isOpen),
    close: () =>
      new Promise<void>((resolve) => {
        extWs?.close(1001, "Bridge shutting down");
        server.close(() => resolve());
      }),
  };
}

export async function getBridgeStatus(port = DEFAULT_BRIDGE_PORT): Promise<{
  running: boolean;
  port: number;
  extensionConnected: boolean;
  extension?: unknown;
}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1200);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: controller.signal });
    if (!res.ok) return { running: false, port, extensionConnected: false };
    const data = (await res.json()) as { extensionConnected?: boolean; extension?: unknown };
    return {
      running: true,
      port,
      extensionConnected: Boolean(data.extensionConnected),
      extension: data.extension,
    };
  } catch {
    return { running: false, port, extensionConnected: false };
  } finally {
    clearTimeout(timer);
  }
}

export async function callExtensionBridge<T = unknown>(
  method: string,
  params: Record<string, unknown> = {},
  port = DEFAULT_BRIDGE_PORT,
  timeoutMs = 20_000,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs + 2000);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/rpc`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ method, params, timeoutMs }),
      signal: controller.signal,
    });
    const body = (await res.json()) as { ok: boolean; data?: T; error?: { code?: string; message?: string } };
    if (!body.ok) {
      throw new DeskError(body.error?.code ?? "EXTENSION_ERROR", body.error?.message ?? "Bridge RPC failed");
    }
    return body.data as T;
  } catch (err) {
    if (err instanceof DeskError) throw err;
    throw new DeskError(
      "BRIDGE_UNREACHABLE",
      `Chrome extension bridge is not running on port ${port}. Start it with: chrome-ctl bridge start --bridge-port ${port}`,
    );
  } finally {
    clearTimeout(timer);
  }
}

export async function extensionScreenshot(
  opts: { tab?: string; out?: string; bridgePort?: number },
): Promise<{ path: string; bytes: number; tabId: number; url: string }> {
  const params: Record<string, unknown> = {};
  if (opts.tab) {
    const asNum = Number(opts.tab);
    if (Number.isInteger(asNum)) params.tabId = asNum;
    else params.tabQuery = opts.tab;
  }
  const res = await callExtensionBridge<{ tabId: number; url: string; base64: string }>(
    "screenshot",
    params,
    opts.bridgePort ?? DEFAULT_BRIDGE_PORT,
  );
  const buf = Buffer.from(res.base64, "base64");
  const outPath = opts.out ?? join(tmpdir(), `deskctl-chrome-ext-${Date.now()}.png`);
  writeFileSync(outPath, buf);
  return { path: outPath, bytes: buf.length, tabId: res.tabId, url: res.url };
}

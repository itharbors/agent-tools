const DEFAULT_PORT = 9333;
let ws = null;
let connected = false;
let currentPort = DEFAULT_PORT;
let reconnectTimer = null;
let lastError = "";

async function loadPort() {
  const data = await chrome.storage.local.get({ bridgePort: DEFAULT_PORT });
  currentPort = Number(data.bridgePort) || DEFAULT_PORT;
  return currentPort;
}

function updateBadge(isConnected) {
  chrome.action.setBadgeText({ text: isConnected ? "ON" : "OFF" });
  chrome.action.setBadgeBackgroundColor({ color: isConnected ? "#16a34a" : "#dc2626" });
}

function scheduleReconnect() {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect();
  }, 3000);
}

async function connect() {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }
  const port = await loadPort();
  try {
    ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  } catch (err) {
    lastError = String(err);
    connected = false;
    updateBadge(false);
    scheduleReconnect();
    return;
  }

  ws.onopen = () => {
    connected = true;
    lastError = "";
    updateBadge(true);
    ws.send(JSON.stringify({ type: "hello", version: "0.1.0", userAgent: navigator.userAgent }));
  };

  ws.onmessage = async (event) => {
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return;
    }
    if (msg.type === "ping") {
      ws.send(JSON.stringify({ type: "pong", ts: Date.now() }));
      return;
    }
    if (msg.type === "rpc" && msg.id) {
      try {
        const result = await handleRpc(msg.method, msg.params || {});
        ws.send(JSON.stringify({ type: "rpc_result", id: msg.id, ok: true, data: result }));
      } catch (err) {
        ws.send(
          JSON.stringify({
            type: "rpc_result",
            id: msg.id,
            ok: false,
            error: { code: "EXTENSION_RPC_ERROR", message: err instanceof Error ? err.message : String(err) },
          }),
        );
      }
    }
  };

  ws.onerror = () => {
    lastError = `Cannot reach ws://127.0.0.1:${port}/ws`;
  };

  ws.onclose = () => {
    connected = false;
    ws = null;
    updateBadge(false);
    scheduleReconnect();
  };
}

async function resolveTab(params) {
  if (params.tabId !== undefined && params.tabId !== null) {
    const id = Number(params.tabId);
    if (Number.isFinite(id)) {
      return await chrome.tabs.get(id);
    }
  }
  const tabs = await chrome.tabs.query({});
  if (typeof params.tabQuery === "string" && params.tabQuery.length > 0) {
    const q = params.tabQuery.toLowerCase();
    const match = tabs.find(
      (t) => (t.title || "").toLowerCase().includes(q) || (t.url || "").toLowerCase().includes(q),
    );
    if (match) return match;
  }
  const active = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (active.length > 0) return active[0];
  if (tabs.length > 0) return tabs[0];
  throw new Error("No open Chrome tab found");
}

function serializeTab(t) {
  return {
    id: t.id,
    windowId: t.windowId,
    index: t.index,
    active: Boolean(t.active),
    title: t.title || "",
    url: t.url || "",
    status: t.status || "",
  };
}

async function waitForTabComplete(tabId, timeoutMs = 15000) {
  const cur = await chrome.tabs.get(tabId);
  if (cur.status === "complete") return cur;
  return await new Promise((resolve) => {
    let done = false;
    const finish = async () => {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(listener);
      clearTimeout(timer);
      try {
        resolve(await chrome.tabs.get(tabId));
      } catch {
        resolve(cur);
      }
    };
    const listener = (updatedId, info) => {
      if (updatedId === tabId && info.status === "complete") {
        finish();
      }
    };
    chrome.tabs.onUpdated.addListener(listener);
    const timer = setTimeout(finish, timeoutMs);
  });
}

async function runInTab(tabId, func, args = [], world = "ISOLATED") {
  const results = await chrome.scripting.executeScript({
    target: { tabId },
    world,
    func,
    args,
  });
  if (!results || results.length === 0) return null;
  return results[0].result;
}

async function handleRpc(method, params) {
  switch (method) {
    case "ping":
      return { connected: true, version: "0.1.0", port: currentPort };

    case "tabs": {
      const tabs = await chrome.tabs.query({});
      return { tabs: tabs.map(serializeTab) };
    }

    case "active": {
      const tab = await resolveTab({});
      return serializeTab(tab);
    }

    case "open": {
      const tab = await chrome.tabs.create({
        url: params.url || "about:blank",
        active: params.active !== false,
      });
      if (params.wait !== false && params.url) {
        return serializeTab(await waitForTabComplete(tab.id, params.timeoutMs || 15000));
      }
      return serializeTab(tab);
    }

    case "close": {
      const tab = await resolveTab(params);
      await chrome.tabs.remove(tab.id);
      return { closed: true, id: tab.id };
    }

    case "activate": {
      const tab = await resolveTab(params);
      await chrome.windows.update(tab.windowId, { focused: true });
      const updated = await chrome.tabs.update(tab.id, { active: true });
      return serializeTab(updated);
    }

    case "navigate": {
      const tab = await resolveTab(params);
      await chrome.tabs.update(tab.id, { url: params.url });
      if (params.wait !== false) {
        return serializeTab(await waitForTabComplete(tab.id, params.timeoutMs || 15000));
      }
      return serializeTab(await chrome.tabs.get(tab.id));
    }

    case "reload": {
      const tab = await resolveTab(params);
      await chrome.tabs.reload(tab.id, { bypassCache: Boolean(params.bypassCache) });
      if (params.wait !== false) {
        return serializeTab(await waitForTabComplete(tab.id, params.timeoutMs || 15000));
      }
      return serializeTab(tab);
    }

    case "text": {
      const tab = await resolveTab(params);
      const data = await runInTab(
        tab.id,
        (selector, maxLen) => {
          const m = selector ? /^@?e(\d+)$/i.exec(selector.trim()) : null;
          const el = selector ? document.querySelector(m ? `[data-agent-ref="e${m[1]}"]` : selector) : document.body;
          if (!el) return { error: `Selector not found: ${selector}` };
          const text = (el.innerText || el.textContent || "").trim();
          return {
            title: document.title,
            url: location.href,
            length: text.length,
            text: maxLen > 0 ? text.slice(0, maxLen) : text,
          };
        },
        [params.selector || "", Number(params.maxLength) || 20000],
      );
      if (data && data.error) throw new Error(data.error);
      return data;
    }

    case "html": {
      const tab = await resolveTab(params);
      const data = await runInTab(
        tab.id,
        (selector, maxLen) => {
          const m = selector ? /^@?e(\d+)$/i.exec(selector.trim()) : null;
          const el = selector ? document.querySelector(m ? `[data-agent-ref="e${m[1]}"]` : selector) : document.documentElement;
          if (!el) return { error: `Selector not found: ${selector}` };
          const html = el.outerHTML || "";
          return {
            title: document.title,
            url: location.href,
            length: html.length,
            html: maxLen > 0 ? html.slice(0, maxLen) : html,
          };
        },
        [params.selector || "", Number(params.maxLength) || 50000],
      );
      if (data && data.error) throw new Error(data.error);
      return data;
    }

    case "markdown": {
      const tab = await resolveTab(params);
      const data = await runInTab(
        tab.id,
        (selector, maxLen, includeLinks) => {
          const ref = selector && /^@?e(\d+)$/i.exec(selector.trim());
          const root = selector
            ? document.querySelector(ref ? '[data-agent-ref="e' + ref[1] + '"]' : selector)
            : document.querySelector('article, main, [role="main"]') || document.body;
          if (!root) return { error: `Selector not found: ${selector}` };
          const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "SVG", "CANVAS", "IFRAME", "TEMPLATE"]);
          function isHidden(n) {
            if (n.nodeType !== 1) return false;
            if (SKIP.has(n.tagName)) return true;
            if (n.getAttribute("aria-hidden") === "true" || n.hasAttribute("hidden")) return true;
            const st = getComputedStyle(n);
            return st.display === "none" || st.visibility === "hidden";
          }
          function walk(n, d = 0) {
            if (!n) return "";
            if (n.nodeType === 3) return String(n.nodeValue || "").replace(/[ \t\r\n]+/g, " ");
            if (n.nodeType !== 1 || isHidden(n)) return "";
            const tag = n.tagName.toUpperCase();
            if (tag === "BR") return "\n";
            if (/^H[1-6]$/.test(tag)) {
              const t = Array.from(n.childNodes).map((c) => walk(c, d)).join("").trim();
              return t ? `\n\n${"#".repeat(Number(tag[1]))} ${t}\n\n` : "";
            }
            if (tag === "PRE") return `\n\n\`\`\`\n${(n.textContent || "").replace(/\n+$/, "")}\n\`\`\`\n\n`;
            if (tag === "CODE") return n.textContent ? `\`${n.textContent.trim()}\`` : "";
            if (tag === "STRONG" || tag === "B") return `**${Array.from(n.childNodes).map((c) => walk(c, d)).join("").trim()}**`;
            if (tag === "EM" || tag === "I") return `*${Array.from(n.childNodes).map((c) => walk(c, d)).join("").trim()}*`;
            if (tag === "A") {
              const t = Array.from(n.childNodes).map((c) => walk(c, d)).join("").trim();
              const href = n.href || "";
              return !t ? "" : includeLinks && href && !href.startsWith("javascript:") ? `[${t}](${href})` : t;
            }
            if (tag === "UL" || tag === "OL") {
              let i = 1;
              const lines = Array.from(n.children)
                .filter((c) => c.tagName.toUpperCase() === "LI" && !isHidden(c))
                .map((c) => `${"  ".repeat(d)}${tag === "OL" ? `${i++}. ` : "- "}${Array.from(c.childNodes).map((x) => walk(x, d + 1)).join("").trim()}`);
              return lines.length ? `\n${lines.join("\n")}\n` : "";
            }
            const inner = Array.from(n.childNodes).map((c) => walk(c, d)).join("");
            return ["P", "DIV", "SECTION", "ARTICLE", "MAIN", "TR"].includes(tag) && inner.trim() ? `\n\n${inner.trim()}\n\n` : inner;
          }
          const md = walk(root).replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
          return { title: document.title, url: location.href, length: md.length, markdown: maxLen > 0 ? md.slice(0, maxLen) : md };
        },
        [params.selector || "", Number(params.maxLength) || 30000, params.includeLinks !== false],
      );
      if (data && data.error) throw new Error(data.error);
      return data;
    }

    case "snapshot": {
      const tab = await resolveTab(params);
      return await runInTab(
        tab.id,
        (maxElements) => {
          for (const old of document.querySelectorAll("[data-agent-ref]")) {
            old.removeAttribute("data-agent-ref");
          }
          const selector =
            'a, button, input, textarea, select, summary, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="checkbox"], [role="textbox"], [contenteditable="true"]';
          const els = Array.from(document.querySelectorAll(selector));
          const items = [];
          function cssPath(el) {
            if (el.id) return `#${CSS.escape(el.id)}`;
            const parts = [];
            let cur = el;
            while (cur && cur.nodeType === 1 && parts.length < 5) {
              let seg = cur.tagName.toLowerCase();
              const parent = cur.parentElement;
              if (parent) {
                const siblings = Array.from(parent.children).filter((c) => c.tagName === cur.tagName);
                if (siblings.length > 1) {
                  seg += `:nth-of-type(${siblings.indexOf(cur) + 1})`;
                }
              }
              parts.unshift(seg);
              if (parent && parent.id) {
                parts.unshift(`#${CSS.escape(parent.id)}`);
                break;
              }
              cur = parent;
            }
            return parts.join(" > ");
          }
          for (const el of els) {
            if (items.length >= maxElements) break;
            const rect = el.getBoundingClientRect();
            if (rect.width < 2 || rect.height < 2) continue;
            const style = getComputedStyle(el);
            if (style.visibility === "hidden" || style.display === "none") continue;
            const refToken = `e${items.length + 1}`;
            el.setAttribute("data-agent-ref", refToken);
            const text = (el.innerText || el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.getAttribute("title") || "")
              .replace(/\s+/g, " ")
              .trim()
              .slice(0, 120);
            items.push({
              ref: `@${refToken}`,
              index: items.length,
              tag: el.tagName.toLowerCase(),
              role: el.getAttribute("role") || undefined,
              type: el.getAttribute("type") || undefined,
              text,
              value: "value" in el && typeof el.value === "string" ? el.value.slice(0, 80) : undefined,
              href: el.getAttribute("href") || undefined,
              selector: cssPath(el),
              rect: {
                x: Math.round(rect.x),
                y: Math.round(rect.y),
                width: Math.round(rect.width),
                height: Math.round(rect.height),
              },
            });
          }
          return { title: document.title, url: location.href, count: items.length, elements: items };
        },
        [Number(params.maxElements) || 150],
      );
    }

    case "click": {
      const tab = await resolveTab(params);
      const res = await runInTab(
        tab.id,
        (selector, textQuery, idx) => {
          let el = null;
          if (selector) {
            const m = /^@?e(\d+)$/i.exec(selector.trim());
            if (m) {
              el = document.querySelector(`[data-agent-ref="e${m[1]}"]`);
            } else {
              const list = document.querySelectorAll(selector);
              el = list[idx] || list[0] || null;
            }
          } else if (textQuery) {
            const q = textQuery.toLowerCase();
            const candidates = Array.from(
              document.querySelectorAll('a, button, [role="button"], [role="link"], [role="tab"], input[type="submit"], label, span, div'),
            ).filter((n) => {
              const r = n.getBoundingClientRect();
              if (r.width < 2 || r.height < 2) return false;
              const t = (n.innerText || n.getAttribute("aria-label") || "").trim().toLowerCase();
              return t.includes(q);
            });
            candidates.sort((a, b) => (a.innerText || "").length - (b.innerText || "").length);
            el = candidates[idx] || candidates[0] || null;
          }
          if (!el) return { error: "Element not found" };
          el.scrollIntoView({ behavior: "instant", block: "center" });
          el.focus?.();
          el.click();
          const rect = el.getBoundingClientRect();
          return {
            clicked: true,
            tag: el.tagName.toLowerCase(),
            text: (el.innerText || el.getAttribute("aria-label") || "").trim().slice(0, 120),
            rect: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) },
          };
        },
        [params.selector || "", params.text || "", Number(params.index) || 0],
      );
      if (res && res.error) throw new Error(res.error);
      return res;
    }

    case "type": {
      const tab = await resolveTab(params);
      const res = await runInTab(
        tab.id,
        (selector, text, clear, submit) => {
          const m = selector ? /^@?e(\d+)$/i.exec(selector.trim()) : null;
          const el = selector ? document.querySelector(m ? `[data-agent-ref="e${m[1]}"]` : selector) : document.activeElement;
          if (!el) return { error: `Element not found: ${selector}` };
          el.scrollIntoView?.({ behavior: "instant", block: "center" });
          el.focus?.();
          if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
            const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
            const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
            const nextVal = clear ? text : el.value + text;
            if (setter) setter.call(el, nextVal);
            else el.value = nextVal;
            el.dispatchEvent(new Event("input", { bubbles: true }));
            el.dispatchEvent(new Event("change", { bubbles: true }));
          } else if (el.isContentEditable) {
            if (clear) el.textContent = "";
            el.textContent = (el.textContent || "") + text;
            el.dispatchEvent(new Event("input", { bubbles: true }));
          } else {
            return { error: `Target element <${el.tagName.toLowerCase()}> is not editable` };
          }
          if (submit) {
            el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, bubbles: true }));
            el.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", code: "Enter", keyCode: 13, bubbles: true }));
            el.form?.requestSubmit?.();
          }
          return { typed: true, length: text.length, tag: el.tagName.toLowerCase() };
        },
        [params.selector || "", String(params.text ?? ""), params.clear !== false, Boolean(params.submit)],
      );
      if (res && res.error) throw new Error(res.error);
      return res;
    }

    case "eval": {
      const tab = await resolveTab(params);
      const res = await runInTab(
        tab.id,
        (expr) => {
          try {
            // Note: sites with strict CSP may block Function/eval
            const fn = new Function(`return (${expr});`);
            return { ok: true, value: fn() };
          } catch (e1) {
            try {
              const fn2 = new Function(expr);
              return { ok: true, value: fn2() };
            } catch (e2) {
              return { ok: false, error: String(e2 && e2.message ? e2.message : e2) };
            }
          }
        },
        [String(params.expression || "")],
        "MAIN",
      );
      if (res && res.ok === false) throw new Error(res.error);
      return { value: res ? res.value : null };
    }

    case "screenshot": {
      const tab = await resolveTab(params);
      if (!tab.active) {
        await chrome.windows.update(tab.windowId, { focused: true });
        await chrome.tabs.update(tab.id, { active: true });
        await new Promise((r) => setTimeout(r, 150));
      }
      const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
      const base64 = dataUrl.replace(/^data:image\/png;base64,/, "");
      return { tabId: tab.id, title: tab.title, url: tab.url, base64 };
    }

    default:
      throw new Error(`Unknown extension RPC method: ${method}`);
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === "status") {
    sendResponse({ connected, port: currentPort, lastError });
    return false;
  }
  if (msg.type === "reconnect") {
    if (msg.port) {
      chrome.storage.local.set({ bridgePort: Number(msg.port) }).then(() => {
        ws?.close();
        ws = null;
        connect().then(() => sendResponse({ ok: true }));
      });
      return true;
    }
    ws?.close();
    ws = null;
    connect().then(() => sendResponse({ ok: true }));
    return true;
  }
  return false;
});

chrome.alarms.create("deskctl-keepalive", { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "deskctl-keepalive") {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      connect();
    } else {
      try {
        ws.send(JSON.stringify({ type: "ping", ts: Date.now() }));
      } catch {
        connect();
      }
    }
  }
});

connect();

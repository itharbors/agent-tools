import { runOsascript } from "../../../shared/lib/exec.ts";
import { DeskError } from "../../../shared/lib/output.ts";
import {
  buildClickExpr,
  buildHtmlExpr,
  buildMarkdownExpr,
  buildSnapshotExpr,
  buildTextExpr,
  buildTypeExpr,
} from "./dom-scripts.ts";

async function runChromeJxa<T>(body: string, argObj: Record<string, unknown> = {}): Promise<T> {
  const script = `
const arg = ${JSON.stringify(argObj)};
const Chrome = Application("Google Chrome");
function main() {
${body}
}
JSON.stringify(main());
`;
  try {
    const out = await runOsascript(script, "JavaScript", 15_000);
    return JSON.parse(out) as T;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("JavaScript through AppleScript is turned off") || msg.includes("Allow JavaScript from Apple Events")) {
      throw new DeskError(
        "CHROME_JS_DISABLED",
        "Chrome blocked AppleScript JavaScript execution. Enable it in Chrome menu: View -> Developer -> Allow JavaScript from Apple Events (or use --mode extension / --mode cdp).",
      );
    }
    throw err;
  }
}

export async function asStatus(): Promise<{ running: boolean; windowCount: number; tabCount: number }> {
  return await runChromeJxa(`
    if (!Chrome.running()) return { running: false, windowCount: 0, tabCount: 0 };
    const wins = Chrome.windows();
    let tabCount = 0;
    for (let i = 0; i < wins.length; i++) tabCount += wins[i].tabs().length;
    return { running: true, windowCount: wins.length, tabCount };
  `);
}

export async function asListTabs(): Promise<
  Array<{ id: string; windowIndex: number; tabIndex: number; active: boolean; title: string; url: string }>
> {
  return await runChromeJxa(`
    if (!Chrome.running()) return [];
    const wins = Chrome.windows();
    const out = [];
    for (let w = 0; w < wins.length; w++) {
      const win = wins[w];
      const activeIdx = win.activeTabIndex();
      const tabs = win.tabs();
      for (let t = 0; t < tabs.length; t++) {
        const tab = tabs[t];
        out.push({
          id: String(tab.id()),
          windowIndex: w + 1,
          tabIndex: t + 1,
          active: (t + 1) === activeIdx,
          title: tab.title() || "",
          url: tab.url() || ""
        });
      }
    }
    return out;
  `);
}

export async function asActiveTab(): Promise<{ id: string; windowIndex: number; tabIndex: number; title: string; url: string }> {
  return await runChromeJxa(`
    if (!Chrome.running() || Chrome.windows().length === 0) throw new Error("Google Chrome has no open windows");
    const win = Chrome.windows[0];
    const tab = win.activeTab();
    return {
      id: String(tab.id()),
      windowIndex: 1,
      tabIndex: win.activeTabIndex(),
      title: tab.title() || "",
      url: tab.url() || ""
    };
  `);
}

export async function asOpenTab(url = "about:blank"): Promise<{ id: string; title: string; url: string }> {
  return await runChromeJxa(
    `
    Chrome.activate();
    if (Chrome.windows().length === 0) {
      const win = Chrome.Window().make();
      win.activeTab.url = arg.url;
      const tab = win.activeTab();
      return { id: String(tab.id()), title: tab.title() || "", url: tab.url() || "" };
    }
    const win = Chrome.windows[0];
    const tab = Chrome.Tab({ url: arg.url });
    win.tabs.push(tab);
    return { id: String(tab.id()), title: tab.title() || "", url: tab.url() || "" };
  `,
    { url },
  );
}

const RESOLVE_TAB_JXA = `
function resolveTab(tabSpec) {
  if (!Chrome.running() || Chrome.windows().length === 0) throw new Error("Google Chrome has no open windows");
  const wins = Chrome.windows();
  if (!tabSpec) {
    return { win: wins[0], tab: wins[0].activeTab(), windowIndex: 1, tabIndex: wins[0].activeTabIndex() };
  }
  const q = String(tabSpec).toLowerCase();
  for (let w = 0; w < wins.length; w++) {
    const tabs = wins[w].tabs();
    for (let t = 0; t < tabs.length; t++) {
      const tab = tabs[t];
      const idStr = String(tab.id());
      const title = (tab.title() || "").toLowerCase();
      const url = (tab.url() || "").toLowerCase();
      if (idStr === String(tabSpec) || title.includes(q) || url.includes(q)) {
        return { win: wins[w], tab, windowIndex: w + 1, tabIndex: t + 1 };
      }
    }
  }
  const idx = parseInt(String(tabSpec), 10);
  if (!Number.isNaN(idx) && idx >= 1 && idx <= wins[0].tabs().length) {
    return { win: wins[0], tab: wins[0].tabs()[idx - 1], windowIndex: 1, tabIndex: idx };
  }
  throw new Error("No Chrome tab matching: " + tabSpec);
}
`;

export async function asActivateTab(tabSpec?: string): Promise<Record<string, unknown>> {
  return await runChromeJxa(
    `${RESOLVE_TAB_JXA}
    const { win, tab, windowIndex, tabIndex } = resolveTab(arg.tabSpec);
    win.activeTabIndex = tabIndex;
    win.index = 1;
    Chrome.activate();
    return { id: String(tab.id()), windowIndex, tabIndex, title: tab.title() || "", url: tab.url() || "" };
  `,
    { tabSpec: tabSpec ?? "" },
  );
}

export async function asCloseTab(tabSpec?: string): Promise<Record<string, unknown>> {
  return await runChromeJxa(
    `${RESOLVE_TAB_JXA}
    const { tab } = resolveTab(arg.tabSpec);
    const id = String(tab.id());
    tab.close();
    return { closed: true, id };
  `,
    { tabSpec: tabSpec ?? "" },
  );
}

export async function asNavigate(url: string, tabSpec?: string): Promise<Record<string, unknown>> {
  return await runChromeJxa(
    `${RESOLVE_TAB_JXA}
    const { tab } = resolveTab(arg.tabSpec);
    tab.url = arg.url;
    return { id: String(tab.id()), url: arg.url };
  `,
    { url, tabSpec: tabSpec ?? "" },
  );
}

export async function asReload(tabSpec?: string): Promise<Record<string, unknown>> {
  return await runChromeJxa(
    `${RESOLVE_TAB_JXA}
    const { tab } = resolveTab(arg.tabSpec);
    tab.reload();
    return { id: String(tab.id()), reloaded: true };
  `,
    { tabSpec: tabSpec ?? "" },
  );
}

export async function asEval(expression: string, tabSpec?: string): Promise<{ value: unknown }> {
  const wrapped = `JSON.stringify((() => { const __r = (${expression}); return __r === undefined ? null : __r; })())`;
  const raw = await runChromeJxa<{ raw: string }>(
    `${RESOLVE_TAB_JXA}
    const { tab } = resolveTab(arg.tabSpec);
    const out = tab.execute({ javascript: arg.js });
    return { raw: out === undefined || out === null ? "null" : String(out) };
  `,
    { js: wrapped, tabSpec: tabSpec ?? "" },
  );
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.raw);
  } catch {
    parsed = raw.raw;
  }
  if (parsed && typeof parsed === "object" && "__error" in (parsed as Record<string, unknown>)) {
    throw new DeskError("DOM_ERROR", String((parsed as Record<string, unknown>).__error));
  }
  return { value: parsed };
}

export async function asText(opts: { tab?: string; selector?: string; maxLength?: number }): Promise<unknown> {
  return (await asEval(buildTextExpr(opts.selector ?? "", opts.maxLength ?? 20_000), opts.tab)).value;
}

export async function asHtml(opts: { tab?: string; selector?: string; maxLength?: number }): Promise<unknown> {
  return (await asEval(buildHtmlExpr(opts.selector ?? "", opts.maxLength ?? 50_000), opts.tab)).value;
}

export async function asMarkdown(opts: {
  tab?: string;
  selector?: string;
  maxLength?: number;
  includeLinks?: boolean;
}): Promise<unknown> {
  return (
    await asEval(buildMarkdownExpr(opts.selector ?? "", opts.maxLength ?? 30_000, opts.includeLinks !== false), opts.tab)
  ).value;
}

export async function asSnapshot(opts: { tab?: string; maxElements?: number }): Promise<unknown> {
  return (await asEval(buildSnapshotExpr(opts.maxElements ?? 150), opts.tab)).value;
}

export async function asClick(opts: { tab?: string; selector?: string; text?: string; index?: number }): Promise<unknown> {
  return (await asEval(buildClickExpr(opts.selector ?? "", opts.text ?? "", opts.index ?? 0), opts.tab)).value;
}

export async function asType(opts: {
  tab?: string;
  selector?: string;
  text: string;
  clear?: boolean;
  submit?: boolean;
}): Promise<unknown> {
  return (await asEval(buildTypeExpr(opts.selector ?? "", opts.text, opts.clear !== false, Boolean(opts.submit)), opts.tab)).value;
}

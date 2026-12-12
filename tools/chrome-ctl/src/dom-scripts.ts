export function buildTextExpr(selector = "", maxLength = 20000): string {
  return `(() => {
    const sel = ${JSON.stringify(selector)};
    const maxLen = ${JSON.stringify(maxLength)};
    function resolveSel(s) {
      if (!s) return document.body;
      const m = /^@?e(\\d+)$/i.exec(s.trim());
      if (m) return document.querySelector('[data-agent-ref="e' + m[1] + '"]');
      return document.querySelector(s);
    }
    const el = resolveSel(sel);
    if (!el) return { __error: "Selector not found: " + sel };
    const text = (el.innerText || el.textContent || "").trim();
    return {
      title: document.title,
      url: location.href,
      length: text.length,
      text: maxLen > 0 ? text.slice(0, maxLen) : text
    };
  })()`;
}

export function buildHtmlExpr(selector = "", maxLength = 50000): string {
  return `(() => {
    const sel = ${JSON.stringify(selector)};
    const maxLen = ${JSON.stringify(maxLength)};
    function resolveSel(s) {
      if (!s) return document.documentElement;
      const m = /^@?e(\\d+)$/i.exec(s.trim());
      if (m) return document.querySelector('[data-agent-ref="e' + m[1] + '"]');
      return document.querySelector(s);
    }
    const el = resolveSel(sel);
    if (!el) return { __error: "Selector not found: " + sel };
    const html = el.outerHTML || "";
    return {
      title: document.title,
      url: location.href,
      length: html.length,
      html: maxLen > 0 ? html.slice(0, maxLen) : html
    };
  })()`;
}

export function buildSnapshotExpr(maxElements = 150): string {
  return `(() => {
    const maxElements = ${JSON.stringify(maxElements)};
    for (const old of document.querySelectorAll('[data-agent-ref]')) {
      old.removeAttribute('data-agent-ref');
    }
    const selector = 'a, button, input, textarea, select, summary, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="checkbox"], [role="textbox"], [contenteditable="true"]';
    const els = Array.from(document.querySelectorAll(selector));
    function cssPath(el) {
      if (el.id) return '#' + CSS.escape(el.id);
      const parts = [];
      let cur = el;
      while (cur && cur.nodeType === 1 && parts.length < 5) {
        let seg = cur.tagName.toLowerCase();
        const parent = cur.parentElement;
        if (parent) {
          const siblings = Array.from(parent.children).filter(c => c.tagName === cur.tagName);
          if (siblings.length > 1) seg += ':nth-of-type(' + (siblings.indexOf(cur) + 1) + ')';
        }
        parts.unshift(seg);
        if (parent && parent.id) {
          parts.unshift('#' + CSS.escape(parent.id));
          break;
        }
        cur = parent;
      }
      return parts.join(' > ');
    }
    const items = [];
    for (const el of els) {
      if (items.length >= maxElements) break;
      const rect = el.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) continue;
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none') continue;
      const num = items.length + 1;
      const refToken = 'e' + num;
      el.setAttribute('data-agent-ref', refToken);
      const text = (el.innerText || el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('title') || '')
        .replace(/\\s+/g, ' ').trim().slice(0, 120);
      items.push({
        ref: '@' + refToken,
        index: items.length,
        tag: el.tagName.toLowerCase(),
        role: el.getAttribute('role') || undefined,
        type: el.getAttribute('type') || undefined,
        text,
        value: 'value' in el && typeof el.value === 'string' ? el.value.slice(0, 80) : undefined,
        href: el.getAttribute('href') || undefined,
        selector: cssPath(el),
        rect: {
          x: Math.round(rect.x),
          y: Math.round(rect.y),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
          centerX: Math.round(rect.x + rect.width / 2),
          centerY: Math.round(rect.y + rect.height / 2)
        }
      });
    }
    return { title: document.title, url: location.href, count: items.length, elements: items };
  })()`;
}

export function buildClickExpr(selector = "", textQuery = "", index = 0): string {
  return `(() => {
    const sel = ${JSON.stringify(selector)};
    const textQ = ${JSON.stringify(textQuery)};
    const idx = ${JSON.stringify(index)};
    let el = null;
    if (sel) {
      const m = /^@?e(\\d+)$/i.exec(sel.trim());
      if (m) {
        el = document.querySelector('[data-agent-ref="e' + m[1] + '"]');
      } else {
        const list = document.querySelectorAll(sel);
        el = list[idx] || list[0] || null;
      }
    } else if (textQ) {
      const q = textQ.toLowerCase();
      const candidates = Array.from(document.querySelectorAll('a, button, [role="button"], [role="link"], [role="tab"], input[type="submit"], label, span, div')).filter(n => {
        const r = n.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) return false;
        const t = (n.innerText || n.getAttribute('aria-label') || '').trim().toLowerCase();
        return t.includes(q);
      });
      candidates.sort((a, b) => (a.innerText || '').length - (b.innerText || '').length);
      el = candidates[idx] || candidates[0] || null;
    }
    if (!el) return { __error: "Element not found" + (sel ? " (" + sel + ")" : "") };
    el.scrollIntoView({ behavior: "instant", block: "center" });
    if (typeof el.focus === "function") el.focus();
    el.click();
    const rect = el.getBoundingClientRect();
    const refAttr = el.getAttribute('data-agent-ref');
    return {
      clicked: true,
      ref: refAttr ? '@' + refAttr : undefined,
      tag: el.tagName.toLowerCase(),
      text: (el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 120),
      rect: {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        centerX: Math.round(rect.x + rect.width / 2),
        centerY: Math.round(rect.y + rect.height / 2)
      }
    };
  })()`;
}

export function buildTypeExpr(selector = "", text = "", clear = true, submit = false): string {
  return `(() => {
    const sel = ${JSON.stringify(selector)};
    const text = ${JSON.stringify(text)};
    const clear = ${JSON.stringify(clear)};
    const submit = ${JSON.stringify(submit)};
    let el = null;
    if (sel) {
      const m = /^@?e(\\d+)$/i.exec(sel.trim());
      el = m ? document.querySelector('[data-agent-ref="e' + m[1] + '"]') : document.querySelector(sel);
    } else {
      el = document.activeElement;
    }
    if (!el) return { __error: "Element not found: " + sel };
    if (typeof el.scrollIntoView === "function") el.scrollIntoView({ behavior: "instant", block: "center" });
    if (typeof el.focus === "function") el.focus();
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
      return { __error: "Target element <" + el.tagName.toLowerCase() + "> is not editable" };
    }
    if (submit) {
      el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, bubbles: true }));
      el.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", code: "Enter", keyCode: 13, bubbles: true }));
      if (el.form && typeof el.form.requestSubmit === "function") el.form.requestSubmit();
    }
    const refAttr = el.getAttribute('data-agent-ref');
    return { typed: true, ref: refAttr ? '@' + refAttr : undefined, length: text.length, tag: el.tagName.toLowerCase() };
  })()`;
}

export function buildMarkdownExpr(selector = "", maxLength = 30000, includeLinks = true): string {
  return `(() => {
    const sel = ${JSON.stringify(selector)};
    const maxLen = ${JSON.stringify(maxLength)};
    const includeLinks = ${JSON.stringify(includeLinks)};
    const ref = /^@?e(\\d+)$/i.exec(sel.trim());
    const root = sel
      ? document.querySelector(ref ? '[data-agent-ref="e' + ref[1] + '"]' : sel)
      : (document.querySelector('article, main, [role="main"]') || document.body);
    if (!root) return { __error: "Selector not found: " + sel };

    const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'CANVAS', 'IFRAME', 'TEMPLATE']);

    function isHidden(node) {
      if (node.nodeType !== 1) return false;
      if (SKIP.has(node.tagName)) return true;
      if (node.getAttribute('aria-hidden') === 'true' || node.hasAttribute('hidden')) return true;
      const st = getComputedStyle(node);
      return st.display === 'none' || st.visibility === 'hidden';
    }

    function inlineText(s) {
      return String(s || '').replace(/[ \\t\\r\\n]+/g, ' ');
    }

    function walk(node, listDepth = 0) {
      if (!node) return '';
      if (node.nodeType === 3) return inlineText(node.nodeValue);
      if (node.nodeType !== 1 || isHidden(node)) return '';

      const tag = node.tagName.toUpperCase();
      if (tag === 'BR') return '\\n';
      if (tag === 'HR') return '\\n\\n---\\n\\n';

      if (/^H[1-6]$/.test(tag)) {
        const level = Number(tag[1]);
        const txt = Array.from(node.childNodes).map(c => walk(c, listDepth)).join('').trim();
        return txt ? '\\n\\n' + '#'.repeat(level) + ' ' + txt + '\\n\\n' : '';
      }

      if (tag === 'PRE') {
        const codeEl = node.querySelector('code');
        const langMatch = codeEl ? /language-([a-z0-9_-]+)/i.exec(codeEl.className || '') : null;
        const lang = langMatch ? langMatch[1] : '';
        const raw = (codeEl || node).textContent || '';
        return '\\n\\n\`\`\`' + lang + '\\n' + raw.replace(/\\n+$/, '') + '\\n\`\`\`\\n\\n';
      }

      if (tag === 'CODE') {
        const t = (node.textContent || '').trim();
        return t ? '\`' + t.replace(/\`/g, "'") + '\`' : '';
      }

      if (tag === 'STRONG' || tag === 'B') {
        const t = Array.from(node.childNodes).map(c => walk(c, listDepth)).join('').trim();
        return t ? '**' + t + '**' : '';
      }

      if (tag === 'EM' || tag === 'I') {
        const t = Array.from(node.childNodes).map(c => walk(c, listDepth)).join('').trim();
        return t ? '*' + t + '*' : '';
      }

      if (tag === 'A') {
        const t = Array.from(node.childNodes).map(c => walk(c, listDepth)).join('').trim();
        const href = node.href || node.getAttribute('href') || '';
        if (!t) return '';
        if (!includeLinks || !href || href.startsWith('javascript:')) return t;
        return '[' + t + '](' + href + ')';
      }

      if (tag === 'IMG') {
        const alt = (node.getAttribute('alt') || '').trim();
        const src = node.src || '';
        return alt && src ? '![' + alt + '](' + src + ')' : '';
      }

      if (tag === 'UL' || tag === 'OL') {
        let idx = 1;
        const lines = [];
        for (const ch of Array.from(node.children)) {
          if (ch.tagName.toUpperCase() !== 'LI' || isHidden(ch)) continue;
          const prefix = '  '.repeat(listDepth) + (tag === 'OL' ? (idx++) + '. ' : '- ');
          const body = Array.from(ch.childNodes).map(c => walk(c, listDepth + 1)).join('').trim();
          if (body) lines.push(prefix + body);
        }
        return lines.length ? '\\n' + lines.join('\\n') + '\\n' : '';
      }

      if (tag === 'BLOCKQUOTE') {
        const t = Array.from(node.childNodes).map(c => walk(c, listDepth)).join('').trim();
        return t ? '\\n\\n' + t.split('\\n').map(l => '> ' + l).join('\\n') + '\\n\\n' : '';
      }

      if (tag === 'TABLE') {
        const rows = Array.from(node.querySelectorAll('tr')).map(tr =>
          Array.from(tr.querySelectorAll('th, td')).map(cell =>
            (cell.innerText || cell.textContent || '').replace(/\\s+/g, ' ').replace(/\\|/g, '\\\\|').trim()
          )
        ).filter(r => r.length > 0);
        if (rows.length === 0) return '';
        const cols = Math.max(...rows.map(r => r.length));
        const pad = r => Array.from({ length: cols }, (_, i) => r[i] || '');
        const head = pad(rows[0]);
        const sep = head.map(() => '---');
        const body = rows.slice(1).map(r => '| ' + pad(r).join(' | ') + ' |');
        return '\\n\\n| ' + head.join(' | ') + ' |\\n| ' + sep.join(' | ') + ' |' + (body.length ? '\\n' + body.join('\\n') : '') + '\\n\\n';
      }

      const inner = Array.from(node.childNodes).map(c => walk(c, listDepth)).join('');
      if (['P', 'DIV', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'MAIN', 'TR'].includes(tag)) {
        const trimmed = inner.trim();
        return trimmed ? '\\n\\n' + trimmed + '\\n\\n' : '';
      }
      return inner;
    }

    const md = walk(root, 0)
      .replace(/[ \\t]+\\n/g, '\\n')
      .replace(/\\n{3,}/g, '\\n\\n')
      .trim();

    return {
      title: document.title,
      url: location.href,
      length: md.length,
      markdown: maxLen > 0 ? md.slice(0, maxLen) : md
    };
  })()`;
}

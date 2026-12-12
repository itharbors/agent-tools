export function buildTextExpr(selector = "", maxLength = 20000): string {
  return `(() => {
    const sel = ${JSON.stringify(selector)};
    const maxLen = ${JSON.stringify(maxLength)};
    const el = sel ? document.querySelector(sel) : document.body;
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
    const el = sel ? document.querySelector(sel) : document.documentElement;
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
    const selector = 'a, button, input, textarea, select, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="checkbox"], [role="textbox"], [contenteditable="true"]';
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
      const text = (el.innerText || el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('title') || '')
        .replace(/\\s+/g, ' ').trim().slice(0, 120);
      items.push({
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
      const list = document.querySelectorAll(sel);
      el = list[idx] || list[0] || null;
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
    if (!el) return { __error: "Element not found" };
    el.scrollIntoView({ behavior: "instant", block: "center" });
    if (typeof el.focus === "function") el.focus();
    el.click();
    const rect = el.getBoundingClientRect();
    return {
      clicked: true,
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
    const el = sel ? document.querySelector(sel) : document.activeElement;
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
    return { typed: true, length: text.length, tag: el.tagName.toLowerCase() };
  })()`;
}

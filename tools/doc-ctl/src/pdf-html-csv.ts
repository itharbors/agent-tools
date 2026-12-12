import { spawnSync } from "node:child_process";
import { inflateSync } from "node:zlib";
import { execCmd } from "../../../shared/lib/exec.ts";
import { decodeXmlEntities, rowsToMarkdownTable } from "./ooxml.ts";

// ---------- CSV / TSV ----------

export function parseDelimitedText(text: string, delimiter = ","): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  const s = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");

  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inQuotes) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      if (row.some((c) => c !== "")) rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((c) => c !== "")) rows.push(row);
  }
  return rows;
}

// ---------- Lightweight HTML -> Markdown ----------

export function htmlToMarkdown(html: string): string {
  let out = html
    .replace(/<(script|style|noscript|svg|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "");

  // Convert tables first
  out = out.replace(/<table[\s\S]*?<\/table>/gi, (tbl) => {
    const rows: string[][] = [];
    for (const tr of tbl.matchAll(/<tr[\s\S]*?<\/tr>/gi)) {
      const cells: string[] = [];
      for (const td of tr[0].matchAll(/<(th|td)[^>]*>([\s\S]*?)<\/\1>/gi)) {
        cells.push(decodeXmlEntities(td[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()));
      }
      if (cells.length > 0) rows.push(cells);
    }
    return `\n\n${rowsToMarkdownTable(rows)}\n\n`;
  });

  out = out
    .replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_, lvl, inner) => `\n\n${"#".repeat(Number(lvl))} ${inner.replace(/<[^>]+>/g, "").trim()}\n\n`)
    .replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, (_, inner) => `\n\n\`\`\`\n${decodeXmlEntities(inner.replace(/<[^>]+>/g, "").trim())}\n\`\`\`\n\n`)
    .replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, (_, inner) => `\`${decodeXmlEntities(inner.replace(/<[^>]+>/g, "").trim())}\``)
    .replace(/<(strong|b)[^>]*>([\s\S]*?)<\/\1>/gi, "**$2**")
    .replace(/<(em|i)[^>]*>([\s\S]*?)<\/\1>/gi, "*$2*")
    .replace(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href, txt) => `[${txt.replace(/<[^>]+>/g, "").trim()}](${href})`)
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_, inner) => `\n- ${inner.replace(/<[^>]+>/g, "").trim()}`)
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|section|article|blockquote|ul|ol)>/gi, "\n\n")
    .replace(/<[^>]+>/g, "");

  return decodeXmlEntities(out)
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// ---------- PDF Text Extraction (pdftotext -> pure Node FlateDecode/Tj fallback) ----------

function hasPdftotext(): boolean {
  const checker = process.platform === "win32" ? "where.exe" : "which";
  return spawnSync(checker, ["pdftotext"], { stdio: "ignore" }).status === 0;
}

function decodePdfLiteralString(raw: string): string {
  return raw
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\r")
    .replace(/\\t/g, "\t")
    .replace(/\\\(/g, "(")
    .replace(/\\\)/g, ")")
    .replace(/\\\\/g, "\\")
    .replace(/\\([0-7]{1,3})/g, (_, oct) => String.fromCharCode(Number.parseInt(oct, 8)));
}

export function extractPdfTextPureNode(pdfBuf: Buffer): { pageEstimate: number; text: string } {
  const latin = pdfBuf.toString("latin1");
  const pageMatches = latin.match(/\/Type\s*\/Page\b/g);
  const pageEstimate = pageMatches ? pageMatches.length : 1;

  const decodedStreams: string[] = [];
  const streamRe = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  for (const m of latin.matchAll(streamRe)) {
    const rawBytes = Buffer.from(m[1], "latin1");
    let content = "";
    try {
      content = inflateSync(rawBytes).toString("latin1");
    } catch {
      content = m[1];
    }
    if (content.includes("BT") && content.includes("ET")) {
      decodedStreams.push(content);
    }
  }

  const sources = decodedStreams.length > 0 ? decodedStreams : [latin];
  const lines: string[] = [];

  for (const src of sources) {
    for (const bt of src.matchAll(/BT([\s\S]*?)ET/g)) {
      const block = bt[1];
      const parts: string[] = [];
      // Match `(literal) Tj` and `[(lit) -12 (lit)] TJ`
      const opRe = /\(((?:\\.|[^\\()])*)\)\s*Tj|\[([\s\S]*?)\]\s*TJ/g;
      for (const op of block.matchAll(opRe)) {
        if (op[1] !== undefined) {
          parts.push(decodePdfLiteralString(op[1]));
        } else if (op[2] !== undefined) {
          let tjChunk = "";
          for (const sub of op[2].matchAll(/\(((?:\\.|[^\\()])*)\)/g)) {
            tjChunk += decodePdfLiteralString(sub[1]);
          }
          if (tjChunk) parts.push(tjChunk);
        }
      }
      if (parts.length > 0) {
        lines.push(parts.join(" ").replace(/\s+/g, " ").trim());
      }
    }
  }

  return {
    pageEstimate,
    text: lines.filter(Boolean).join("\n"),
  };
}

export async function parsePdfFile(path: string, buf: Buffer): Promise<{ pageEstimate: number; backend: string; markdown: string }> {
  if (hasPdftotext()) {
    const res = await execCmd("pdftotext", ["-layout", path, "-"], { timeoutMs: 25_000 });
    if (res.code === 0 && res.stdout.trim()) {
      const pages = res.stdout.split("\f").filter((p) => p.trim().length > 0);
      return {
        pageEstimate: pages.length || 1,
        backend: "pdftotext",
        markdown: pages.map((p, idx) => `## Page ${idx + 1}\n\n${p.trim()}`).join("\n\n"),
      };
    }
  }
  const pure = extractPdfTextPureNode(buf);
  return {
    pageEstimate: pure.pageEstimate,
    backend: "node-zlib-pdf-parser",
    markdown: pure.text,
  };
}

import { DeskError } from "../../../shared/lib/output.ts";
import { buildZipArchive, readZipEntries } from "./zip.ts";

export function decodeXmlEntities(str: string): string {
  return str
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&amp;/g, "&");
}

export function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function rowsToMarkdownTable(rows: string[][]): string {
  if (rows.length === 0) return "";
  const cols = Math.max(...rows.map((r) => r.length));
  if (cols === 0) return "";
  const norm = rows.map((r) =>
    Array.from({ length: cols }, (_, i) => String(r[i] ?? "").replace(/\r?\n/g, " ").replace(/\|/g, "\\|").trim()),
  );
  const header = `| ${norm[0].join(" | ")} |`;
  const sep = `| ${norm[0].map(() => "---").join(" | ")} |`;
  const body = norm.slice(1).map((r) => `| ${r.join(" | ")} |`);
  return [header, sep, ...body].join("\n");
}

// ---------- DOCX Reader & Writer ----------

function extractDocxParagraphText(pXml: string): string {
  const styleMatch = /<w:pStyle\s+w:val="([^"]+)"/i.exec(pXml);
  const style = styleMatch ? styleMatch[1] : "";
  const isList = /<w:numPr[\s>]/i.test(pXml);

  let text = "";
  const tokenRe = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\s*\/>|<w:br\s*\/>/g;
  for (const m of pXml.matchAll(tokenRe)) {
    if (m[0].startsWith("<w:tab")) text += "\t";
    else if (m[0].startsWith("<w:br")) text += "\n";
    else text += decodeXmlEntities(m[1] ?? "");
  }
  const trimmed = text.trim();
  if (!trimmed) return "";

  const hMatch = /^Heading([1-6])$/i.exec(style) ?? /^([1-6])$/.exec(style);
  if (hMatch) {
    return `${"#".repeat(Number(hMatch[1]))} ${trimmed}`;
  }
  if (isList) {
    return `- ${trimmed}`;
  }
  return trimmed;
}

export function parseDocxBuffer(buf: Buffer): { markdown: string; paragraphCount: number; tableCount: number } {
  const entries = readZipEntries(buf);
  const docXml = entries.get("word/document.xml")?.toString("utf8");
  if (!docXml) {
    throw new DeskError("INVALID_DOCX", "word/document.xml missing in .docx archive");
  }

  const blocks: string[] = [];
  let paragraphCount = 0;
  let tableCount = 0;

  // Match top-level <w:tbl>...</w:tbl> or <w:p ...>...</w:p> in document order
  const blockRe = /<w:tbl[\s>][\s\S]*?<\/w:tbl>|<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g;
  for (const m of docXml.matchAll(blockRe)) {
    const chunk = m[0];
    if (chunk.startsWith("<w:tbl")) {
      tableCount++;
      const rows: string[][] = [];
      for (const tr of chunk.matchAll(/<w:tr[\s>][\s\S]*?<\/w:tr>/g)) {
        const cells: string[] = [];
        for (const tc of tr[0].matchAll(/<w:tc[\s>][\s\S]*?<\/w:tc>/g)) {
          const cellLines: string[] = [];
          for (const p of tc[0].matchAll(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g)) {
            const pt = extractDocxParagraphText(p[0]);
            if (pt) cellLines.push(pt);
          }
          cells.push(cellLines.join(" "));
        }
        if (cells.length > 0) rows.push(cells);
      }
      const mdTbl = rowsToMarkdownTable(rows);
      if (mdTbl) blocks.push(mdTbl);
    } else {
      const pt = extractDocxParagraphText(chunk);
      if (pt) {
        paragraphCount++;
        blocks.push(pt);
      }
    }
  }

  return {
    markdown: blocks.join("\n\n"),
    paragraphCount,
    tableCount,
  };
}

export function createDocxFromMarkdown(markdown: string): Buffer {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const pXmlList: string[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (!line.trim()) continue;
    const hMatch = /^(#{1,6})\s+(.*)$/.exec(line);
    if (hMatch) {
      const level = hMatch[1].length;
      const sz = Math.max(24, 40 - (level - 1) * 4);
      pXmlList.push(
        `<w:p><w:pPr><w:pStyle w:val="Heading${level}"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="${sz}"/></w:rPr><w:t xml:space="preserve">${escapeXml(hMatch[2].trim())}</w:t></w:r></w:p>`,
      );
      continue;
    }
    const bulletMatch = /^[-*]\s+(.*)$/.exec(line);
    const content = bulletMatch ? `• ${bulletMatch[1]}` : line;
    pXmlList.push(
      `<w:p><w:r><w:t xml:space="preserve">${escapeXml(content)}</w:t></w:r></w:p>`,
    );
  }

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${pXmlList.join("\n    ")}
    <w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>
  </w:body>
</w:document>`;

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  return buildZipArchive({
    "[Content_Types].xml": contentTypes,
    "_rels/.rels": rels,
    "word/document.xml": documentXml,
  });
}

// ---------- XLSX Reader & Writer ----------

function colLettersToIndex(letters: string): number {
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.toUpperCase().charCodeAt(i) - 64);
  }
  return idx - 1;
}

function indexToColLetters(index: number): string {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export interface ParsedSheet {
  name: string;
  rowCount: number;
  rows: string[][];
}

export function parseXlsxBuffer(buf: Buffer, sheetFilter?: string): { sheets: ParsedSheet[]; markdown: string } {
  const entries = readZipEntries(buf);
  const workbookXml = entries.get("xl/workbook.xml")?.toString("utf8");
  if (!workbookXml) {
    throw new DeskError("INVALID_XLSX", "xl/workbook.xml missing in .xlsx archive");
  }

  // Shared strings table
  const sharedStrings: string[] = [];
  const sstXml = entries.get("xl/sharedStrings.xml")?.toString("utf8");
  if (sstXml) {
    for (const si of sstXml.matchAll(/<si[\s>]([\s\S]*?)<\/si>/g)) {
      let val = "";
      for (const t of si[1].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) {
        val += decodeXmlEntities(t[1] ?? "");
      }
      sharedStrings.push(val);
    }
  }

  // Map rId -> target worksheet path
  const relMap = new Map<string, string>();
  const wbRels = entries.get("xl/_rels/workbook.xml.rels")?.toString("utf8") ?? "";
  for (const rel of wbRels.matchAll(/<Relationship\b[^>]*>/g)) {
    const idM = /\bId="([^"]+)"/.exec(rel[0]);
    const targetM = /\bTarget="([^"]+)"/.exec(rel[0]);
    if (idM && targetM) {
      const cleanTarget = targetM[1].replace(/^\/+/, "");
      relMap.set(idM[1], cleanTarget.startsWith("xl/") ? cleanTarget : `xl/${cleanTarget}`);
    }
  }

  const sheetDefs: Array<{ name: string; path: string }> = [];
  let fallbackIdx = 1;
  for (const sh of workbookXml.matchAll(/<sheet\b[^>]*>/g)) {
    const nameM = /\bname="([^"]+)"/.exec(sh[0]);
    const ridM = /\br:id="([^"]+)"/.exec(sh[0]);
    const name = nameM ? decodeXmlEntities(nameM[1]) : `Sheet${fallbackIdx}`;
    const path = (ridM && relMap.get(ridM[1])) || `xl/worksheets/sheet${fallbackIdx}.xml`;
    sheetDefs.push({ name, path });
    fallbackIdx++;
  }

  const sheets: ParsedSheet[] = [];
  for (let sIdx = 0; sIdx < sheetDefs.length; sIdx++) {
    const def = sheetDefs[sIdx];
    if (
      sheetFilter !== undefined &&
      def.name.toLowerCase() !== sheetFilter.toLowerCase() &&
      String(sIdx) !== sheetFilter
    ) {
      continue;
    }
    const wsXml = entries.get(def.path)?.toString("utf8");
    if (!wsXml) continue;

    const rows: string[][] = [];
    for (const rowMatch of wsXml.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const rowArr: string[] = [];
      let nextCol = 0;
      for (const cellMatch of (rowMatch[1] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = cellMatch[1];
        const inner = cellMatch[2] ?? "";
        const refM = /\br="([A-Za-z]+)\d+"/.exec(attrs);
        const typeM = /\bt="([^"]+)"/.exec(attrs);
        const colIdx = refM ? colLettersToIndex(refM[1]) : nextCol;
        nextCol = colIdx + 1;

        let cellText = "";
        const cellType = typeM ? typeM[1] : "";
        if (cellType === "inlineStr") {
          for (const t of inner.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) {
            cellText += decodeXmlEntities(t[1] ?? "");
          }
        } else {
          const vM = /<v>([\s\S]*?)<\/v>/.exec(inner);
          if (vM) {
            const rawV = decodeXmlEntities(vM[1]);
            if (cellType === "s") {
              cellText = sharedStrings[Number.parseInt(rawV, 10)] ?? rawV;
            } else if (cellType === "b") {
              cellText = rawV === "1" ? "TRUE" : "FALSE";
            } else {
              cellText = rawV;
            }
          }
        }
        while (rowArr.length <= colIdx) rowArr.push("");
        rowArr[colIdx] = cellText;
      }
      if (rowArr.some((c) => c !== "")) {
        rows.push(rowArr);
      }
    }
    sheets.push({ name: def.name, rowCount: rows.length, rows });
  }

  const mdSections = sheets.map((s) => `## ${s.name}\n\n${rowsToMarkdownTable(s.rows) || "_(empty sheet)_"}`);
  return { sheets, markdown: mdSections.join("\n\n") };
}

export function createXlsxFromRows(rows: Array<Array<string | number | boolean | null>>, sheetName = "Sheet1"): Buffer {
  const xmlRows = rows
    .map((row, rIdx) => {
      const rNum = rIdx + 1;
      const cells = row
        .map((val, cIdx) => {
          if (val === null || val === undefined || val === "") return "";
          const ref = `${indexToColLetters(cIdx)}${rNum}`;
          if (typeof val === "number" && Number.isFinite(val)) {
            return `<c r="${ref}"><v>${val}</v></c>`;
          }
          if (typeof val === "boolean") {
            return `<c r="${ref}" t="b"><v>${val ? 1 : 0}</v></c>`;
          }
          return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(String(val))}</t></is></c>`;
        })
        .filter(Boolean)
        .join("");
      return `<row r="${rNum}">${cells}</row>`;
    })
    .join("\n    ");

  const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    ${xmlRows}
  </sheetData>
</worksheet>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="${escapeXml(sheetName)}" sheetId="1" r:id="rId1"/>
  </sheets>
</workbook>`;

  const wbRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>`;

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`;

  return buildZipArchive({
    "[Content_Types].xml": contentTypes,
    "_rels/.rels": rootRels,
    "xl/workbook.xml": workbookXml,
    "xl/_rels/workbook.xml.rels": wbRels,
    "xl/worksheets/sheet1.xml": sheetXml,
  });
}

// ---------- PPTX Reader ----------

export function parsePptxBuffer(buf: Buffer): { slideCount: number; slides: Array<{ slide: number; text: string }>; markdown: string } {
  const entries = readZipEntries(buf);
  const slideNames = Array.from(entries.keys())
    .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
    .sort((a, b) => {
      const na = Number(/\d+/.exec(a)?.[0] ?? 0);
      const nb = Number(/\d+/.exec(b)?.[0] ?? 0);
      return na - nb;
    });

  if (slideNames.length === 0) {
    throw new DeskError("INVALID_PPTX", "No ppt/slides/slide*.xml entries found in .pptx archive");
  }

  const slides: Array<{ slide: number; text: string }> = [];
  for (let i = 0; i < slideNames.length; i++) {
    const xml = entries.get(slideNames[i])!.toString("utf8");
    const paras: string[] = [];
    for (const p of xml.matchAll(/<a:p[\s>]([\s\S]*?)<\/a:p>/g)) {
      let line = "";
      for (const t of p[1].matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)) {
        line += decodeXmlEntities(t[1] ?? "");
      }
      if (line.trim()) paras.push(line.trim());
    }
    slides.push({ slide: i + 1, text: paras.join("\n") });
  }

  const markdown = slides.map((s) => `## Slide ${s.slide}\n\n${s.text || "_(empty slide)_"}`).join("\n\n");
  return { slideCount: slides.length, slides, markdown };
}

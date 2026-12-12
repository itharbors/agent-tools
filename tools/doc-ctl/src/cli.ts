import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname } from "node:path";
import { readStdin } from "../../../shared/lib/args.ts";
import { runToolCli } from "../../../shared/lib/cli-runner.ts";
import { DeskError } from "../../../shared/lib/output.ts";
import {
  createDocxFromMarkdown,
  createXlsxFromRows,
  parseDocxBuffer,
  parsePptxBuffer,
  parseXlsxBuffer,
  rowsToMarkdownTable,
} from "./ooxml.ts";
import { htmlToMarkdown, parseDelimitedText, parsePdfFile } from "./pdf-html-csv.ts";

const HELP = {
  name: "doc-ctl",
  description: "Zero-dependency local document reader & writer for AI agents: PDF, Word (.docx), Excel (.xlsx), PowerPoint (.pptx), CSV/TSV, and HTML",
  usage: "doc-ctl <read|info|write-docx|write-xlsx> [options] [--compact]",
  commands: [
    "read <file> [--sheet name|idx] [--max-length 50000]        Convert docx/xlsx/pptx/pdf/csv/tsv/html to Markdown & JSON",
    "info <file>                                                Inspect document type, size, and sheet/slide/page counts",
    "write-docx --out out.docx (--in file.md | --stdin | text)  Generate a valid Word .docx from Markdown",
    "write-xlsx --out out.xlsx (--in data.json|csv | --stdin)   Generate a valid Excel .xlsx from JSON rows or CSV",
  ],
};

function detectFormat(filePath: string, formatFlag?: string): string {
  if (formatFlag) return formatFlag.toLowerCase().replace(/^\./, "");
  return extname(filePath).toLowerCase().replace(/^\./, "");
}

function normalizeInputRows(raw: string): Array<Array<string | number | boolean | null>> {
  const trimmed = raw.trim();
  if (trimmed.startsWith("[")) {
    const parsed = JSON.parse(trimmed) as unknown[];
    if (parsed.length === 0) return [];
    if (Array.isArray(parsed[0])) {
      return parsed as Array<Array<string | number | boolean | null>>;
    }
    if (typeof parsed[0] === "object" && parsed[0] !== null) {
      const keys = Array.from(
        new Set(parsed.flatMap((item) => (item && typeof item === "object" ? Object.keys(item as object) : []))),
      );
      const out: Array<Array<string | number | boolean | null>> = [keys];
      for (const item of parsed as Array<Record<string, unknown>>) {
        out.push(keys.map((k) => (item[k] as string | number | boolean | null) ?? ""));
      }
      return out;
    }
  }
  return parseDelimitedText(raw, ",");
}

export async function main(argv: string[]): Promise<void> {
  await runToolCli(argv, async (args) => {
    const sub = args.positionals[0];
    if (!sub || sub === "help" || (args.bool("help") && args.positionals.length === 0)) {
      return HELP;
    }

    switch (sub) {
      case "read":
      case "info": {
        const filePath = args.str("in") ?? args.str("path") ?? args.positionals[1];
        if (!filePath || !existsSync(filePath)) {
          throw new DeskError("FILE_NOT_FOUND", `Document not found: ${filePath ?? "(missing path)"}`);
        }
        const buf = readFileSync(filePath);
        const bytes = statSync(filePath).size;
        const fmt = detectFormat(filePath, args.str("format"));
        const maxLen = args.int("max-length") ?? 50_000;
        const clip = (s: string) => (maxLen > 0 ? s.slice(0, maxLen) : s);

        if (fmt === "docx") {
          const res = parseDocxBuffer(buf);
          if (sub === "info") return { path: filePath, format: fmt, bytes, paragraphCount: res.paragraphCount, tableCount: res.tableCount };
          return { path: filePath, format: fmt, bytes, paragraphCount: res.paragraphCount, tableCount: res.tableCount, markdown: clip(res.markdown) };
        }

        if (fmt === "xlsx") {
          const res = parseXlsxBuffer(buf, args.str("sheet"));
          if (sub === "info") {
            return {
              path: filePath,
              format: fmt,
              bytes,
              sheetCount: res.sheets.length,
              sheets: res.sheets.map((s) => ({ name: s.name, rowCount: s.rowCount })),
            };
          }
          return { path: filePath, format: fmt, bytes, sheets: res.sheets, markdown: clip(res.markdown) };
        }

        if (fmt === "pptx") {
          const res = parsePptxBuffer(buf);
          if (sub === "info") return { path: filePath, format: fmt, bytes, slideCount: res.slideCount };
          return { path: filePath, format: fmt, bytes, slideCount: res.slideCount, slides: res.slides, markdown: clip(res.markdown) };
        }

        if (fmt === "pdf") {
          const res = await parsePdfFile(filePath, buf);
          if (sub === "info") return { path: filePath, format: fmt, bytes, pageEstimate: res.pageEstimate, backend: res.backend };
          return { path: filePath, format: fmt, bytes, pageEstimate: res.pageEstimate, backend: res.backend, markdown: clip(res.markdown) };
        }

        if (fmt === "csv" || fmt === "tsv") {
          const rows = parseDelimitedText(buf.toString("utf8"), fmt === "tsv" ? "\t" : ",");
          if (sub === "info") return { path: filePath, format: fmt, bytes, rowCount: rows.length, columnCount: rows[0]?.length ?? 0 };
          return { path: filePath, format: fmt, bytes, rowCount: rows.length, rows, markdown: clip(rowsToMarkdownTable(rows)) };
        }

        if (fmt === "html" || fmt === "htm") {
          const md = htmlToMarkdown(buf.toString("utf8"));
          if (sub === "info") return { path: filePath, format: "html", bytes, markdownLength: md.length };
          return { path: filePath, format: "html", bytes, markdown: clip(md) };
        }

        // Plain text / markdown fallback
        const txt = buf.toString("utf8");
        return { path: filePath, format: fmt || "txt", bytes, markdown: clip(txt) };
      }

      case "write-docx": {
        const outPath = args.str("out") ?? args.positionals[1];
        if (!outPath) throw new DeskError("INVALID_ARGS", "write-docx requires --out <file.docx>");
        const inFile = args.str("in");
        const md = inFile
          ? readFileSync(inFile, "utf8")
          : args.bool("stdin")
            ? await readStdin()
            : (args.str("text") ?? args.positionals.slice(args.str("out") ? 1 : 2).join(" "));
        const docxBuf = createDocxFromMarkdown(md);
        writeFileSync(outPath, docxBuf);
        return { path: outPath, format: "docx", bytes: docxBuf.length };
      }

      case "write-xlsx": {
        const outPath = args.str("out") ?? args.positionals[1];
        if (!outPath) throw new DeskError("INVALID_ARGS", "write-xlsx requires --out <file.xlsx>");
        const inFile = args.str("in");
        const raw = inFile ? readFileSync(inFile, "utf8") : args.bool("stdin") ? await readStdin() : (args.str("data") ?? "");
        if (!raw.trim()) throw new DeskError("INVALID_ARGS", "write-xlsx requires --in <json|csv> or --stdin");
        const rows = normalizeInputRows(raw);
        const sheetName = args.str("sheet") ?? "Sheet1";
        const xlsxBuf = createXlsxFromRows(rows, sheetName);
        writeFileSync(outPath, xlsxBuf);
        return { path: outPath, format: "xlsx", sheet: sheetName, rowCount: rows.length, bytes: xlsxBuf.length };
      }

      default:
        throw new DeskError("INVALID_ARGS", `Unknown doc-ctl subcommand: ${sub}. Run \`doc-ctl help\`.`);
    }
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main(process.argv.slice(2));
}

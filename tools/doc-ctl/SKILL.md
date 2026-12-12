---
name: doc-ctl
description: >-
  Zero-dependency local document reader and Office file generator via the doc-ctl CLI: read PDF, Word (.docx), Excel (.xlsx), PowerPoint (.pptx), CSV/TSV, and HTML into clean Markdown & JSON tables, and generate valid .docx and .xlsx files.
  Use this skill whenever the agent needs to inspect, extract tables/text from, or create Office documents and PDFs locally without installing heavy Python environments.
---

# doc-ctl — Zero-Dependency Office & PDF Document CLI

CLI: `doc-ctl` (or `./bin/doc-ctl` inside this skill directory).
Runs natively on Node.js (`node:zlib`) across **macOS, Windows, and Linux** with zero external npm dependencies.

## Commands

```bash
# Inspect document structure (sheet names, slide counts, page count)
doc-ctl info report.xlsx --compact
doc-ctl info slides.pptx --compact

# Read any document as clean GFM Markdown + structured JSON tables/slides
doc-ctl read spec.docx --compact
doc-ctl read budget.xlsx --sheet "Q4" --compact
doc-ctl read deck.pptx --compact
doc-ctl read paper.pdf --max-length 30000 --compact
doc-ctl read table.csv --compact

# Generate a Word (.docx) document from Markdown
cat << 'EOF' | doc-ctl write-docx --out summary.docx --stdin
# Weekly Report
- Shipped v0.4.0 across macOS, Linux, and Windows
- Added zero-dependency Office document tools
EOF

# Generate an Excel (.xlsx) workbook from JSON array-of-objects, array-of-arrays, or CSV
printf '[{"Name":"Alice","Score":98},{"Name":"Bob","Score":92}]' | doc-ctl write-xlsx --out scores.xlsx --sheet "Results" --stdin
```

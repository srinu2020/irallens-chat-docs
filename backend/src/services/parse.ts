// Parses uploaded files into per-page text for chunking + citations.
// PDF: pdfjs (+ OCR for empty pages). CSV / DOCX: text extract with synthetic pages.
import fs from "fs";
import os from "os";
import path from "path";
import mammoth from "mammoth";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.js";
import { ragConfig } from "../config/rag";
import { ocrPdfPage, ocrToolsAvailable } from "./ocr";
import { UploadKind } from "./filetype";

(pdfjsLib as any).GlobalWorkerOptions.workerSrc = false;

export interface ParsedPage {
  page: number;
  text: string;
  looksEmpty: boolean;
  usedOcr: boolean;
}

export interface ParsedDocument {
  pages: ParsedPage[];
  pageCount: number;
  scannedPageWarning: number;
}

function extractPageText(items: any[]): string {
  // Group by rounded y, sort by x within row — preserves simple table columns.
  const rows = new Map<number, { x: number; str: string }[]>();
  for (const item of items) {
    const y = Math.round(item.transform[5] / 3) * 3;
    const x = item.transform[4];
    if (!rows.has(y)) rows.set(y, []);
    rows.get(y)!.push({ x, str: item.str });
  }

  // Also detect large x-gaps as column separators (table-ish).
  const sortedYs = Array.from(rows.keys()).sort((a, b) => b - a);
  const lines: string[] = [];
  for (const y of sortedYs) {
    const rowItems = rows.get(y)!.sort((a, b) => a.x - b.x);
    let line = "";
    let prevX: number | null = null;
    for (const r of rowItems) {
      if (prevX != null && r.x - prevX > 40) line += " | ";
      else if (line && !line.endsWith(" ")) line += " ";
      line += r.str;
      prevX = r.x + (r.str.length * 4); // rough advance
    }
    line = line.replace(/\s+/g, " ").replace(/\s*\|\s*/g, " | ").trim();
    if (line) lines.push(line);
  }
  return lines.join("\n");
}

export async function parsePdf(buffer: Buffer): Promise<ParsedDocument> {
  const tmpPdf = path.join(os.tmpdir(), `docchat-parse-${Date.now()}-${Math.random().toString(16).slice(2)}.pdf`);
  fs.writeFileSync(tmpPdf, buffer);

  try {
    const loadingTask = (pdfjsLib as any).getDocument({ data: new Uint8Array(buffer) });
    const doc = await loadingTask.promise;
    const pages: ParsedPage[] = [];
    let scannedPageWarning = 0;
    const canOcr = ragConfig.enableOcr && ocrToolsAvailable();

    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      let text = extractPageText(content.items as any[]);
      let looksEmpty = text.trim().length < ragConfig.emptyPageChars;
      let usedOcr = false;

      if (looksEmpty && canOcr) {
        const ocrText = await ocrPdfPage(tmpPdf, i);
        if (ocrText.length >= ragConfig.emptyPageChars) {
          text = ocrText;
          usedOcr = true;
          looksEmpty = false;
        }
      }

      if (looksEmpty || usedOcr) scannedPageWarning++;
      pages.push({ page: i, text, looksEmpty, usedOcr });
    }

    return { pages, pageCount: doc.numPages, scannedPageWarning };
  } finally {
    try {
      fs.unlinkSync(tmpPdf);
    } catch {
      // ignore
    }
  }
}

/** Split a CSV into RFC4180-ish rows (handles quoted commas / newlines). */
function splitCsvRows(text: string): string[] {
  const rows: string[] = [];
  let row = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') {
        row += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
        row += ch;
      }
      continue;
    }
    if ((ch === "\n" || ch === "\r") && !inQuotes) {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      if (row.trim()) rows.push(row);
      row = "";
      continue;
    }
    row += ch;
  }
  if (row.trim()) rows.push(row);
  return rows;
}

function csvRowToCells(row: string): string[] {
  const cells: string[] = [];
  let cell = "";
  let inQuotes = false;
  for (let i = 0; i < row.length; i++) {
    const ch = row[i];
    if (ch === '"') {
      if (inQuotes && row[i + 1] === '"') {
        cell += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (ch === "," && !inQuotes) {
      cells.push(cell.trim());
      cell = "";
      continue;
    }
    cell += ch;
  }
  cells.push(cell.trim());
  return cells;
}

export function parseCsv(buffer: Buffer): ParsedDocument {
  const text = buffer.toString("utf8").replace(/^\uFEFF/, "");
  const rows = splitCsvRows(text);
  if (rows.length === 0) {
    return {
      pages: [{ page: 1, text: "", looksEmpty: true, usedOcr: false }],
      pageCount: 1,
      scannedPageWarning: 1,
    };
  }

  const header = csvRowToCells(rows[0]).join(" | ");
  const dataRows = rows.slice(1);
  const ROWS_PER_PAGE = 40;
  const pages: ParsedPage[] = [];

  if (dataRows.length === 0) {
    pages.push({ page: 1, text: header, looksEmpty: false, usedOcr: false });
  } else {
    for (let i = 0; i < dataRows.length; i += ROWS_PER_PAGE) {
      const slice = dataRows.slice(i, i + ROWS_PER_PAGE);
      const body = slice.map((r) => csvRowToCells(r).join(" | ")).join("\n");
      const pageText = `CSV columns: ${header}\n${body}`;
      pages.push({
        page: pages.length + 1,
        text: pageText,
        looksEmpty: false,
        usedOcr: false,
      });
    }
  }

  return { pages, pageCount: pages.length, scannedPageWarning: 0 };
}

export async function parseDocx(buffer: Buffer): Promise<ParsedDocument> {
  const result = await mammoth.extractRawText({ buffer });
  const text = (result.value || "").replace(/\r\n/g, "\n").trim();
  if (!text) {
    return {
      pages: [{ page: 1, text: "", looksEmpty: true, usedOcr: false }],
      pageCount: 1,
      scannedPageWarning: 1,
    };
  }

  // Synthetic pages ~3k chars so citations stay useful for long Word docs.
  const PAGE_CHARS = 3000;
  const pages: ParsedPage[] = [];
  for (let i = 0; i < text.length; i += PAGE_CHARS) {
    const slice = text.slice(i, i + PAGE_CHARS).trim();
    if (!slice) continue;
    pages.push({ page: pages.length + 1, text: slice, looksEmpty: false, usedOcr: false });
  }

  return {
    pages: pages.length ? pages : [{ page: 1, text, looksEmpty: false, usedOcr: false }],
    pageCount: Math.max(pages.length, 1),
    scannedPageWarning: 0,
  };
}

export async function parseUpload(buffer: Buffer, kind: UploadKind): Promise<ParsedDocument> {
  switch (kind) {
    case "pdf":
      return parsePdf(buffer);
    case "csv":
      return parseCsv(buffer);
    case "docx":
      return parseDocx(buffer);
  }
}

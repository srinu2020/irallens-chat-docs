// Parses a PDF into per-page text.
// 1) pdfjs positional extraction (tables as row/column aligned lines)
// 2) OCR fallback for near-empty pages (scanned images) via poppler + tesseract
import fs from "fs";
import os from "os";
import path from "path";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.js";
import { ragConfig } from "../config/rag";
import { ocrPdfPage, ocrToolsAvailable } from "./ocr";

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

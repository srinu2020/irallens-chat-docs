// Parses a PDF into per-page text, with a lightweight heuristic to reconstruct
// simple tables from positional text runs (pdfjs gives us x/y per text item).
// This is NOT a full table-structure model — complex merged-cell tables will
// come out as roughly-aligned rows rather than a true grid. See README "Risks".
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.js";

// Text extraction only — no worker / canvas needed in Node.
(pdfjsLib as any).GlobalWorkerOptions.workerSrc = false;

export interface ParsedPage {
  page: number;
  text: string;
  looksEmpty: boolean; // heuristic flag: likely a scanned image page with no real text layer
}

export interface ParsedDocument {
  pages: ParsedPage[];
  pageCount: number;
  scannedPageWarning: number;
}

export async function parsePdf(buffer: Buffer): Promise<ParsedDocument> {
  const loadingTask = (pdfjsLib as any).getDocument({ data: new Uint8Array(buffer) });
  const doc = await loadingTask.promise;
  const pages: ParsedPage[] = [];
  let scannedPageWarning = 0;

  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();

    // Group text items into rows by rounded y-position, then sort within a row by x,
    // so columns of a simple table line up left-to-right, row-by-row.
    const rows = new Map<number, { x: number; str: string }[]>();
    for (const item of content.items as any[]) {
      const y = Math.round(item.transform[5] / 3) * 3; // bucket to reduce float jitter
      const x = item.transform[4];
      if (!rows.has(y)) rows.set(y, []);
      rows.get(y)!.push({ x, str: item.str });
    }
    const sortedYs = Array.from(rows.keys()).sort((a, b) => b - a); // top to bottom
    const lines: string[] = [];
    for (const y of sortedYs) {
      const rowItems = rows.get(y)!.sort((a, b) => a.x - b.x);
      const line = rowItems.map((r) => r.str).join(" ").replace(/\s+/g, " ").trim();
      if (line) lines.push(line);
    }
    const text = lines.join("\n");
    const looksEmpty = text.trim().length < 10;
    if (looksEmpty) scannedPageWarning++;
    pages.push({ page: i, text, looksEmpty });
  }

  return { pages, pageCount: doc.numPages, scannedPageWarning };
}

import { execFile } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { promisify } from "util";
import { ragConfig } from "../config/rag";

const execFileAsync = promisify(execFile);

/**
 * OCR a single PDF page via poppler (pdftoppm) + tesseract.
 * Returns empty string if tools are missing or OCR fails.
 */
export async function ocrPdfPage(pdfPath: string, pageNum: number): Promise<string> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "docchat-ocr-"));
  try {
    const prefix = path.join(tmp, "page");
    await execFileAsync("pdftoppm", [
      "-png",
      "-r",
      String(ragConfig.ocrDpi),
      "-f",
      String(pageNum),
      "-l",
      String(pageNum),
      pdfPath,
      prefix,
    ]);
    const png = fs.readdirSync(tmp).find((f) => f.endsWith(".png"));
    if (!png) return "";

    const { stdout } = await execFileAsync("tesseract", [path.join(tmp, png), "stdout", "-l", "eng"], {
      maxBuffer: 10 * 1024 * 1024,
    });
    return String(stdout || "").trim();
  } catch (err) {
    console.warn(`OCR failed for page ${pageNum}:`, (err as Error).message);
    return "";
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

export function ocrToolsAvailable(): boolean {
  try {
    // sync existence check via which — best-effort
    const { execFileSync } = require("child_process") as typeof import("child_process");
    execFileSync("pdftoppm", ["-v"], { stdio: "ignore" });
    execFileSync("tesseract", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

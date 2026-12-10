/**
 * Eval retrieval + refuse quality against a running backend.
 *
 * Usage (with compose up):
 *   cd backend && npm run eval
 *
 * Optional env:
 *   EVAL_API_URL=http://localhost:4000
 *   EVAL_EMAIL / EVAL_PASSWORD — reuse a user; otherwise creates a fresh one
 *
 * Tune RAG_* / ENABLE_OCR in .env, rebuild/restart, re-run this script.
 * Fine-tune only after you've logged corrected (question, chunks, answer) pairs
 * via thumbs-down + answer_logs — not before retrieval is solid.
 */
import fs from "fs";
import path from "path";
import dotenv from "dotenv";

dotenv.config({ path: path.join(__dirname, "../../../.env") });

const API = process.env.EVAL_API_URL || process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";

type Case = {
  name: string;
  question: string;
  expectRefuse?: boolean;
  expectSnippetIncludes?: string[];
};

const CASES: Case[] = [
  {
    name: "skills-python",
    question: "What programming languages does Alice know?",
    expectSnippetIncludes: ["Python"],
  },
  {
    name: "company-acme",
    question: "Where did Alice work?",
    expectSnippetIncludes: ["Acme"],
  },
  {
    name: "years-experience",
    question: "How many years of Python experience does Alice have?",
    expectSnippetIncludes: ["5 years", "Python"],
  },
  {
    name: "refuse-unrelated",
    question: "What is the capital of Mars and the recipe for lasagna?",
    expectRefuse: true,
  },
];

function cookieHeader(res: Response): string {
  // Node 18+ fetch may expose getSetCookie; fall back to set-cookie.
  const anyHeaders = res.headers as Headers & { getSetCookie?: () => string[] };
  const list =
    typeof anyHeaders.getSetCookie === "function"
      ? anyHeaders.getSetCookie()
      : [res.headers.get("set-cookie") || ""].filter(Boolean);
  return list.map((c) => c.split(";")[0]).join("; ");
}

async function json(res: Response) {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as any).error || `HTTP ${res.status}`);
  return data as any;
}

/** Minimal 1-page PDF with known text (Helvetica). */
function buildFixturePdf(): Buffer {
  const text = "Alice has 5 years of Python experience at Acme Corp.";
  const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
  const objects = [
    "1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj\n",
    "2 0 obj<< /Type /Pages /Kids [3 0 R] /Count 1 >>endobj\n",
    "3 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>endobj\n",
    `4 0 obj<< /Length ${stream.length} >>stream\n${stream}\nendstream\nendobj\n`,
    "5 0 obj<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>endobj\n",
  ];
  let body = "%PDF-1.4\n";
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(body, "utf8"));
    body += obj;
  }
  const xrefStart = Buffer.byteLength(body, "utf8");
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    xref += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  body += xref;
  body += `trailer<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from(body, "utf8");
}

async function main() {
  const email =
    process.env.EVAL_EMAIL || `eval-${Date.now()}@docchat.local`;
  const password = process.env.EVAL_PASSWORD || "eval-pass-12345";

  console.log(`Eval against ${API}`);
  console.log(
    `RAG_TOP_K=${process.env.RAG_TOP_K || "(default)"} ` +
      `RAG_MAX_DISTANCE=${process.env.RAG_MAX_DISTANCE || "(default)"} ` +
      `RAG_CHUNK_SIZE=${process.env.RAG_CHUNK_SIZE || "(default)"}`
  );

  // Auth
  let cookie = "";
  const signup = await fetch(`${API}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (signup.ok) {
    cookie = cookieHeader(signup);
  } else {
    const login = await fetch(`${API}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    await json(login);
    cookie = cookieHeader(login);
  }
  if (!cookie) throw new Error("No auth cookie — is the backend running?");

  // Upload fixture
  const pdf = buildFixturePdf();
  const fixturePath = path.join(__dirname, "fixtures");
  fs.mkdirSync(fixturePath, { recursive: true });
  const pdfFile = path.join(fixturePath, "alice-resume.pdf");
  fs.writeFileSync(pdfFile, pdf);

  const form = new FormData();
  form.append("file", new Blob([pdf], { type: "application/pdf" }), "alice-resume.pdf");
  const upload = await fetch(`${API}/api/documents/upload`, {
    method: "POST",
    headers: { Cookie: cookie },
    body: form,
  });
  const uploaded = await json(upload);
  const doc = uploaded.document || uploaded;
  console.log(
    `Uploaded alice-resume.pdf (pages=${doc.pageCount}, scannedWarn=${doc.scannedPageWarning ?? 0})`
  );

  let passed = 0;
  let failed = 0;

  for (const c of CASES) {
    const res = await fetch(`${API}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ question: c.question }),
    });
    const data = await json(res);
    const answer = String(data.answer || "");
    const citations: { snippet?: string; filename?: string }[] = data.citations || [];
    const blob = (citations.map((x) => x.snippet || "").join(" ") + " " + answer).toLowerCase();
    const refused =
      citations.length === 0 ||
      /couldn'?t find|do not contain|no relevant/i.test(answer);

    let ok = true;
    const reasons: string[] = [];

    if (c.expectRefuse) {
      if (!refused) {
        ok = false;
        reasons.push("expected refuse, got an answer with citations");
      }
    } else {
      if (refused) {
        ok = false;
        reasons.push("unexpected refuse");
      }
      for (const needle of c.expectSnippetIncludes || []) {
        if (!blob.includes(needle.toLowerCase())) {
          ok = false;
          reasons.push(`missing "${needle}" in answer/citations`);
        }
      }
    }

    if (ok) {
      passed++;
      console.log(`PASS  ${c.name}`);
    } else {
      failed++;
      console.log(`FAIL  ${c.name}: ${reasons.join("; ")}`);
      console.log(`      answer: ${answer.slice(0, 160).replace(/\n/g, " ")}`);
      console.log(`      citations: ${citations.length}`);
    }
  }

  console.log(`\n${passed}/${passed + failed} passed`);
  if (failed > 0) {
    console.log(
      "Tune RAG_MAX_DISTANCE / RAG_TOP_K / RAG_CHUNK_* then re-run. " +
        "Inspect answer_logs for thumbs-down rows before considering fine-tuning."
    );
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

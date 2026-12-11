"use client";
import { useState } from "react";

export interface Citation {
  filename: string;
  page: number | null;
  snippet: string;
}

type Group = {
  filename: string;
  pages: number[];
  snippets: { page: number | null; snippet: string }[];
};

function groupCitations(citations: Citation[]): Group[] {
  const map = new Map<string, Group>();
  for (const c of citations) {
    let g = map.get(c.filename);
    if (!g) {
      g = { filename: c.filename, pages: [], snippets: [] };
      map.set(c.filename, g);
    }
    if (c.page != null && !g.pages.includes(c.page)) g.pages.push(c.page);
    g.snippets.push({ page: c.page, snippet: c.snippet });
  }
  for (const g of map.values()) g.pages.sort((a, b) => a - b);
  return Array.from(map.values());
}

function formatPages(pages: number[]): string {
  if (pages.length === 0) return "";
  return pages.map((p) => `p.${p}`).join(", ");
}

const PREVIEW = 2;

export function SourceList({ citations }: { citations: Citation[] }) {
  const groups = groupCitations(citations);
  const [open, setOpen] = useState<Record<string, boolean>>({});

  if (groups.length === 0) return null;

  return (
    <div className="mt-4 space-y-2 border-t border-ink-200 pt-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-ink-400">Sources</p>
      {groups.map((g) => {
        const expanded = open[g.filename] ?? false;
        const shown = expanded ? g.snippets : g.snippets.slice(0, PREVIEW);
        const hidden = g.snippets.length - shown.length;
        return (
          <div
            key={g.filename}
            className="rounded-xl border border-ink-200 bg-white/80 px-3 py-2 text-xs text-ink-600"
          >
            <div className="font-semibold text-ink-800">{g.filename}</div>
            {g.pages.length > 0 && (
              <p className="mt-0.5 text-[11px] text-ink-400">{formatPages(g.pages)}</p>
            )}
            <ul className="mt-2 space-y-2">
              {shown.map((s, i) => (
                <li key={i} className="text-ink-500">
                  {s.page != null && (
                    <span className="font-medium text-ink-600">p.{s.page} · </span>
                  )}
                  <span className="line-clamp-2">“{s.snippet}”</span>
                </li>
              ))}
            </ul>
            {g.snippets.length > PREVIEW && (
              <button
                type="button"
                onClick={() => setOpen((o) => ({ ...o, [g.filename]: !expanded }))}
                className="mt-2 text-[11px] font-medium text-accent hover:underline"
              >
                {expanded
                  ? "Show less"
                  : `Show ${hidden} more snippet${hidden === 1 ? "" : "s"}`}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

"use client";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

export type ToastKind = "info" | "success" | "error" | "warning";

type ToastItem = {
  id: number;
  kind: ToastKind;
  title: string;
  detail?: string;
};

type ToastApi = {
  push: (kind: ToastKind, title: string, detail?: string) => void;
  info: (title: string, detail?: string) => void;
  success: (title: string, detail?: string) => void;
  error: (title: string, detail?: string) => void;
  warning: (title: string, detail?: string) => void;
};

const ToastContext = createContext<ToastApi | null>(null);

const KIND_STYLES: Record<ToastKind, string> = {
  info: "border-ink-200 bg-white text-ink-800",
  success: "border-accent/30 bg-accent-soft text-ink-900",
  error: "border-red-200 bg-red-50 text-red-900",
  warning: "border-amber-200 bg-amber-50 text-amber-950",
};

const KIND_DOT: Record<ToastKind, string> = {
  info: "bg-ink-400",
  success: "bg-accent",
  error: "bg-red-500",
  warning: "bg-amber-500",
};

let nextId = 1;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: number) => {
    setItems((list) => list.filter((t) => t.id !== id));
  }, []);

  const push = useCallback((kind: ToastKind, title: string, detail?: string) => {
    const id = nextId++;
    setItems((list) => [...list.slice(-4), { id, kind, title, detail }]);
    window.setTimeout(() => dismiss(id), kind === "error" ? 7000 : 4500);
  }, [dismiss]);

  const api = useMemo<ToastApi>(
    () => ({
      push,
      info: (t, d) => push("info", t, d),
      success: (t, d) => push("success", t, d),
      error: (t, d) => push("error", t, d),
      warning: (t, d) => push("warning", t, d),
    }),
    [push]
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        className="pointer-events-none fixed left-1/2 top-4 z-[100] flex w-[min(22rem,calc(100vw-2rem))] -translate-x-1/2 flex-col items-stretch gap-2"
        aria-live="polite"
      >
        {items.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto animate-fade-down rounded-2xl border px-3.5 py-3 shadow-composer ${KIND_STYLES[t.kind]}`}
            role="status"
          >
            <div className="flex items-start gap-2.5">
              <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${KIND_DOT[t.kind]}`} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold leading-snug">{t.title}</p>
                {t.detail && (
                  <p className="mt-0.5 text-xs leading-relaxed opacity-80">{t.detail}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => dismiss(t.id)}
                className="shrink-0 rounded-lg px-1.5 py-0.5 text-xs opacity-50 transition hover:opacity-100"
                aria-label="Dismiss"
              >
                ✕
              </button>
            </div>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    // Safe no-op if used outside provider (shouldn't happen).
    return {
      push: () => {},
      info: () => {},
      success: () => {},
      error: () => {},
      warning: () => {},
    };
  }
  return ctx;
}

/** Optional: show a toast when the API might be waking from Render sleep. */
export function useColdStartHint() {
  const toast = useToast();
  useEffect(() => {
    const key = "docchat-cold-hint";
    if (typeof sessionStorage === "undefined") return;
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, "1");
    toast.info(
      "First load may be slow",
      "The API runs on Render free tier and can take 30–60s to wake after idle."
    );
  }, [toast]);
}

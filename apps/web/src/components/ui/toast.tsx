import { CheckCircleIcon, WarningCircleIcon } from "@phosphor-icons/react";
import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from "react";
import { cn } from "@/lib/utils.ts";

type Tone = "success" | "danger";
interface Toast {
  id: number;
  tone: Tone;
  text: string;
}

const ToastContext = createContext<{ show: (text: string, tone?: Tone) => void } | null>(null);
let nextId = 1;

/** Short confirmations ("Marked printed") and failures; clears itself after a few seconds. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const show = useCallback((text: string, tone: Tone = "success") => {
    const id = nextId++;
    setToasts((all) => [...all.slice(-2), { id, tone, text }]);
    setTimeout(() => setToasts((all) => all.filter((x) => x.id !== id)), tone === "danger" ? 7000 : 3500);
  }, []);
  const value = useMemo(() => ({ show }), [show]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        role="status"
        aria-live="polite"
        className="no-print pointer-events-none fixed inset-x-0 bottom-[calc(84px+env(safe-area-inset-bottom))] z-[70] flex flex-col items-center gap-2 px-4 md:bottom-6"
      >
        {toasts.map((x) => (
          <div
            key={x.id}
            className={cn(
              "pointer-events-auto flex max-w-md items-center gap-2.5 rounded-xl px-4 py-3 text-[15px] font-semibold text-white shadow-[0_8px_24px_rgba(0,0,0,0.2)]",
              x.tone === "success" ? "bg-ink" : "bg-danger-strong",
            )}
          >
            {x.tone === "success" ? (
              <CheckCircleIcon weight="fill" className="size-5 shrink-0 text-success" />
            ) : (
              <WarningCircleIcon weight="fill" className="size-5 shrink-0" />
            )}
            {x.text}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast outside ToastProvider");
  return ctx;
}

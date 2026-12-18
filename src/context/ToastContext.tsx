import React, { createContext, useCallback, useContext, useState } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

export type ToastKind = 'success' | 'info' | 'error';

interface ToastItem {
  id: string;
  message: string;
  kind: ToastKind;
}

interface ToastContextValue {
  showToast: (message: string, kind?: ToastKind) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    (message: string, kind: ToastKind = 'success') => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, message, kind }]);
      setTimeout(() => dismiss(id), 3200);
    },
    [dismiss]
  );

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      {/* Toast stack */}
      <div
        aria-live="polite"
        className="pointer-events-none fixed right-4 top-20 z-[80] flex max-w-sm flex-col gap-2"
      >
        {toasts.map((item) => (
          <div
            key={item.id}
            className={`pointer-events-auto flex items-center gap-2.5 rounded-2xl border px-3.5 py-2.5 text-xs font-medium shadow-2xl backdrop-blur-xl transition-all duration-200 ${
              item.kind === 'error'
                ? 'border-rose-500/40 bg-[#181014]/95 text-rose-100'
                : item.kind === 'success'
                ? 'border-[#B9FF38]/35 bg-[#111310]/95 text-white'
                : 'border-white/15 bg-[#121216]/95 text-zinc-100'
            }`}
          >
            {item.kind === 'success' && (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#B9FF38]" />
            )}
            {item.kind === 'error' && (
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
            )}
            {item.kind === 'info' && <Info className="h-4 w-4 shrink-0 text-zinc-300" />}
            <span className="leading-snug">{item.message}</span>
            <button
              type="button"
              onClick={() => dismiss(item.id)}
              aria-label="Dismiss notification"
              className="ml-1 text-zinc-500 hover:text-white cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
};

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within ToastProvider');
  return ctx;
}

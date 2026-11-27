import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { strings } from "../strings";
import { errorText } from "./SaveForm";

type Undo = () => void | Promise<void>;
export type ToastAction = { label: string; run: () => void };
type ToastApi = { show(text: string, undo?: Undo, action?: ToastAction): void };

const Ctx = createContext<ToastApi>({ show: () => {} });
export const useToast = () => useContext(Ctx);

const SHOW_MS = 6000;

/** One toast at a time, above the router so Undo survives navigation (UI design §5). */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ id: number; text: string; undo?: Undo; action?: ToastAction } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const seq = useRef(0);

  const show = useCallback((text: string, undo?: Undo, action?: ToastAction) => {
    clearTimeout(timer.current);
    setToast({ id: ++seq.current, text, undo, action });
    timer.current = setTimeout(() => setToast(null), SHOW_MS);
    try {
      navigator.vibrate?.(12);
    } catch {
      // not supported
    }
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  const api = useMemo(() => ({ show }), [show]);

  const runUndo = () => {
    const undo = toast?.undo;
    clearTimeout(timer.current);
    setToast(null);
    // A failed undo says so instead of failing silently.
    Promise.resolve(undo?.()).catch((err: unknown) => show(strings.toast.undoFailed(errorText(err))));
  };

  const runAction = () => {
    const action = toast?.action;
    clearTimeout(timer.current);
    setToast(null);
    action?.run();
  };

  const undoButton = toast?.undo && (
    <button type="button" onClick={runUndo}>
      {strings.actions.undo}
    </button>
  );

  return (
    <Ctx.Provider value={api}>
      {children}
      <div
        className={`toast${toast ? " toast-on" : ""}${toast?.action ? " toast-two" : ""}`}
        role="status"
        aria-live="polite"
      >
        {toast && (
          <>
            {/* Two buttons leave a phone too little room for one line: the text gets a line, the buttons the next. */}
            <span className={toast.action ? undefined : "ellipsis"}>{toast.text}</span>
            {toast.action ? (
              <div className="toast-actions">
                {undoButton}
                <button type="button" onClick={runAction}>
                  {toast.action.label}
                </button>
              </div>
            ) : (
              undoButton
            )}
          </>
        )}
      </div>
    </Ctx.Provider>
  );
}

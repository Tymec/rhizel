import { createContext, type ReactNode, useCallback, useContext, useState } from "react";
import type { Scope } from "../../api/careQueries";
import { type UsageLog, UsageSheet } from "./UsageSheet";

type Open = { log: UsageLog; scope: Scope; place: string; when?: string };
const Ctx = createContext<(o: Open) => void>(() => {
  if (import.meta.env.DEV) console.warn("useOpenUsage was used outside a UsageProvider; nothing opens.");
});

/**
 * Opens "What you used" from anywhere, e.g. a toast whose page has gone (the toast outlives it). Lives in the
 * router's layout, so the sheet keeps its links working.
 */
export function UsageProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<(Open & { n: number }) | null>(null);
  const show = useCallback((o: Open) => setOpen((prev) => ({ ...o, n: (prev?.n ?? 0) + 1 })), []);
  return (
    <Ctx.Provider value={show}>
      {children}
      {open && (
        <UsageSheet
          key={open.n}
          log={open.log}
          scope={open.scope}
          place={open.place}
          when={open.when}
          onClose={() => setOpen(null)}
        />
      )}
    </Ctx.Provider>
  );
}

export const useOpenUsage = () => useContext(Ctx);

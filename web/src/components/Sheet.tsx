import { type ReactNode, useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";

type Props = { open: boolean; title: string; sub?: ReactNode; onClose: () => void; children: ReactNode; closeLabel?: string };

/** Bottom sheet for logging (UI design §5). Escape or a scrim tap closes it; focus returns to the opener. */
export function Sheet({ open, title, sub, onClose, children, closeLabel = "Cancel" }: Props) {
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (!open) return;
    opener.current = document.activeElement as HTMLElement | null;
    const first = panel.current?.querySelector<HTMLElement>("input, textarea, select, [data-autofocus]") ?? panel.current;
    first?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close.current();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      opener.current?.focus?.();
    };
  }, [open]);

  if (!open) return null;
  return createPortal(
    <div className="sheet-layer">
      <div className="sheet-scrim" onClick={onClose} />
      <div ref={panel} className="sheet" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <div className="sheet-grab" aria-hidden="true" />
        <div className="sheet-head">
          <div>
            <h2 id={titleId} className="sheet-title">
              {title}
            </h2>
            {sub && <div className="sheet-sub">{sub}</div>}
          </div>
          <button type="button" className="link-button" onClick={onClose}>
            {closeLabel}
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

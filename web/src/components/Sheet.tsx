import { type ReactNode, useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { strings } from "../strings";
import { useWide } from "../useWide";
import { Icon } from "./icons";

/** Open sheets, oldest first. */
const stack: symbol[] = [];

type Props = {
  open: boolean;
  title: string;
  sub?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  closeLabel?: string;
  /** Wide screens: 560 px dialog (normal) or 860 px (wide). */
  size?: "normal" | "wide";
  /** Actions under the body; on wide screens a right-aligned row above a hairline. */
  footer?: ReactNode;
  /** An icon beside the title. */
  lead?: ReactNode;
};

/**
 * Bottom sheet on the phone, centred dialog on wide screens (UI design §5, §11.1). Both are the same
 * element tree, so resizing across the breakpoint keeps whatever was typed.
 * Escape or a scrim tap closes it; focus returns to the opener.
 */
export function Sheet({
  open,
  title,
  sub,
  onClose,
  children,
  closeLabel = "Cancel",
  size = "normal",
  footer,
  lead,
}: Props) {
  const wide = useWide();
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (!open) return;
    opener.current = document.activeElement as HTMLElement | null;
    // A field marked data-autofocus wins; else the first field.
    const first =
      panel.current?.querySelector<HTMLElement>("[data-autofocus]") ??
      panel.current?.querySelector<HTMLElement>("input, textarea, select") ??
      panel.current;
    first?.focus();
    const me = Symbol("sheet");
    stack.push(me);
    // Only the top sheet answers Escape, so closing a dialog opened over another keeps the one below.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && stack.at(-1) === me) close.current();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      stack.splice(stack.indexOf(me), 1);
      document.removeEventListener("keydown", onKey);
      const back = opener.current;
      if (back?.isConnected) back.focus();
      else {
        // The opener went away (e.g. the layout switched at 900 px): land on the page heading, not on <body>.
        const heading = document.querySelector<HTMLElement>("main h1, h1");
        if (heading) {
          if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
          heading.focus();
        }
      }
    };
  }, [open]);

  if (!open) return null;
  const heading = (
    <div>
      <h2 id={titleId} className="sheet-title">
        {title}
      </h2>
      {sub && <div className="sheet-sub">{sub}</div>}
    </div>
  );
  const cls = ["sheet", wide && "dialog", wide && size === "wide" && "dialog-wide"].filter(Boolean).join(" ");
  return createPortal(
    <div className={wide ? "sheet-layer sheet-layer-wide" : "sheet-layer"}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the backdrop is a mouse shortcut; Escape and the close button cover keyboards */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: as above */}
      <div className="sheet-scrim" onClick={onClose} />
      <div ref={panel} className={cls} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <div className="sheet-grab" aria-hidden="true" />
        <div className="sheet-head">
          {lead ? (
            <div className="sheet-head-main">
              {lead}
              {heading}
            </div>
          ) : (
            heading
          )}
          <button
            type="button"
            className={wide ? "icon-button sheet-close" : "link-button"}
            onClick={onClose}
            aria-label={wide ? strings.actions.close : undefined}
          >
            {wide ? <Icon name="close" size={18} /> : closeLabel}
          </button>
        </div>
        {children}
        {footer && <div className="sheet-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

import { createContext, type ReactNode, type RefObject, useContext, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { strings } from "../strings";
import { useWide } from "../useWide";
import { Icon } from "./icons";

/** Open sheets, oldest first. */
const stack: symbol[] = [];

const SheetFooterCtx = createContext<HTMLDivElement | null>(null);
const SheetOwnerCtx = createContext<symbol | null>(null);

type Companion = { owner: symbol; ref: RefObject<HTMLElement | null>; onClose: () => void };
let companion: Companion | null = null;

/**
 * Registers a side-by-side companion pane (e.g. a receipt next to the purchase dialog) with the enclosing
 * sheet so Tab trapping includes it and Escape closes the companion before the sheet itself.
 */
export function useSheetCompanion(ref: RefObject<HTMLElement | null>, onClose: () => void, active: boolean) {
  const ownerCtx = useContext(SheetOwnerCtx);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!active) return;
    const owner = ownerCtx ?? stack.at(-1);
    if (!owner) return;
    const entry: Companion = { owner, ref, onClose: () => closeRef.current() };
    companion = entry;
    return () => {
      if (companion === entry) companion = null;
    };
  }, [active, ownerCtx, ref]);
}

/** Portals action buttons into the enclosing Sheet's pinned full-bleed footer without remounting the Sheet. */
export function SheetFooter({ children }: { children: ReactNode }) {
  const target = useContext(SheetFooterCtx);
  return target ? createPortal(children, target) : null;
}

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
  /** A way back to the step before, above the title. */
  back?: ReactNode;
  /**
   * For a sheet that picks something: Done applies it (top right on the phone, in the footer on wide screens)
   * and closing any other way cancels.
   */
  onDone?: () => void;
  /** An extra class on the dialog, for a sheet with its own look (the camera's full picture). */
  className?: string;
};

const FOCUSABLE =
  'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

/**
 * Bottom sheet on the phone, centred dialog on wide screens (UI design §5, §11.1). Both are the same
 * element tree, so resizing across the breakpoint keeps whatever was typed.
 * Escape or a scrim tap closes it; focus stays trapped while open and returns to the opener.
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
  back,
  onDone,
  className,
}: Props) {
  const wide = useWide();
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const me = useRef(Symbol("sheet")).current;
  const [footEl, setFootEl] = useState<HTMLDivElement | null>(null);
  const [scrolled, setScrolled] = useState(false);
  const titleId = useId();
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    setScrolled(false);
    if (!open) return;
    opener.current = document.activeElement as HTMLElement | null;
    // A field marked data-autofocus wins; else the first field.
    const first =
      panel.current?.querySelector<HTMLElement>("[data-autofocus]") ??
      panel.current?.querySelector<HTMLElement>("input, textarea, select") ??
      panel.current;
    first?.focus();
    const prevOverflow = document.body.style.overflow;
    if (stack.length === 0) document.body.style.overflow = "hidden";
    stack.push(me);
    // Only the top sheet answers Escape and Tab trapping, so nested dialogs stay independent.
    const onKey = (e: KeyboardEvent) => {
      if (stack.at(-1) !== me) return;
      const peer = companion?.owner === me ? companion : null;
      if (e.key === "Escape") {
        if (peer) peer.onClose();
        else close.current();
        return;
      }
      if (e.key === "Tab" && panel.current) {
        const roots = [panel.current, peer?.ref.current].filter((r): r is HTMLElement => Boolean(r));
        const items = roots
          .flatMap((root) => [...root.querySelectorAll<HTMLElement>(FOCUSABLE)])
          .filter((el) => el.offsetParent !== null || el.getClientRects().length > 0);
        if (items.length === 0) {
          e.preventDefault();
          panel.current.focus();
          return;
        }
        const firstEl = items[0]!;
        const lastEl = items.at(-1)!;
        const active = document.activeElement;
        const inside = roots.some((root) => root.contains(active));
        if (e.shiftKey && (active === firstEl || !inside)) {
          e.preventDefault();
          lastEl.focus();
        } else if (!e.shiftKey && (active === lastEl || !inside)) {
          e.preventDefault();
          firstEl.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      stack.splice(stack.indexOf(me), 1);
      if (stack.length === 0) document.body.style.overflow = prevOverflow;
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
  }, [open, me]);

  if (!open) return null;
  const heading = (
    <div>
      {back}
      <h2 id={titleId} className="sheet-title">
        {title}
      </h2>
      {sub && <div className="sheet-sub">{sub}</div>}
    </div>
  );
  const cls = ["sheet", wide && "dialog", wide && size === "wide" && "dialog-wide", className]
    .filter(Boolean)
    .join(" ");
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
          {onDone && !wide ? (
            <button type="button" className="link-button" onClick={onDone}>
              {strings.actions.done}
            </button>
          ) : (
            <button
              type="button"
              className={wide ? "icon-button sheet-close" : "link-button"}
              onClick={onClose}
              aria-label={wide ? strings.actions.close : undefined}
            >
              {wide ? <Icon name="close" size={18} /> : closeLabel}
            </button>
          )}
        </div>
        <SheetOwnerCtx.Provider value={me}>
          <SheetFooterCtx.Provider value={footEl}>
            <div
              className="sheet-body"
              data-scrolled={scrolled || undefined}
              onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 0)}
            >
              {children}
            </div>
            <div ref={setFootEl} className="sheet-foot">
              {footer ??
                (onDone && wide && (
                  <button type="button" className="button-primary" onClick={onDone}>
                    {strings.actions.done}
                  </button>
                ))}
            </div>
          </SheetFooterCtx.Provider>
        </SheetOwnerCtx.Provider>
      </div>
    </div>,
    document.body,
  );
}

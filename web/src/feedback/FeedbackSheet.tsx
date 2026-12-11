import type { FeedbackCategory } from "@rhizel/shared";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useAbout } from "../api/aboutQueries";
import { useSendFeedback } from "../api/feedbackQueries";
import { errorText } from "../components/SaveForm";
import { useToast } from "../components/Toast";
import { strings } from "../strings";
import { useWide } from "../useWide";
import { Annotator, type AnnotatorHandle, type Tool } from "./Annotator";
import { Categories } from "./Categories";
import { buildContext } from "./context";
import { CloseIcon } from "./icons";
import { canRedo, canUndo, EMPTY_HISTORY, type History, redo, undo } from "./strokes";
import { Tools } from "./Tools";
import { MIN_ZOOM, zoomIn, zoomOut } from "./zoom";

const F = strings.feedback;

type Props = { shot: Blob | null; captureError?: string; onClose: () => void };

/** Loads the screenshot into an image the canvas can draw; the error says why it couldn't. */
function useShot(shot: Blob | null): { img: HTMLImageElement | null; error?: string } {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (!shot) return;
    const url = URL.createObjectURL(shot);
    const i = new Image();
    i.onload = () => setImg(i);
    i.onerror = () => setError(F.pictureDidntLoad);
    i.src = url;
    return () => {
      i.onload = null;
      i.onerror = null;
      URL.revokeObjectURL(url);
    };
  }, [shot]);
  return { img, error };
}

/**
 * Draw on the screenshot, pick a kind, write a note, save. Full screen on the phone, a wide dialog on PC.
 * Its keys are caught on the way down (capture phase) and stopped, so a sheet underneath never sees them.
 */
export function FeedbackSheet({ shot, captureError, onClose }: Props) {
  const wide = useWide();
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const annotator = useRef<AnnotatorHandle>(null);
  const { img, error: loadError } = useShot(shot);
  const [tool, setTool] = useState<Tool>("pen");
  const [history, setHistory] = useState<History>(EMPTY_HISTORY);
  const [zoom, setZoom] = useState(1);
  const [category, setCategory] = useState<FeedbackCategory | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const send = useSendFeedback();
  const toast = useToast();
  const appVersion = useAbout().data?.version ?? "unknown";
  const noPicture = !shot || Boolean(captureError) || Boolean(loadError);
  const canSave = category !== null && note.trim() !== "" && !busy;
  const dirty = history.marks.length > 0 || note.trim() !== "";
  const zoomable = !noPicture && img !== null;

  // Nothing closes while a save is on its way: the item would be saved after being discarded, with no word of it.
  const requestClose = () => {
    if (busyRef.current) return;
    if (dirty) setConfirming(true);
    else onClose();
  };

  async function save() {
    if (!canSave || busyRef.current || category === null) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    let image: Blob | null = img ? shot : null;
    if (img && history.marks.length > 0 && annotator.current) {
      try {
        image = await annotator.current.flatten();
      } catch {
        // Keep the plain picture rather than lose the report.
      }
    }
    // Unmounted while flattening (developer mode switched off elsewhere): don't send what nobody sees.
    if (!mounted.current) return;
    const why = captureError ?? loadError;
    send.mutate(
      { category, note: note.trim(), context: buildContext({ appVersion, captureError: why }), image },
      {
        onSuccess: () => {
          toast.show(F.saved);
          onClose();
        },
        onError: (err) => setError(errorText(err)),
        onSettled: () => {
          busyRef.current = false;
          setBusy(false);
        },
      },
    );
  }

  // The key handler reads the latest state through a ref, so it's added once.
  const keys = useRef({ requestClose, save, confirming, history, zoomable });
  keys.current = { requestClose, save, confirming, history, zoomable };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = keys.current;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      let run: (() => void) | null = null;
      if (e.key === "Escape") run = k.confirming ? () => setConfirming(false) : k.requestClose;
      else if (k.confirming) return;
      else if (mod && e.key === "Enter") run = () => void k.save();
      // In the note, Ctrl+Z is the text's own undo, and + and − are text.
      else if (e.target instanceof HTMLTextAreaElement) return;
      else if (mod && key === "z" && !e.shiftKey) run = () => setHistory(undo(k.history));
      else if ((mod && key === "z" && e.shiftKey) || (e.ctrlKey && key === "y"))
        run = () => setHistory(redo(k.history));
      // + and − zoom the picture, 0 fits it again; with Ctrl they stay the browser's own page zoom.
      else if (k.zoomable && !mod && !e.altKey && (e.key === "+" || e.key === "=")) run = () => setZoom(zoomIn);
      else if (k.zoomable && !mod && !e.altKey && e.key === "-") run = () => setZoom(zoomOut);
      else if (k.zoomable && !mod && !e.altKey && e.key === "0") run = () => setZoom(MIN_ZOOM);
      if (!run) return;
      e.preventDefault();
      e.stopPropagation();
      run();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  useEffect(() => {
    panel.current?.querySelector<HTMLElement>("[data-fb-first]")?.focus();
  }, []);

  const picture = (
    <div className="fb-stage">
      {noPicture ? (
        <p className="fb-nopic">{F.noPicture}</p>
      ) : img ? (
        <Annotator
          ref={annotator}
          image={img}
          tool={tool}
          history={history}
          onChange={setHistory}
          zoom={zoom}
          onZoom={setZoom}
          label={F.picture}
        />
      ) : null}
    </div>
  );
  const tools = (
    <Tools
      wide={wide}
      tool={tool}
      onTool={setTool}
      canUndo={canUndo(history)}
      canRedo={canRedo(history)}
      onUndo={() => setHistory(undo(history))}
      onRedo={() => setHistory(redo(history))}
      zoom={zoom}
      onZoom={setZoom}
      zoomable={zoomable}
    />
  );
  const closeButton = (
    <button type="button" className="fb-close" onClick={requestClose} aria-label={strings.actions.close}>
      <CloseIcon />
    </button>
  );
  const title = (
    <h2 id={titleId} className="fb-title">
      {F.title}
    </h2>
  );
  const noteField = (
    <label className="fb-note">
      <span className="fb-label field-req">{F.note}</span>
      <textarea rows={3} value={note} aria-required="true" onChange={(e) => setNote(e.target.value)} />
    </label>
  );
  const alert = error && (
    <p role="alert" className="form-error">
      {error}
    </p>
  );
  const saveButton = (
    <button type="button" className="fb-save" disabled={!canSave} onClick={() => void save()}>
      {F.save}
    </button>
  );

  return createPortal(
    <div className={wide ? "fb-layer fb-layer-wide" : "fb-layer"} data-feedback-ignore="">
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the backdrop is a mouse shortcut; Escape and the close button cover keyboards */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: as above */}
      {wide && <div className="fb-scrim" onClick={requestClose} />}
      <div
        ref={panel}
        className={wide ? "fb-sheet fb-sheet-wide" : "fb-sheet"}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        {wide ? (
          <>
            <div className="fb-left">
              {tools}
              {picture}
            </div>
            <div className="fb-right">
              <div className="fb-right-head">
                {title}
                {closeButton}
              </div>
              <Categories wide value={category} onChange={setCategory} />
              {noteField}
              {alert}
              <div className="fb-actions">
                <button type="button" className="fb-cancel" onClick={requestClose}>
                  {F.cancel}
                </button>
                {saveButton}
              </div>
              <p className="fb-keys">{F.keys}</p>
            </div>
          </>
        ) : (
          <>
            <div className="fb-head">
              {closeButton}
              {title}
            </div>
            <div className="fb-body">
              {picture}
              {tools}
              <Categories wide={false} value={category} onChange={setCategory} />
              {noteField}
              {alert}
            </div>
            <div className="fb-foot">{saveButton}</div>
          </>
        )}
      </div>
      {confirming && <Confirm onDiscard={onClose} onKeep={() => setConfirming(false)} />}
    </div>,
    document.body,
  );
}

function Confirm({ onDiscard, onKeep }: { onDiscard: () => void; onKeep: () => void }) {
  const id = useId();
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    keep.current?.focus();
    return () => {
      if (back?.isConnected) back.focus();
    };
  }, []);
  return (
    <div className="fb-confirm-layer">
      <div className="fb-confirm" role="alertdialog" aria-modal="true" aria-labelledby={id}>
        <p id={id} className="fb-confirm-text">
          {F.discard}
        </p>
        <div className="fb-actions">
          <button ref={keep} type="button" className="fb-cancel" onClick={onKeep}>
            {F.keepEditing}
          </button>
          <button type="button" className="fb-discard" onClick={onDiscard}>
            {F.discardYes}
          </button>
        </div>
      </div>
    </div>
  );
}

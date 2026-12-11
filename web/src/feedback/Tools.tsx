import type { ReactNode } from "react";
import { strings } from "../strings";
import type { Tool } from "./Annotator";
import { ArrowIcon, PenIcon, RedoIcon, UndoIcon, ZoomInIcon, ZoomOutIcon } from "./icons";
import { MAX_ZOOM, MIN_ZOOM, zoomIn, zoomOut } from "./zoom";

const F = strings.feedback;

type Props = {
  tool: Tool;
  onTool: (t: Tool) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  zoom: number;
  onZoom: (z: number) => void;
  /** False while there is no picture to zoom. */
  zoomable: boolean;
  /**
   * Wide: Pen and Arrow carry their label; Undo and Redo are icons with a tooltip, and the zoom buttons sit at the
   * end. A phone zooms with two fingers and has no room for them.
   */
  wide: boolean;
};

export function Tools({ tool, onTool, canUndo, canRedo, onUndo, onRedo, zoom, onZoom, zoomable, wide }: Props) {
  const pick = (t: Tool, label: string, icon: ReactNode) => (
    <button
      type="button"
      className="fb-tool"
      aria-pressed={tool === t}
      aria-label={wide ? undefined : label}
      title={wide ? undefined : label}
      onClick={() => onTool(t)}
    >
      {icon}
      {wide && <span>{label}</span>}
    </button>
  );
  return (
    <div className="fb-tools">
      {pick("pen", F.pen, <PenIcon />)}
      {pick("arrow", F.arrow, <ArrowIcon />)}
      <span className="fb-tools-gap" aria-hidden="true" />
      <button type="button" className="fb-tool" aria-label={F.undo} title={F.undo} onClick={onUndo} disabled={!canUndo}>
        <UndoIcon />
      </button>
      <button type="button" className="fb-tool" aria-label={F.redo} title={F.redo} onClick={onRedo} disabled={!canRedo}>
        <RedoIcon />
      </button>
      {wide && (
        <div className="fb-tools-zoom">
          <button
            type="button"
            className="fb-tool"
            aria-label={F.zoomOut}
            title={F.zoomOutHint}
            onClick={() => onZoom(zoomOut(zoom))}
            disabled={!zoomable || zoom <= MIN_ZOOM}
          >
            <ZoomOutIcon />
          </button>
          <button
            type="button"
            className="fb-tool"
            aria-label={F.zoomIn}
            title={F.zoomInHint}
            onClick={() => onZoom(zoomIn(zoom))}
            disabled={!zoomable || zoom >= MAX_ZOOM}
          >
            <ZoomInIcon />
          </button>
          <button
            type="button"
            className="fb-tool"
            title={F.fitHint}
            onClick={() => onZoom(MIN_ZOOM)}
            disabled={!zoomable || zoom <= MIN_ZOOM}
          >
            {F.fit}
          </button>
        </div>
      )}
    </div>
  );
}

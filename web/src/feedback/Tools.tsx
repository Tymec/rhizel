import type { ReactNode } from "react";
import { strings } from "../strings";
import type { Tool } from "./Annotator";
import { ArrowIcon, PenIcon, RedoIcon, UndoIcon } from "./icons";

const F = strings.feedback;

type Props = {
  tool: Tool;
  onTool: (t: Tool) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  /** Wide: Pen and Arrow carry their label; Undo and Redo are icons with a tooltip. */
  wide: boolean;
};

export function Tools({ tool, onTool, canUndo, canRedo, onUndo, onRedo, wide }: Props) {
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
    </div>
  );
}

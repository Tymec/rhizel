import type { ReactNode, RefObject } from "react";
import { Card } from "../kit";

/** A box for a long text, with its tools in a row on top. */
export function WritingBox({
  label,
  toolsLabel,
  tools,
  value,
  onChange,
  maxLength,
  box,
}: {
  label: string;
  toolsLabel: string;
  /** `face` is what the button shows: a letter or an icon. */
  tools: { label: string; face: ReactNode; onClick: () => void }[];
  value: string;
  onChange: (value: string) => void;
  maxLength?: number;
  /** For a tool that puts something where the cursor is. */
  box?: RefObject<HTMLTextAreaElement>;
}) {
  return (
    <Card>
      <div className="part-writing-tools" role="toolbar" aria-label={toolsLabel}>
        {tools.map((t) => (
          <button key={t.label} type="button" aria-label={t.label} title={t.label} onClick={t.onClick}>
            {t.face}
          </button>
        ))}
      </div>
      <textarea
        ref={box}
        className="part-writing-text"
        aria-label={label}
        maxLength={maxLength}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </Card>
  );
}

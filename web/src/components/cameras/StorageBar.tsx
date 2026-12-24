import { strings } from "../../strings";
import { sizeText } from "../bytes";

const S = strings.cameras.options;

/** What all timelapses take of their limit. */
export function StorageBar({ title, used, limit }: { title: string; used: number; limit: number }) {
  const text = S.used(sizeText(used), sizeText(limit));
  return (
    <>
      <span className="cam-bar-head">
        <b>{title}</b>
        <span className="muted small tabular">{text}</span>
      </span>
      <div className="money-meter" aria-hidden="true">
        <i style={{ width: `${Math.min(100, (used / limit) * 100)}%` }} />
      </div>
    </>
  );
}

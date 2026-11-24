import { strings } from "../strings";

type Props = { kind: "page" | "rows" | "cards"; rows?: number };

/** Grey placeholder shapes while data loads (UI design §11.4), announced as "Loading…". */
export function Skeleton({ kind, rows = 4 }: Props) {
  const blocks = Array.from({ length: rows }, (_, i) => i);
  return (
    <div
      className={`skeleton skeleton-${kind}${kind === "page" ? " page" : ""}`}
      role="status"
      aria-busy="true"
      aria-label={strings.loading}
    >
      {kind === "page" && (
        <>
          <span className="skel skel-title" aria-hidden="true" />
          <span className="skel skel-line" aria-hidden="true" />
        </>
      )}
      {blocks.map((i) => (
        <span key={i} className={`skel ${kind === "cards" ? "skel-card" : "skel-row"}`} aria-hidden="true" />
      ))}
    </div>
  );
}

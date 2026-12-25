import type { ReactNode } from "react";

/** A small square photo in a grid. A tap opens or picks it. */
export function PhotoTile({ src, label, onClick }: { src: string; label: string; onClick: () => void }) {
  return (
    <button type="button" className="gallery-tile" aria-label={label} onClick={onClick}>
      <img src={src} alt="" loading="lazy" />
    </button>
  );
}

/** A photo on a page that opens large. */
export function PhotoOpen({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className="photo-open" aria-label={label} onClick={onClick}>
      {children}
    </button>
  );
}

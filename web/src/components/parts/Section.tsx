import { type ReactNode, useId } from "react";

/** A heading over a card, with a few words beside it and its own button on the right. */
export function Section({
  title,
  meta,
  action,
  children,
}: {
  title: string;
  meta?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className="part-section" aria-labelledby={id}>
      <div className="part-section-h">
        <div className="part-section-name">
          <h2 id={id}>{title}</h2>
          {meta && <span>{meta}</span>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/** The last line of a card, for the whole card: show all, tick all. */
export function CardFoot({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="part-card-foot" onClick={onClick}>
      {label}
    </button>
  );
}

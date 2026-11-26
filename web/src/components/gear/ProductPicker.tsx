import type { ProductRole, ProductView, UseView } from "@rhizel/shared";
import { strings } from "../../strings";

const U = strings.gear.used;
const MONTH_MS = 30 * 86_400_000;

/**
 * Most used in the last 30 days (of the uses given), then by name. Callers pass the scope's own recent uses (the
 * latest 20 on it): a shelf-wide count would need an endpoint of its own.
 */
export function byUse(recent: readonly UseView[], now = Date.now()) {
  const n = new Map<string, number>();
  for (const u of recent) if (now - Date.parse(u.time) <= MONTH_MS) n.set(u.product_id, (n.get(u.product_id) ?? 0) + 1);
  return (a: ProductView, b: ProductView) => (n.get(b.id) ?? 0) - (n.get(a.id) ?? 0) || a.name.localeCompare(b.name);
}

/**
 * Picking a product for a log: the roles for this log first, one group each, then "Everything else (n)" folded.
 * Only products on the shelf (never finished ones), and none already picked.
 */
export function ProductPicker({
  products,
  roles,
  recent = [],
  exclude = [],
  onPick,
}: {
  products: readonly ProductView[];
  roles: readonly ProductRole[];
  recent?: readonly UseView[];
  exclude?: readonly string[];
  onPick: (p: ProductView) => void;
}) {
  const open = products.filter((p) => p.archived_at === null && !exclude.includes(p.id)).sort(byUse(recent));
  const rest = open.filter((p) => !roles.includes(p.product_role));
  const firstOnes = open.length - rest.length;
  const option = (p: ProductView) => (
    <button key={p.id} type="button" className="use-pick-option" onClick={() => onPick(p)}>
      {p.name}
    </button>
  );
  return (
    <div className="use-pick">
      {roles.map((r) => {
        const mine = open.filter((p) => p.product_role === r);
        if (mine.length === 0) return null;
        const id = `use-pick-${r}`;
        return (
          <div key={r} role="group" aria-labelledby={id}>
            <div className="use-pick-h" id={id}>
              {strings.gear.roles[r]}
            </div>
            {mine.map(option)}
          </div>
        );
      })}
      {rest.length > 0 && (
        <details className="use-pick-rest" open={firstOnes === 0}>
          <summary className="use-pick-h">{U.everythingElse(rest.length)}</summary>
          {rest.map(option)}
        </details>
      )}
    </div>
  );
}

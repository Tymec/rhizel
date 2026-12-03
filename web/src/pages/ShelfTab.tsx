import { PRODUCT_ROLES, type ProductView } from "@rhizel/shared";
import { type CSSProperties, useState } from "react";
import { Link } from "react-router";
import { useProducts } from "../api/gearQueries";
import { Icon } from "../components/icons";
import { Card, EmptyBox } from "../components/kit";
import { loadErrorText } from "../components/SaveForm";
import { Skeleton } from "../components/Skeleton";
import { strings } from "../strings";

const S = strings.gear;

/** "5 L · about 70% left" with a thin bar. */
function ProductRow({ p }: { p: ProductView }) {
  const size = p.container ? S.product.size(p.container.size, p.unit) : null;
  const line = p.archived_at
    ? [size, S.product.finishedNote.toLowerCase()].filter(Boolean).join(" · ")
    : S.left.row(size, p);
  return (
    <Link to={`/products/${p.id}`} className="shelf-row pressable">
      <span className="shelf-row-main">
        <b className="ellipsis">{p.name}</b>
        <span className="muted small ellipsis">{line}</span>
      </span>
      <span className="shelf-row-end">
        {!p.archived_at && p.left_pct !== null && (
          <span className="bar gear-bar" aria-hidden="true">
            <span style={{ width: `${p.left_pct}%` }} />
          </span>
        )}
        <Icon name="forward" size={16} />
      </span>
    </Link>
  );
}

/** The header line for the Shelf tab: "8 products on the shelf". */
export function ShelfSummary() {
  const products = useProducts({ include_archived: true });
  const live = products.data?.filter((p) => !p.archived_at);
  return live ? <p className={live.length ? "muted" : "muted zero-line"}>{S.shelf.summary(live.length)}</p> : null;
}

/** Products by role, in the table's order, empty roles hidden; the finished ones folded at the bottom. */
export function ShelfTab() {
  const products = useProducts({ include_archived: true });
  const [showFinished, setShowFinished] = useState(false);
  if (products.error) return <p className="form-error">{loadErrorText(products.error)}</p>;
  if (!products.data) return <Skeleton kind="cards" rows={2} />;
  const live = products.data.filter((p) => !p.archived_at);
  const finished = products.data.filter((p) => p.archived_at);
  if (products.data.length === 0) return <EmptyBox icon="places" text={S.shelf.empty} />;
  const groups = PRODUCT_ROLES.map((r) => ({ role: r, items: live.filter((p) => p.product_role === r) })).filter(
    (g) => g.items.length > 0,
  );
  return (
    <>
      {live.length === 0 && <EmptyBox icon="places" text={S.shelf.none} />}
      <div className="shelf-groups stagger">
        {groups.map((g, i) => (
          <section
            key={g.role}
            className="stack-tight shelf-group"
            aria-label={S.roles[g.role]}
            style={{ "--i": i } as CSSProperties}
          >
            <div className="section-h">
              <h2>{S.roles[g.role]}</h2>
              <span className="muted small tabular">{g.items.length}</span>
            </div>
            <Card>
              {g.items.map((p) => (
                <ProductRow key={p.id} p={p} />
              ))}
            </Card>
          </section>
        ))}
      </div>
      {finished.length > 0 && (
        <>
          <button type="button" className="link-button shelf-toggle" onClick={() => setShowFinished((s) => !s)}>
            {showFinished ? S.shelf.hideFinished : S.shelf.finished(finished.length)}
          </button>
          {showFinished && (
            <Card>
              {finished.map((p) => (
                <ProductRow key={p.id} p={p} />
              ))}
            </Card>
          )}
        </>
      )}
    </>
  );
}

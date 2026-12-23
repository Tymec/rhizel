import { containerWord, type ProductDetail, smallUnit, type UseView } from "@rhizel/shared";
import { useState } from "react";
import { useNavigate, useParams } from "react-router";
import {
  useArchiveProduct,
  useDeleteProduct,
  useDeleteUse,
  useProduct,
  useProductPhotos,
  useRestoreProduct,
} from "../api/gearQueries";
import { useSingleFlight } from "../api/singleFlight";
import { kindLabel, shortDay } from "../components/care/careWords";
import { ContainerPriceSheet, OpenContainerSheet } from "../components/gear/OpenContainerSheet";
import { ProductForm } from "../components/gear/ProductForm";
import { Icon } from "../components/icons";
import { Card, TopBar } from "../components/kit";
import { PhotoSheet } from "../components/PhotoInput";
import { PhotoStrip } from "../components/photos/PhotoStrip";
import { errorText, loadErrorText } from "../components/SaveForm";
import { Sheet, SheetFooter } from "../components/Sheet";
import { Skeleton } from "../components/Skeleton";
import { formatMoney, useShownCurrency } from "../money";
import { useOnline } from "../offline/online";
import { strings } from "../strings";
import { useWide } from "../useWide";

const S = strings.gear;
const P = S.product;

type Panel = "menu" | "edit" | "photo" | "open" | "price" | "delete";
const C = strings.costs.price;

/** "Reservoir change", "Treatment", "New system": which log a use belongs to. */
function logName(u: UseView): string {
  if (u.log?.kind) return kindLabel(u.log.kind);
  if (u.log?.type === "treatment") return P.logWords.treatment;
  return P.logWords[u.context === "setup" || u.context === "sowing" ? u.context : "other"];
}

function DoseCard({ p }: { p: ProductDetail }) {
  const small = smallUnit(p.unit);
  const stages = Object.entries(p.dose_by_stage);
  if (small === "pcs") return null;
  return (
    <section className="stack-tight" aria-label={P.dose}>
      <div className="section-h">
        <h2>{P.dose}</h2>
      </div>
      <Card className="prod-card">
        {p.dose_per_l === null && stages.length === 0 ? (
          <p className="muted">{P.noDose}</p>
        ) : (
          <>
            {p.dose_per_l !== null && <b>{P.perLitre(p.dose_per_l, p.unit)}</b>}
            {stages.length > 0 && (
              <p className="muted small">{stages.map(([s, n]) => P.stageDose(s, n, p.unit)).join(" · ")}</p>
            )}
          </>
        )}
      </Card>
    </section>
  );
}

const amountOf = (u: UseView) => `${u.amount} ${u.unit}`;

/** The newest uses; each can be removed (asks once), e.g. one logged by mistake. */
function RecentUses({ uses }: { uses: UseView[] }) {
  const [ask, setAsk] = useState<UseView | null>(null);
  const del = useSingleFlight(useDeleteUse());
  const online = useOnline();
  const close = () => {
    del.reset();
    setAsk(null);
  };
  return (
    <section className="stack-tight" aria-label={P.recentUses}>
      <div className="section-h">
        <h2>{P.recentUses}</h2>
      </div>
      <Card>
        {uses.length === 0 && <p className="muted gear-pad">{P.noUses}</p>}
        {uses.map((u) => (
          <div key={u.id} className="use-row">
            <span className="use-main">
              <b className="ellipsis">{u.target.name}</b>
              <span className="muted small ellipsis">{[logName(u), shortDay(u.time)].filter(Boolean).join(" · ")}</span>
            </span>
            <span className="use-row-end">
              <span className="tabular">{amountOf(u)}</span>
              <button
                type="button"
                className="use-remove"
                aria-label={P.removeUse(amountOf(u), u.target.name)}
                onClick={() => setAsk(u)}
              >
                <Icon name="close" size={18} />
              </button>
            </span>
          </div>
        ))}
      </Card>
      <Sheet
        open={ask !== null}
        title={P.removeUseTitle}
        sub={ask?.product_name}
        onClose={close}
        footer={
          ask && (
            <div className="sheet-buttons">
              <button type="button" className="button-soft" onClick={close}>
                {strings.actions.cancel}
              </button>
              <button
                type="button"
                className="button-danger"
                disabled={!online || del.isPending}
                onClick={() => del.mutate(ask.id, { onSuccess: close })}
              >
                {P.removeUseConfirm}
              </button>
            </div>
          )
        }
      >
        {ask && (
          <div className="stack-tight">
            <p>{P.removeUseAsk(amountOf(ask), ask.target.name)}</p>
            {del.error && (
              <p className="form-error" role="alert">
                {errorText(del.error)}
              </p>
            )}
          </div>
        )}
      </Sheet>
    </section>
  );
}

function Bottles({ p }: { p: ProductDetail }) {
  return (
    <ul className="bottle-list">
      {p.containers.map((c) => (
        <li key={c.id}>
          <span>{P.opened(shortDay(c.opened_on), P.size(c.size, p.unit))}</span>
          {c.id === p.container?.id && !p.archived_at && <span className="badge badge-ok">{P.openOne}</span>}
        </li>
      ))}
    </ul>
  );
}

/** One product: how much is left, its dose, where it went (design: Gear, product page). */
export function Product() {
  const { id = "" } = useParams();
  const product = useProduct(id);
  const photos = useProductPhotos(id);
  const wide = useWide();
  const online = useOnline();
  const navigate = useNavigate();
  const archive = useSingleFlight(useArchiveProduct(id));
  const restore = useSingleFlight(useRestoreProduct(id));
  const del = useSingleFlight(useDeleteProduct(id));
  const [panel, setPanel] = useState<Panel | null>(null);
  const [bottles, setBottles] = useState(false);
  const currency = useShownCurrency();
  if (!product.data)
    return product.error ? <p className="page muted">{loadErrorText(product.error)}</p> : <Skeleton kind="page" />;
  const p = product.data;
  const finished = p.archived_at !== null;
  const hasDose = smallUnit(p.unit) !== "pcs";
  const canDelete = p.recent_uses.length === 0;
  const error = archive.error ?? restore.error;
  const close = () => setPanel(null);
  const toggleFinished = () => {
    close();
    (finished ? restore : archive).mutate(undefined);
  };
  const goDelete = () =>
    del.mutate(undefined, {
      onSuccess: () => navigate("/places?tab=shelf", { replace: true }),
    });

  const btnClass = wide ? "button-outline" : "button-soft";
  const actions = (
    <>
      <button type="button" className={btnClass} onClick={() => setPanel("edit")}>
        {P.menuEdit}
      </button>
      <button type="button" className={btnClass} onClick={() => setPanel("photo")}>
        {S.upkeep.addPhoto}
      </button>
      <button type="button" className={btnClass} disabled={!online} onClick={toggleFinished}>
        {finished ? P.restore : P.finish}
      </button>
      {canDelete && (
        <button type="button" className={btnClass} onClick={() => setPanel("delete")}>
          {P.delete}
        </button>
      )}
    </>
  );

  // Product photos stay out of the Gallery: no See all, every photo is in the strip. Hidden until the first one.
  const strip = <PhotoStrip photos={photos.data} error={photos.error} ownerName={p.name} hideWhenEmpty />;

  const bottlesSection = (
    <section className="stack-tight" aria-label={P.bottles}>
      <div className="section-h">
        <h2>{P.bottles}</h2>
      </div>
      <Card className="prod-card">
        <Bottles p={p} />
      </Card>
    </section>
  );
  const notesSection = p.notes ? (
    <section className="stack-tight" aria-label={P.notes}>
      <div className="section-h">
        <h2>{P.notes}</h2>
      </div>
      <Card className="prod-card">
        <p>{p.notes}</p>
      </Card>
    </section>
  ) : null;

  return (
    <section className="page stack">
      <TopBar
        backTo="/places?tab=shelf"
        backLabel={P.back}
        title={p.name}
        menu={
          !wide && (
            <button type="button" className="icon-button" aria-label={P.menu} onClick={() => setPanel("menu")}>
              <Icon name="more" />
            </button>
          )
        }
      />
      <header className="page-head">
        <div className="page-head-main">
          <h1>{p.name}</h1>
          <p className="muted">{S.role[p.product_role]}</p>
        </div>
        {wide && <div className="page-head-actions">{actions}</div>}
      </header>
      {error && (
        <p className="form-error" role="alert">
          {errorText(error)}
        </p>
      )}
      {wide ? (
        <div className="stack">
          <div className="product-grid">
            <div className="stack">
              <section className="stack-tight" aria-label={P.back}>
                <div className="section-h">
                  <h2>{P.back}</h2>
                </div>
                <Card className="prod-card left-card">
                  {finished ? <b>{P.finishedNote}</b> : p.container && <b className="left-big">{S.left.text(p)}</b>}
                  {!finished && p.left_pct !== null && (
                    <span className="bar gear-bar-big" aria-hidden="true">
                      <span style={{ width: `${p.left_pct}%` }} />
                    </span>
                  )}
                  {p.container && (
                    <span className="muted small">
                      {P.bottleLine(P.size(p.container.size, p.unit), shortDay(p.container.opened_on))}
                    </span>
                  )}
                  {p.container && (
                    <span className="small left-price" data-testid="shelf-price">
                      <span className="muted">{C.its}</span>{" "}
                      <b className="tabular">
                        {p.container.price
                          ? C.onShelf(
                              formatMoney(p.container.price.unit_minor, currency),
                              C.fromLine(p.container.price.shop, shortDay(p.container.price.bought_on)),
                            )
                          : C.none}
                      </b>{" "}
                      <button
                        type="button"
                        className="link-button"
                        disabled={!online}
                        onClick={() => setPanel("price")}
                      >
                        {strings.costs.purchases.change}
                      </button>
                    </span>
                  )}
                  {!finished && (
                    <div className="left-open-wrap">
                      <button type="button" className="button-outline left-open-btn" onClick={() => setPanel("open")}>
                        <Icon name="plus" size={16} />
                        {P.openedNew}
                      </button>
                    </div>
                  )}
                </Card>
              </section>
              {strip}
            </div>
            <RecentUses uses={p.recent_uses} />
          </div>
          {hasDose ? (
            <>
              <div className="product-grid product-row">
                <DoseCard p={p} />
                {bottlesSection}
              </div>
              {notesSection && <div className="product-grid">{notesSection}</div>}
            </>
          ) : notesSection ? (
            <div className="product-grid product-row">
              {bottlesSection}
              {notesSection}
            </div>
          ) : (
            bottlesSection
          )}
        </div>
      ) : (
        <div className="stack">
          <section className="stack-tight" aria-label={P.back}>
            <Card className="prod-card left-card">
              {finished ? <b>{P.finishedNote}</b> : p.container && <b className="left-big">{S.left.text(p)}</b>}
              {!finished && p.left_pct !== null && (
                <span className="bar gear-bar-big" aria-hidden="true">
                  <span style={{ width: `${p.left_pct}%` }} />
                </span>
              )}
              {p.container && (
                <span className="muted small">
                  {P.bottleLine(P.size(p.container.size, p.unit), shortDay(p.container.opened_on))}
                </span>
              )}
              {p.container && (
                <span className="small left-price" data-testid="shelf-price">
                  <span className="muted">{C.its}</span>{" "}
                  <b className="tabular">
                    {p.container.price
                      ? C.onShelf(
                          formatMoney(p.container.price.unit_minor, currency),
                          C.fromLine(p.container.price.shop, shortDay(p.container.price.bought_on)),
                        )
                      : C.none}
                  </b>{" "}
                  <button type="button" className="link-button" disabled={!online} onClick={() => setPanel("price")}>
                    {strings.costs.purchases.change}
                  </button>
                </span>
              )}
              {!finished && (
                <div className="left-open-wrap">
                  <button type="button" className="button-outline left-open-btn" onClick={() => setPanel("open")}>
                    <Icon name="plus" size={16} />
                    {P.openedNew}
                  </button>
                </div>
              )}
            </Card>
          </section>
          {strip}
          <Card className="bottle-disclosure">
            <button
              type="button"
              className="bottle-disclosure-btn"
              aria-label={P.bottles}
              aria-expanded={bottles}
              onClick={() => setBottles((b) => !b)}
            >
              <span>{P.bottles}</span>
              <span className="bottle-disclosure-end" aria-hidden="true">
                <span className="muted small tabular">{p.containers.length}</span>
                <Icon name="down" size={16} />
              </span>
            </button>
            {bottles && (
              <div className="bottle-disclosure-body">
                <Bottles p={p} />
              </div>
            )}
          </Card>
          <DoseCard p={p} />
          {notesSection}
          <RecentUses uses={p.recent_uses} />
        </div>
      )}

      <Sheet open={panel === "menu"} title={p.name} onClose={close}>
        <div className="menu-list">{actions}</div>
      </Sheet>
      <Sheet open={panel === "edit"} title={S.form.editTitle} sub={p.name} onClose={close}>
        {panel === "edit" && (
          <ProductForm
            product={p}
            onDone={close}
            renderLayout={(body, footer) => (
              <>
                {body}
                <SheetFooter>{footer}</SheetFooter>
              </>
            )}
          />
        )}
      </Sheet>
      <PhotoSheet open={panel === "photo"} sub={p.name} ownerType="product" ownerId={p.id} onClose={close} />
      <Sheet open={panel === "open"} title={P.openedNew} sub={p.name} onClose={close}>
        {panel === "open" && (
          <OpenContainerSheet
            product={p}
            onDone={close}
            renderLayout={(body, footer) => (
              <>
                {body}
                <SheetFooter>{footer}</SheetFooter>
              </>
            )}
          />
        )}
      </Sheet>
      <Sheet
        open={panel === "price"}
        title={C.thisOne(containerWord(p.product_role, p.unit))}
        sub={p.name}
        onClose={close}
      >
        {panel === "price" && p.container && (
          <ContainerPriceSheet
            product={p}
            container={p.container}
            onDone={close}
            renderLayout={(body, footer) => (
              <>
                {body}
                <SheetFooter>{footer}</SheetFooter>
              </>
            )}
          />
        )}
      </Sheet>
      <Sheet
        open={panel === "delete"}
        title={P.delete}
        sub={p.name}
        onClose={close}
        footer={
          <div className="sheet-buttons">
            <button type="button" className="button-soft" onClick={close}>
              {strings.actions.cancel}
            </button>
            <button type="button" className="button-danger" disabled={!online || del.isPending} onClick={goDelete}>
              {P.deleteConfirm}
            </button>
          </div>
        }
      >
        <div className="stack-tight">
          <p>{P.deleteAsk(p.name, photos.data?.length)}</p>
          {del.error && (
            <p className="form-error" role="alert">
              {errorText(del.error)}
            </p>
          )}
        </div>
      </Sheet>
    </section>
  );
}

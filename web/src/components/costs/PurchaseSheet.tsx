import type { PurchaseView } from "@rhizel/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ApiRequestError } from "../../api/client";
import {
  useCreatePurchase,
  useDeletePurchase,
  useDeleteReceipt,
  usePatchPurchase,
  usePurchase,
} from "../../api/costQueries";
import { useProducts } from "../../api/gearQueries";
import { useUploadPhoto } from "../../api/plantQueries";
import { formatMoney, useCurrency } from "../../money";
import { strings } from "../../strings";
import { useWide } from "../../useWide";
import { useToday } from "../care/careWords";
import { DateField } from "../DateField";
import { TextField } from "../fields";
import { Icon } from "../icons";
import { photoErrorText, photoSizeProblem } from "../photoErrors";
import { errorText, loadErrorText } from "../SaveForm";
import { Sheet, useSheetCompanion } from "../Sheet";
import { Skeleton } from "../Skeleton";
import { LineEditor, LineSheet } from "./LineSheet";
import {
  blankDraft,
  blankLine,
  type Draft,
  type DraftLine,
  draftFromView,
  draftInput,
  draftProblem,
  lineState,
  lineTag,
  totalOf,
} from "./purchaseDraft";

const P = strings.costs.purchases;

/**
 * Add or edit a purchase (`id` "new" adds). Phone: a full-height sheet, each line in its own sheet. Wide: a dialog with
 * the lines table and the picked line's editor beside it.
 */
export function PurchaseSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const isNew = id === "new";
  const one = usePurchase(isNew ? "" : id);
  if (!isNew && !one.data)
    return (
      <Sheet open title={P.one} onClose={onClose} size="wide">
        <div className="purchase-body">
          {one.error ? (
            <p className="form-error" role="alert">
              {loadErrorText(one.error)}
            </p>
          ) : (
            <Skeleton kind="rows" rows={3} />
          )}
        </div>
      </Sheet>
    );
  return <PurchaseForm key={id} view={one.data} receipts={one.data?.receipts ?? []} onClose={onClose} />;
}

function QueuedThumb({ file }: { file: File }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (typeof URL.createObjectURL !== "function") return;
    const url = URL.createObjectURL(file);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return src ? <img className="receipt-thumb" src={src} alt={P.receipt} /> : <span className="receipt-thumb" />;
}

function Receipts({
  saved,
  queued,
  busy,
  onPick,
}: {
  saved: { id: string }[];
  queued: File[];
  busy: boolean;
  onPick: (f: File) => void;
}) {
  const wide = useWide();
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="field">
      <span className="field-label">{P.receipt}</span>
      <div className="receipt-row">
        {saved.map((r) => (
          <button
            key={r.id}
            type="button"
            className="receipt-open"
            aria-label={P.openReceipt}
            onClick={() => setOpen(r.id)}
          >
            <img className="receipt-thumb" src={`/api/photos/${r.id}/thumb`} alt={P.receipt} loading="lazy" />
          </button>
        ))}
        {queued.map((f, i) => (
          <QueuedThumb key={i} file={f} />
        ))}
        <label className="receipt-add" aria-disabled={busy || undefined}>
          <input
            className="visually-hidden"
            type="file"
            accept="image/*"
            aria-label={P.addReceipt}
            disabled={busy}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onPick(f);
              e.target.value = "";
            }}
          />
          {wide ? P.addPhoto : <Icon name="plus" size={22} />}
        </label>
      </div>
      {busy && <small className="muted">{P.receiptUploading}</small>}
      {open && <ReceiptSheet id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

const SIDE_QUERY = "(min-width: 1200px)";
const useSideBySide = () => {
  const [side, setSide] = useState(() => typeof matchMedia === "function" && matchMedia(SIDE_QUERY).matches);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const m = matchMedia(SIDE_QUERY);
    const on = () => setSide(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return side;
};

/**
 * One receipt, full size, with Remove (asks once). On a big screen it sits beside the form (the form moves
 * right) so the receipt can be read while the lines are typed; elsewhere it is a sheet over the form.
 */
function ReceiptSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const side = useSideBySide();
  const paneRef = useRef<HTMLElement>(null);
  const del = useDeleteReceipt();
  const [asking, setAsking] = useState(false);
  useSheetCompanion(paneRef, onClose, side);
  useEffect(() => {
    if (!side) return;
    document.body.classList.add("receipt-side");
    return () => document.body.classList.remove("receipt-side");
  }, [side]);
  const body = (
    <>
      <img className="receipt-full" src={`/api/photos/${id}/full`} alt={P.receipt} />
      {del.error && (
        <p className="form-error" role="alert">
          {errorText(del.error)}
        </p>
      )}
    </>
  );
  const removeButton = (
    <button type="button" className="button-soft purchase-remove" onClick={() => setAsking(true)}>
      {P.removeReceipt}
    </button>
  );
  const confirmButton = (
    <button
      type="button"
      className="button-danger"
      disabled={del.isPending}
      onClick={() => del.mutate(id, { onSuccess: onClose })}
    >
      {P.removeReceipt}
    </button>
  );
  const cancelButton = (
    <button type="button" className="button-soft" onClick={() => setAsking(false)}>
      {strings.actions.cancel}
    </button>
  );
  const footer = asking ? (
    <div className="receipt-confirm">
      <p className="receipt-confirm-ask">{P.removeReceiptAsk}</p>
      <div className="receipt-confirm-acts">
        {cancelButton}
        {confirmButton}
      </div>
    </div>
  ) : (
    removeButton
  );
  if (side) {
    return createPortal(
      <aside ref={paneRef} className="receipt-pane" aria-label={P.receipt}>
        <div className="sheet-head">
          <h3 className="sheet-title">{P.receipt}</h3>
          <button
            type="button"
            className="icon-button sheet-close"
            aria-label={strings.actions.close}
            onClick={onClose}
          >
            <Icon name="close" size={18} />
          </button>
        </div>
        <div className="sheet-body receipt-pane-body">{body}</div>
        <div className="sheet-foot">{footer}</div>
      </aside>,
      document.body,
    );
  }
  return (
    <Sheet open title={P.receipt} onClose={onClose} footer={footer}>
      {body}
    </Sheet>
  );
}

function PurchaseForm({
  view,
  receipts,
  onClose,
}: {
  view: PurchaseView | undefined;
  receipts: { id: string }[];
  onClose: () => void;
}) {
  const wide = useWide();
  const today = useToday();
  const currency = useCurrency();
  const qc = useQueryClient();
  const [draft, setDraft] = useState<Draft>(() => (view ? draftFromView(view) : blankDraft(today)));
  // Set once the purchase exists: a receipt that failed after the create retries with a PATCH, never a second purchase.
  const [savedId, setSavedId] = useState<string | null>(view?.id ?? null);
  const [queued, setQueued] = useState<File[]>([]);
  const [editing, setEditing] = useState<DraftLine | null>(null);
  // Phone: a new purchase opens on its blank line (after this sheet has taken the focus, so What gets it).
  const startOn = useRef(!view && !wide ? (draft.lines[0] ?? null) : null);
  useEffect(() => {
    if (startOn.current) setEditing(startOn.current);
  }, []);
  const [selected, setSelectedKey] = useState<string | null>(draft.lines[0]?.key ?? null);
  // Lines the grower has moved away from: only those are flagged when unfinished (a fresh blank line isn't).
  const [left, setLeft] = useState<ReadonlySet<string>>(() => new Set());
  const setSelected = (key: string | null) => {
    if (selected && selected !== key) setLeft((s) => new Set(s).add(selected));
    setSelectedKey(key);
  };
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const create = useCreatePurchase();
  const patch = usePatchPurchase(savedId ?? "");
  const upload = useUploadPhoto();
  const money = (n: number) => formatMoney(n, currency);
  const products = useProducts({ include_archived: true });
  const productOf = (pid: string) => {
    const p = products.data?.find((x) => x.id === pid);
    return p ? { role: p.product_role, unit: p.unit } : undefined;
  };
  const refetchReceipts = () => void qc.invalidateQueries({ queryKey: ["purchases"] });

  const uploadOne = (ownerId: string, file: File) =>
    upload.mutateAsync({ ownerType: "purchase", ownerId, file, caption: "" });

  const pickReceipt = (file: File) => {
    const problem = photoSizeProblem(file);
    if (problem) return setError(new ApiRequestError(400, "invalid_input", problem));
    setError(null);
    if (!savedId) return setQueued((q) => [...q, file]);
    uploadOne(savedId, file).then(refetchReceipts, setError);
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const body = draftInput(draft);
      let pid = savedId;
      if (pid) await patch.mutateAsync(body);
      else {
        pid = (await create.mutateAsync(body)).id;
        setSavedId(pid);
      }
      for (const f of queued) {
        await uploadOne(pid, f);
        setQueued((q) => q.filter((x) => x !== f));
      }
      if (queued.length) refetchReceipts();
      onClose();
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  };

  const setLine = (l: DraftLine) =>
    setDraft((d) => ({
      ...d,
      lines: d.lines.some((x) => x.key === l.key) ? d.lines.map((x) => (x.key === l.key ? l : x)) : [...d.lines, l],
    }));
  const removeLine = (key: string) => setDraft((d) => ({ ...d, lines: d.lines.filter((x) => x.key !== key) }));
  const addLine = () => {
    const l = blankLine();
    if (wide) {
      setLine(l);
      setSelected(l.key);
    } else setEditing(l);
  };

  const total = totalOf(draft);
  const blocked = draftProblem(draft) || saving;
  const errorLine = error ? (
    <p className="form-error" role="alert">
      {photoErrorText(error)}
    </p>
  ) : null;
  const day = (
    <DateField
      label={P.day}
      value={draft.bought_on}
      today={today}
      onChange={(bought_on) => setDraft({ ...draft, bought_on })}
    />
  );
  const shop = <TextField label={P.shop} value={draft.shop} onChange={(s) => setDraft({ ...draft, shop: s })} />;
  const receiptField = (
    <Receipts saved={savedId ? receipts : []} queued={queued} busy={upload.isPending} onPick={pickReceipt} />
  );
  const note = (
    <TextField
      label={P.note}
      placeholder={strings.costs.purchases.noteHint}
      value={draft.note}
      onChange={(n) => setDraft({ ...draft, note: n })}
    />
  );
  const saveButton = (
    <button type="button" className="button-main" disabled={blocked} onClick={save}>
      {P.save}
    </button>
  );
  const del = view ? <DeletePurchase id={view.id} onDone={onClose} /> : null;
  const title = view ? P.one : P.add;

  if (wide) {
    const sel = draft.lines.find((l) => l.key === selected) ?? null;
    return (
      <Sheet
        open
        title={title}
        onClose={onClose}
        size="wide"
        footer={
          <>
            <span className="purchase-tot" data-testid="purchase-total">
              {P.totalIs(money(total))}
            </span>
            <button type="button" className="button-soft" onClick={onClose}>
              {strings.actions.cancel}
            </button>
            {saveButton}
          </>
        }
      >
        <div className="purchase-body">
          <div className="purchase-three">
            {day}
            {shop}
            {receiptField}
          </div>
          <div className="purchase-cols">
            <div className="stack-tight purchase-left">
              {draft.lines.length > 0 && (
                <div className="purchase-table-wrap">
                  <table className="purchase-table">
                    <thead>
                      <tr>
                        <th>{P.what}</th>
                        <th>{P.its}</th>
                        <th className="r">{P.amount}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {draft.lines.map((l) => {
                        const tag = lineTag(l, currency, { wide: true, productOf });
                        const minor = lineState(l).amountMinor;
                        return (
                          <tr key={l.key} className={l.key === selected ? "sel" : undefined}>
                            <td className="purchase-col-what">
                              <button
                                type="button"
                                className="purchase-pick"
                                aria-pressed={l.key === selected}
                                onClick={() => setSelected(l.key)}
                              >
                                {l.what || P.line}
                              </button>
                              {lineState(l).problem !== null &&
                                l.key !== selected &&
                                (l.id !== undefined || left.has(l.key)) && (
                                  <span className="purchase-flag">{P.unfinished}</span>
                                )}
                            </td>
                            <td className="purchase-col-its">
                              <span className={tag.general ? "purchase-tag gen" : "purchase-tag"} title={tag.text}>
                                {tag.text}
                              </span>
                            </td>
                            <td className="r purchase-col-amt tabular">{minor === null ? "" : money(minor)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              <button type="button" className="link-button purchase-add" onClick={addLine}>
                {P.addLine}
              </button>
              <p className="muted small purchase-hint">{P.oneLineHint}</p>
              {note}
              {errorLine}
              {del && <div className="purchase-delete-wrap">{del}</div>}
            </div>
            {sel && (
              <div className="purchase-box">
                <h3>{sel.kind === "targets" ? P.whoFor(sel.what || P.line) : sel.what || P.line}</h3>
                <LineEditor
                  key={sel.key}
                  line={sel}
                  onChange={setLine}
                  currency={currency}
                  focusWhat={sel.id === undefined && sel.what === "" && sel.amount === ""}
                />
                <button
                  type="button"
                  className="button-soft purchase-remove"
                  onClick={() => {
                    removeLine(sel.key);
                    setSelectedKey(null);
                  }}
                >
                  {P.removeLine}
                </button>
              </div>
            )}
          </div>
        </div>
      </Sheet>
    );
  }

  return (
    <Sheet open title={title} onClose={onClose} footer={saveButton}>
      <div className="purchase-body purchase-phone">
        <div className="purchase-two">
          {day}
          {shop}
        </div>
        {receiptField}
        <h3 className="purchase-h">{P.whatYouBought}</h3>
        {draft.lines.map((l) => {
          const tag = lineTag(l, currency, { productOf });
          const minor = lineState(l).amountMinor;
          return (
            <button key={l.key} type="button" className="purchase-line" onClick={() => setEditing(l)}>
              <span className="purchase-line-t">
                <span>{l.what || P.line}</span>
                <span>{minor === null ? "" : money(minor)}</span>
              </span>
              <span className={tag.general ? "purchase-tag gen" : "purchase-tag"}>{tag.text}</span>
            </button>
          );
        })}
        <button type="button" className="link-button purchase-add" onClick={addLine}>
          {P.addLine}
        </button>
        <div className="purchase-sum" data-testid="purchase-total">
          <span>{P.total}</span>
          <span>{money(total)}</span>
        </div>
        <p className="muted small">{P.oneLineHint}</p>
        {note}
        {errorLine}
        {del}
      </div>
      {editing && (
        <LineSheet
          key={editing.key}
          line={editing}
          currency={currency}
          onClose={() => setEditing(null)}
          onRemove={() => {
            removeLine(editing.key);
            setEditing(null);
          }}
          onDone={(l) => {
            setLine(l);
            setEditing(null);
          }}
        />
      )}
    </Sheet>
  );
}

/** Deleting asks once; its lines, shares and receipts go with it. */
function DeletePurchase({ id, onDone }: { id: string; onDone: () => void }) {
  const del = useDeletePurchase(id);
  const [asking, setAsking] = useState(false);
  if (!asking)
    return (
      <button type="button" className="button-danger" onClick={() => setAsking(true)}>
        {P.delete}
      </button>
    );
  return (
    <div className="card stack-tight">
      <p>{P.deleteAsk}</p>
      {del.error && (
        <p className="form-error" role="alert">
          {errorText(del.error)}
        </p>
      )}
      <button
        type="button"
        className="button-danger"
        disabled={del.isPending}
        onClick={() => del.mutate(undefined, { onSuccess: onDone })}
      >
        {P.deleteConfirm}
      </button>
      <button type="button" className="button-soft" onClick={() => setAsking(false)}>
        {strings.actions.cancel}
      </button>
    </div>
  );
}

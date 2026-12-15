import {
  type CareKind,
  doseAtLitres,
  NUTRIENT_CARE_KINDS,
  ONE_TAP_KINDS,
  type ProductRole,
  type ProductView,
  ROLES_FOR,
  smallUnit,
  type UseTarget,
  type UseView,
} from "@rhizel/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import { useDose, useProducts, useUses } from "../../api/gearQueries";
import { useExtras } from "../../extras";
import { strings } from "../../strings";
import { Icon } from "../icons";
import { Stepper } from "../Stepper";
import { ProductPicker } from "./ProductPicker";

const U = strings.gear.used;

export type UseRow = { product_id: string; amount: number };
type Prefill = { rows: UseRow[]; how: string };
type UseScope = { type: UseTarget; id: string };

/** Typed as you go: the last product and amount on this scope come pre-picked. */
const TYPED: readonly ProductRole[] = ["ph_down", "ph_up", "sanitiser", "pest", "medium"];

/** The roles a care kind offers first (the owner's table); kinds not in it offer everything under "Everything else". */
export function rolesForKind(kind: CareKind): readonly ProductRole[] {
  if (kind === "reservoir_change") return [...ROLES_FOR.nutrient_care, ...ROLES_FOR.clean];
  if (NUTRIENT_CARE_KINDS.includes(kind) || kind === "ec_adjust") return ROLES_FOR.nutrient_care;
  if (kind === "ph_adjust") return ROLES_FOR.ph;
  if (kind === "clean") return ROLES_FOR.clean;
  if (kind === "treat") return ROLES_FOR.treat;
  if (kind === "repot") return ROLES_FOR.medium;
  return [];
}

/** One-tap kinds whose toast offers What you used: those with roles of their own (not check, rotate, mist…). */
const offersUsage = (kind: CareKind) => ONE_TAP_KINDS.includes(kind) && rolesForKind(kind).length > 0;

/**
 * `offersUsage`, and the shelf as cached has a product on it: with an empty shelf the toast doesn't offer it. A shelf
 * not loaded yet still offers it (the sheet then points to the shelf).
 */
export function useOffersUsage(): (kind: CareKind) => boolean {
  const qc = useQueryClient();
  const { supplies } = useExtras();
  return (kind) => {
    if (!supplies || !offersUsage(kind)) return false;
    const cached = qc
      .getQueriesData<ProductView[]>({ queryKey: ["products", "list"] })
      .flatMap(([, data]) => (data ? [data] : []));
    return cached.length === 0 || cached.some((list) => list.some((p) => p.archived_at === null));
  };
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const amountText = (n: number, unit: string) => `${round1(n)} ${unit}`;
const unitOf = (p: ProductView | undefined) => (p ? smallUnit(p.unit) : "ml");
/** The prefill's line still says something true: a row is still at its prefilled amount. */
const describes = (value: readonly UseRow[], prefilled: readonly UseRow[]) =>
  value.some((r) => prefilled.some((p) => p.product_id === r.product_id && p.amount === r.amount));

/**
 * The rows as shown: the prefill until the grower changes them. After that a row still at its prefilled amount keeps
 * following the prefill (new litres rescale it); a row the grower set or added stays as they left it.
 */
export function useUseRows(prefill: readonly UseRow[]): [UseRow[], (rows: UseRow[]) => void] {
  const [own, setOwn] = useState<UseRow[] | null>(null);
  const [edited, setEdited] = useState<ReadonlySet<string>>(new Set());
  const follow = (r: UseRow) =>
    edited.has(r.product_id) ? r : (prefill.find((p) => p.product_id === r.product_id) ?? r);
  const rows = own ? own.map(follow) : [...prefill];
  const set = (next: UseRow[]) => {
    const changed = next.filter((r) => rows.find((x) => x.product_id === r.product_id)?.amount !== r.amount);
    if (changed.length) setEdited(new Set([...edited, ...changed.map((r) => r.product_id)]));
    setOwn(next);
  };
  return [rows, set];
}

/** The last use on `recent` of a product with one of `roles` that is still on the shelf. */
export function lastTyped(recent: readonly UseView[], products: readonly ProductView[], roles: readonly ProductRole[]) {
  return recent.find((u) => {
    const p = products.find((x) => x.id === u.product_id);
    return p && p.archived_at === null && roles.includes(p.product_role);
  });
}

/**
 * What to put in the rows before the grower touches them. Nutrient kinds: the dose (the last log's set × litres,
 * with the line saying how). Typed roles: the last product and amount used on this scope.
 */
export function useUsePrefill({
  scope,
  kind,
  roles,
  litres,
  enabled = true,
}: {
  scope?: UseScope;
  kind?: CareKind;
  roles: readonly ProductRole[];
  litres?: number;
  enabled?: boolean;
}): { prefill?: Prefill; recent: UseView[]; doseLitres?: number } {
  const products = useProducts({ include_archived: true });
  const on = enabled && !!scope && (products.data?.length ?? 0) > 0;
  const uses = useUses(scope ?? { type: "system", id: "" }, on);
  const nutrient = !!kind && NUTRIENT_CARE_KINDS.includes(kind);
  const careScope =
    scope && scope.type !== "batch" && scope.type !== "equipment" ? { type: scope.type, id: scope.id } : undefined;
  const dose = useDose(careScope ?? { type: "system", id: "" }, kind, on && nutrient && !!careScope);
  const recent = uses.data ?? [];
  const all = products.data ?? [];
  let prefill: Prefill | undefined;
  if (nutrient && dose.data) {
    const d = litres !== undefined ? doseAtLitres(dose.data, litres) : dose.data;
    const per = d.items
      .filter((i) => i.per_l !== null)
      .map((i) => `${i.name} ${i.per_l} ${unitOf(all.find((p) => p.id === i.product_id))}/L`)
      .join(", ");
    prefill = {
      rows: d.items.filter((i) => i.amount > 0).map((i) => ({ product_id: i.product_id, amount: round1(i.amount) })),
      how: d.items.length ? [U.same, per ? U.dose(d.litres, d.stage, per) : null].filter(Boolean).join(" ") : "",
    };
  } else if (!nutrient && scope) {
    const last = lastTyped(
      recent,
      all,
      roles.filter((r) => TYPED.includes(r)),
    );
    if (last)
      prefill = {
        rows: [{ product_id: last.product_id, amount: last.amount }],
        how: U.lastTimeOn(U.where[scope.type], amountText(last.amount, last.unit)),
      };
  }
  return { prefill, recent, doseLitres: dose.data?.litres };
}

/** − / + in steps that suit the amount: tenths for a few ml of pH down, fives for a big dose. */
const stepFor = (v: number, unit: string) => (unit === "pcs" ? 1 : v < 2 ? 0.1 : v < 10 ? 0.5 : v < 50 ? 1 : 5);
/** A typed amount: a number above 0 (a comma works as the decimal point), else null. */
const parseAmount = (s: string) => {
  const n = Number(s.trim().replace(",", "."));
  return s.trim() !== "" && Number.isFinite(n) && n > 0 && n <= 100000 ? n : null;
};

function UseLine({
  row,
  product,
  onChange,
  onRemove,
}: {
  row: UseRow;
  product?: ProductView;
  onChange: (amount: number) => void;
  onRemove: () => void;
}) {
  const name = product?.name ?? U.product;
  const unit = unitOf(product);
  const min = unit === "pcs" ? 1 : 0.1;
  const down = stepFor(row.amount - 0.001, unit);
  const up = stepFor(row.amount, unit);
  // What the grower is typing; null shows the amount itself. A bad entry keeps the last good amount.
  const [text, setText] = useState<string | null>(null);
  const bad = text !== null && parseAmount(text) === null;
  const step = (n: number) => {
    setText(null);
    onChange(n);
  };
  return (
    <div className="use-line" role="group" aria-label={name}>
      <span className="use-line-name">{name}</span>
      <button
        type="button"
        className="use-step"
        aria-label={`Less ${U.amount(name)}`}
        disabled={row.amount <= min}
        onClick={() => step(Math.max(min, round1(row.amount - down)))}
      >
        −
      </button>
      <span className={`use-amount tabular${bad ? " use-amount-bad" : ""}`}>
        <input
          className="use-amount-input"
          inputMode="decimal"
          aria-label={U.amount(name)}
          aria-invalid={bad || undefined}
          title={bad ? U.amountBad : undefined}
          value={text ?? String(round1(row.amount))}
          onChange={(e) => {
            setText(e.target.value);
            const n = parseAmount(e.target.value);
            if (n !== null) onChange(n);
          }}
          onBlur={() => setText(null)}
        />
      </span>
      <output className="visually-hidden" aria-live="polite">
        {amountText(row.amount, unit)}
      </output>
      <button
        type="button"
        className="use-step"
        aria-label={`More ${U.amount(name)}`}
        onClick={() => step(round1(row.amount + up))}
      >
        +
      </button>
      <small className="use-unit">{unit}</small>
      <button type="button" className="use-remove" aria-label={`${U.remove} ${name}`} onClick={onRemove}>
        <Icon name="close" size={18} />
      </button>
    </div>
  );
}

/**
 * "What you used" inside a log's sheet: rows of product + amount (in the small unit), a remove per row and Add
 * product. Folded to one line when nothing is prefilled; with an empty shelf that line goes to Places › Shelf.
 */
export function UsageSection({
  roles,
  value,
  onChange,
  prefill,
  litres,
  recent = [],
  folded = true,
  heading = true,
  onLeave,
}: {
  roles: readonly ProductRole[];
  value: UseRow[];
  onChange: (rows: UseRow[]) => void;
  /** Shown once: its line stays while the rows are as prefilled. */
  prefill?: Prefill;
  /** Jars, pots and vessels on fertilize and change water. */
  litres?: { value: number; onChange: (n: number) => void };
  recent?: readonly UseView[];
  /** Start as the one line when there's nothing in it (inside a log's sheet); the sheet of its own starts open. */
  folded?: boolean;
  /** "What you used" above the rows; off where the sheet's title already says it. */
  heading?: boolean;
  /** Called when the empty shelf's line goes to the shelf, so a sheet that outlives the page can close. */
  onLeave?: () => void;
}) {
  const products = useProducts({ include_archived: true });
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  if (!products.data) return null;
  const all = products.data;
  const onShelf = all.filter((p) => p.archived_at === null);
  const pickable = onShelf.filter((p) => !value.some((r) => r.product_id === p.id));

  if (value.length === 0 && onShelf.length === 0)
    return (
      <Link className="link-button use-fold" to="/places?tab=shelf" onClick={onLeave}>
        {U.addLine}
      </Link>
    );
  if (value.length === 0 && folded && !open)
    return (
      <button
        type="button"
        className="link-button use-fold"
        onClick={() => {
          setOpen(true);
          setPicking(true);
        }}
      >
        {U.addLine}
      </button>
    );

  const set = (i: number, row: UseRow | null) =>
    onChange(row ? value.map((r, j) => (j === i ? row : r)) : value.filter((_, j) => j !== i));
  const pick = (p: ProductView) => {
    const last = recent.find((u) => u.product_id === p.id);
    onChange([...value, { product_id: p.id, amount: last?.amount ?? 1 }]);
    setPicking(false);
  };

  return (
    <section className="use-section" aria-label={U.title}>
      {heading && <div className="field-label">{U.title}</div>}
      {litres && (
        <Stepper
          id="use-litres"
          label={U.litres}
          value={litres.value}
          onChange={litres.onChange}
          step={0.5}
          min={0.5}
          max={500}
          decimals={1}
          unit="L"
        />
      )}
      {value.map((row, i) => (
        <UseLine
          key={row.product_id}
          row={row}
          product={all.find((p) => p.id === row.product_id)}
          onChange={(amount) => set(i, { ...row, amount })}
          onRemove={() => set(i, null)}
        />
      ))}
      {prefill?.how && describes(value, prefill.rows) && <p className="use-how">{prefill.how}</p>}
      {pickable.length > 0 && (
        <button
          type="button"
          className="link-button use-add"
          aria-expanded={picking}
          onClick={() => setPicking(!picking)}
        >
          <Icon name="plus" size={16} />
          {U.addProduct}
        </button>
      )}
      {picking && pickable.length > 0 && (
        <ProductPicker
          products={onShelf}
          roles={roles}
          recent={recent}
          exclude={value.map((r) => r.product_id)}
          onPick={pick}
        />
      )}
    </section>
  );
}

import {
  containerWord,
  type LineView,
  type LinkType,
  type ProductRole,
  type ProductUnit,
  type PurchaseInput,
  type PurchaseLineInput,
  type PurchaseView,
  type ShareTarget,
  SplitError,
  type SplitMode,
  splitShares,
} from "@rhizel/shared";
import { browserLocale, formatMoney, moneyInput, parseMoney } from "../../money";
import { strings } from "../../strings";

const P = strings.costs.purchases;

/** What a line is, as the "It's" chips say it. */
export const LINE_KINDS = ["targets", "shelf", "packet", "equipment", "plant", "general"] as const;
export type LineKind = (typeof LINE_KINDS)[number];
type Linked = Exclude<LineKind, "targets" | "general">;
const LINK_OF: Record<Linked, LinkType> = {
  shelf: "product",
  packet: "packet",
  equipment: "equipment",
  plant: "plant",
};
const KIND_OF: Record<LinkType, Linked> = {
  product: "shelf",
  packet: "packet",
  equipment: "equipment",
  plant: "plant",
};

/** `room`: the room it is in, shown under its name in the split. */
export type DraftTarget = { type: ShareTarget; id: string; name: string; room?: string; typed: string };
export type DraftLine = {
  /** Stable React key; `id` is the server's, for lines that exist. */
  key: string;
  id?: string;
  what: string;
  /** As typed ("54,00"). */
  amount: string;
  kind: LineKind;
  mode: SplitMode;
  targets: DraftTarget[];
  /** `role` and `unit` are the product's, for a shelf line (they pick the word: bags, bottles, packs). */
  link: { id: string; name: string; unit?: ProductUnit; role?: ProductRole } | null;
  quantity: string;
};
export type Draft = { bought_on: string; shop: string; note: string; lines: DraftLine[] };

let keys = 0;
const newKey = () => `line-${++keys}`;

export const blankLine = (): DraftLine => ({
  key: newKey(),
  what: "",
  amount: "",
  kind: "general",
  mode: "even",
  targets: [],
  link: null,
  quantity: "1",
});
/** A new purchase starts with one blank line, ready to type into. */
export const blankDraft = (today: string): Draft => ({ bought_on: today, shop: "", note: "", lines: [blankLine()] });

/** 5400 → "54,00" (no sign, no grouping), for a box to edit. */
export const moneyText = (minor: number) => moneyInput(minor, browserLocale());
const numberText = (n: number) =>
  new Intl.NumberFormat(browserLocale(), { useGrouping: false, maximumFractionDigits: 4 }).format(n);

/** What a target box holds when the split mode changes to `mode`. */
export const typedFor = (mode: SplitMode) => (mode === "ratio" ? "1" : "");

function lineFromView(l: LineView): DraftLine {
  const split = l.split;
  return {
    key: newKey(),
    id: l.id,
    what: l.what,
    amount: moneyText(l.amount_minor),
    kind: l.link ? KIND_OF[l.link.type] : split ? "targets" : "general",
    mode: split?.mode ?? "even",
    targets: (split?.targets ?? []).map((t) => ({
      type: t.type,
      id: t.id,
      name: t.name,
      room: t.room ?? "",
      typed:
        split?.mode === "even" || t.typed === null
          ? typedFor(split?.mode ?? "even")
          : split?.mode === "amount"
            ? moneyText(t.typed)
            : numberText(t.typed),
    })),
    link: l.link ? { id: l.link.id, name: l.link.name } : null,
    quantity: String(l.quantity),
  };
}

export const draftFromView = (v: PurchaseView): Draft => ({
  bought_on: v.bought_on,
  shop: v.shop ?? "",
  note: v.note ?? "",
  lines: v.lines.map(lineFromView),
});

/** "", "2", "1,5" → a number (up to 4 decimal places, what the server keeps); junk → NaN (the split then fails). An empty box counts as 0. */
const typedNumber = (mode: SplitMode, s: string): number => {
  if (s.trim() === "") return 0;
  if (mode === "amount") return parseMoney(s, browserLocale()) ?? Number.NaN;
  const t = s.trim().replace(",", ".");
  return /^\d+(\.\d{1,4})?$/.test(t) ? Number(t) : Number.NaN;
};

const quantityOf = (s: string) => (/^\d+$/.test(s.trim()) ? Number(s.trim()) : Number.NaN);

export type LineState = {
  amountMinor: number | null;
  /** One per target, when the split adds up. */
  shares: number[] | null;
  splitError: string | null;
  /** Why the line can't be saved yet; null when it can. */
  problem: string | null;
};

export function lineState(l: DraftLine): LineState {
  const amountMinor = l.amount.trim() === "" ? null : parseMoney(l.amount, browserLocale());
  let shares: number[] | null = null;
  let splitError: string | null = null;
  if (l.kind === "targets" && l.targets.length > 0) {
    try {
      shares = splitShares(
        amountMinor ?? 0,
        l.mode,
        l.targets.map((t) => typedNumber(l.mode, t.typed)),
      );
    } catch (e) {
      if (!(e instanceof SplitError)) throw e;
      splitError = e.message;
    }
  }
  const q = quantityOf(l.quantity);
  const problem =
    amountMinor === null
      ? P.amount
      : l.kind === "targets"
        ? l.targets.length === 0
          ? P.needsTarget
          : splitError
        : l.kind === "general"
          ? null
          : !l.link
            ? P.choose
            : l.kind === "shelf" && !(q >= 1 && q <= 1000)
              ? P.howMany
              : null;
  return { amountMinor, shares, splitError, problem };
}

/** The ratio a split works out to, for the hint: "2 : 1 : 1". Whole numbers are cut down by their common factor. */
export function ratioText(l: DraftLine, shares: number[] | null): string {
  const nums =
    l.mode === "even"
      ? l.targets.map(() => 1)
      : l.mode === "amount"
        ? (shares ?? [])
        : l.targets.map((t) => typedNumber(l.mode, t.typed));
  if (nums.length > 0 && nums.every((n) => Number.isInteger(n) && n > 0)) {
    const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
    const g = nums.reduce(gcd);
    return nums.map((n) => n / g).join(" : ");
  }
  return nums.map((n) => (Number.isFinite(n) ? numberText(n) : "?")).join(" : ");
}

/** "Monstera A", "Monstera B", "Monstera C" → "Monstera A, B, C" (a shared first part said once). */
export function namesText(names: string[]): string {
  if (names.length < 2) return names.join("");
  const first = names[0]!;
  const cut = first.lastIndexOf(" ");
  const prefix = cut > 0 ? first.slice(0, cut + 1) : "";
  if (prefix && names.every((n) => n.startsWith(prefix) && n.length > prefix.length))
    return [first, ...names.slice(1).map((n) => n.slice(prefix.length))].join(", ");
  return names.join(", ");
}

/**
 * The tag under a line: "For Monstera A, B, C · 2 : 1 : 1" (wide: without "For"), "Shelf: Soil · 1 bag", "General".
 * `productOf` finds a shelf product's role and unit for lines loaded from the server.
 */
export function lineTag(
  l: DraftLine,
  currency: string,
  {
    wide = false,
    productOf,
  }: { wide?: boolean; productOf?: (productId: string) => { role: ProductRole; unit: ProductUnit } | undefined } = {},
): { text: string; general: boolean } {
  if (l.kind === "general") return { text: P.general, general: true };
  if (l.kind === "targets") {
    if (l.targets.length === 0) return { text: P.for.targets, general: false };
    const s = lineState(l);
    const how =
      l.mode === "even"
        ? P.evenShort
        : l.mode === "amount" && s.shares
          ? s.shares.map((m) => formatMoney(m, currency)).join(" : ")
          : l.mode === "percent"
            ? l.targets.map((t) => `${numberText(typedNumber("percent", t.typed))} %`).join(" : ")
            : ratioText(l, s.shares);
    const names = namesText(l.targets.map((t) => t.name));
    return { text: wide ? P.targetsTag(names, how) : P.forTargets(names, how), general: false };
  }
  if (!l.link) return { text: P.for[l.kind], general: false };
  if (l.kind === "shelf") {
    const known = productOf?.(l.link.id);
    const unit = l.link.unit ?? known?.unit;
    const role = l.link.role ?? known?.role;
    // Unknown product: packs.
    const word = unit ? containerWord(role ?? "other", unit) : "pack";
    return { text: P.shelfLine(l.link.name, P.container(quantityOf(l.quantity) || 1, word)), general: false };
  }
  return { text: `${P.for[l.kind]}: ${l.link.name}`, general: false };
}

export const draftProblem = (d: Draft): boolean => d.lines.length === 0 || d.lines.some((l) => lineState(l).problem);
export const totalOf = (d: Draft) => d.lines.reduce((n, l) => n + (lineState(l).amountMinor ?? 0), 0);

function lineInput(l: DraftLine, fallbackWhat: string): PurchaseLineInput {
  const s = lineState(l);
  // link and split always sent: a kept line keeps any field a PATCH leaves out.
  const base: PurchaseLineInput = {
    ...(l.id ? { id: l.id } : {}),
    what: l.what.trim() || fallbackWhat,
    amount_minor: s.amountMinor ?? 0,
    quantity: l.kind === "shelf" ? quantityOf(l.quantity) : 1,
    link: null,
    split: null,
  };
  if (l.kind === "targets")
    return {
      ...base,
      split: {
        mode: l.mode,
        targets: l.targets.map((t) => ({
          type: t.type,
          id: t.id,
          ...(l.mode === "even" ? {} : { typed: typedNumber(l.mode, t.typed) }),
        })),
      },
    };
  if (l.kind !== "general" && l.link) return { ...base, link: { type: LINK_OF[l.kind], id: l.link.id } };
  return base;
}

/** The body to POST (or PATCH: lines replace the old ones, kept ones by id). A blank "what" takes the shop's name. */
export function draftInput(d: Draft): PurchaseInput {
  const fallback = d.shop.trim() || P.one;
  return {
    bought_on: d.bought_on,
    shop: d.shop.trim(),
    note: d.note.trim(),
    lines: d.lines.map((l) => lineInput(l, fallback)),
  };
}

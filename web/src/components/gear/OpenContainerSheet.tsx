import {
  type ContainerView,
  containerWord,
  type ProductContainerInput,
  type ProductView,
  toSmall,
  type UseView,
} from "@rhizel/shared";
import type { ReactNode } from "react";
import { type UnopenedLine, useUnopened } from "../../api/costQueries";
import { useOpenContainer, useSetContainerPrice } from "../../api/gearQueries";
import { browserLocale, formatMoney, useCurrency } from "../../money";
import { strings } from "../../strings";
import { useToday } from "../care/careWords";
import { currentLine, ItsPrice, type PricePick, pickBody, pickedPrice, pickOk } from "../costs/ItsPrice";
import { DateField } from "../DateField";
import { NumberField, num, str } from "../fields";
import { loadErrorText, SaveForm } from "../SaveForm";
import { Skeleton } from "../Skeleton";

const S = strings.gear.product;
const P = strings.costs.price;

/** `day` null until picked so it follows Settings' today; `pick` null lets the server take the oldest unopened line. */
type Values = { size: string; day: string | null; pick: PricePick | null; typed: string };

const sizeOk = (v: Values) => (num(v.size) ?? 0) > 0 && Number.isFinite(num(v.size));
/** The oldest unopened line, else no price. */
const defaultPick = (lines: UnopenedLine[]): PricePick => (lines[0] ? `line:${lines[0].line_id}` : "none");
const oldestFirst = (lines: UnopenedLine[]) => [...lines].sort((a, b) => a.bought_on.localeCompare(b.bought_on));

/** "Each use of this bottle costs its share: 40 ml of 5 L = 0,71 zł." from the last use, when there is one. */
function EachUse({
  product,
  use,
  size,
  price,
}: {
  product: ProductView;
  use: UseView | undefined;
  size: number | undefined;
  price: number | null;
}) {
  const currency = useCurrency();
  if (!use || !size || !(size > 0) || price === null) return null;
  const n = (x: number) => new Intl.NumberFormat(browserLocale(), { maximumFractionDigits: 2 }).format(x);
  const cost = (use.amount / toSmall(size, product.unit)) * price;
  return (
    <p className="muted small" data-testid="each-use">
      {P.eachUse(
        containerWord(product.product_role, product.unit),
        `${n(use.amount)} ${use.unit}`,
        `${n(size)} ${strings.gear.units[product.unit]}`,
        formatMoney(Math.round(cost), currency),
      )}
    </p>
  );
}

/**
 * "Opened a new one": the size (as last time), the day (today) and its price: the oldest unopened line from a
 * purchase (preselected), a typed price (adds a purchase), or no price. Starts % left again from full.
 * The price choice joins the form once the unopened lines are in; if they can't load it stays out.
 */
export function OpenContainerSheet({
  product,
  onDone,
  renderLayout,
}: {
  product: ProductView & { recent_uses?: UseView[] };
  onDone: () => void;
  renderLayout?: (body: ReactNode, actions: ReactNode) => ReactNode;
}) {
  const unopened = useUnopened(product.id);
  const open = useOpenContainer(product.id);
  const today = useToday();
  const lines = unopened.data ? oldestFirst(unopened.data) : null;
  return (
    <SaveForm<Values>
      initial={{ size: str(product.container?.size), day: null, pick: null, typed: "" }}
      submitLabel={S.save}
      renderLayout={renderLayout}
      canSubmit={(v) => sizeOk(v) && (v.pick === null || pickOk(v.pick, v.typed))}
      onSaved={onDone}
      onSave={(v) => {
        const body: ProductContainerInput = {
          size: num(v.size)!,
          opened_on: v.day ?? today,
          ...(v.pick !== null && pickBody(v.pick, v.typed)),
        };
        return open.mutateAsync(body);
      }}
      render={(v, set) => {
        if (!lines) return <SizeAndDay v={v} set={set} product={product} today={today} />;
        const pick = v.pick ?? defaultPick(lines);
        return (
          <>
            <SizeAndDay v={v} set={set} product={product} today={today} />
            <ItsPrice
              lines={lines}
              pick={pick}
              typed={v.typed}
              onPick={(p) => set({ ...v, pick: p })}
              onTyped={(typed) => set({ ...v, typed })}
            />
            <EachUse
              product={product}
              use={product.recent_uses?.[0]}
              size={num(v.size)}
              price={pickedPrice(pick, v.typed, lines)}
            />
          </>
        );
      }}
    />
  );
}

/** Size and Opened side by side (board PhoneOpenNew). */
function SizeAndDay({
  v,
  set,
  product,
  today,
}: {
  v: Values;
  set: (v: Values) => void;
  product: ProductView;
  today: string;
}) {
  return (
    <div className="money-two">
      <NumberField
        label={S.containerSize}
        required
        unit={strings.gear.units[product.unit]}
        decimal
        value={v.size}
        onChange={(size) => set({ ...v, size })}
      />
      <DateField label={S.openedOn} value={v.day ?? today} today={today} onChange={(day) => set({ ...v, day })} />
    </div>
  );
}

type PriceValues = { pick: PricePick; typed: string };

/**
 * The price of a container already open (the one on the shelf): its line now, the lines with one still to open, a
 * typed price, or no price. "Change" on the product page opens it.
 */
export function ContainerPriceSheet({
  product,
  container,
  onDone,
  renderLayout,
}: {
  product: ProductView & { recent_uses?: UseView[] };
  container: ContainerView;
  onDone: () => void;
  renderLayout?: (body: ReactNode, actions: ReactNode) => ReactNode;
}) {
  const unopened = useUnopened(product.id);
  const set = useSetContainerPrice(product.id, container.id);
  const now = container.price;
  const lines = unopened.data
    ? oldestFirst([...(now ? [currentLine(now)] : []), ...unopened.data.filter((l) => l.line_id !== now?.line_id)])
    : null;
  if (!lines) {
    // Loading (Try again too: the query goes back to loading): a skeleton. Failed, or waiting for a connection: a
    // plain line and Try again, never an endless skeleton.
    if (unopened.isLoading) return <Skeleton kind="rows" rows={3} />;
    return (
      <div className="stack-tight">
        <p className="form-error" role="alert">
          {unopened.error ? loadErrorText(unopened.error) : strings.errors.offline}
        </p>
        <button type="button" className="button-soft" onClick={() => void unopened.refetch()}>
          {strings.actions.tryAgain}
        </button>
      </div>
    );
  }
  return (
    <SaveForm<PriceValues>
      initial={{ pick: now ? `line:${now.line_id}` : "none", typed: "" }}
      submitLabel={S.save}
      renderLayout={renderLayout}
      canSubmit={(v) => pickOk(v.pick, v.typed)}
      onSaved={onDone}
      onSave={(v) => set.mutateAsync(pickBody(v.pick, v.typed))}
      render={(v, setV) => (
        <>
          <ItsPrice
            lines={lines}
            pick={v.pick}
            typed={v.typed}
            nextLabel={false}
            onPick={(pick) => setV({ ...v, pick })}
            onTyped={(typed) => setV({ ...v, typed })}
          />
          <EachUse
            product={product}
            use={product.recent_uses?.[0]}
            size={container.size}
            price={pickedPrice(v.pick, v.typed, lines)}
          />
        </>
      )}
    />
  );
}

import type { ProductView } from "@rhizel/shared";
import { useOpenContainer } from "../../api/gearQueries";
import { strings } from "../../strings";
import { useToday } from "../care/careWords";
import { DateField } from "../DateField";
import { NumberField, num, str } from "../fields";
import { SaveForm } from "../SaveForm";

const S = strings.gear.product;

/** "Opened a new one": the size (as last time) and the day (today). Starts % left again from full. */
export function OpenContainerSheet({ product, onDone }: { product: ProductView; onDone: () => void }) {
  const open = useOpenContainer(product.id);
  const today = useToday();
  return (
    <SaveForm
      initial={{ size: str(product.container?.size), day: today }}
      submitLabel={S.save}
      canSubmit={(v) => (num(v.size) ?? 0) > 0 && Number.isFinite(num(v.size))}
      onSaved={onDone}
      onSave={(v) => open.mutateAsync({ size: num(v.size)!, opened_on: v.day })}
      render={(v, set) => (
        <>
          <NumberField
            label={S.containerSize}
            hint={strings.gear.units[product.unit]}
            decimal
            value={v.size}
            onChange={(size) => set({ ...v, size })}
          />
          <DateField label={S.openedOn} value={v.day} today={today} onChange={(day) => set({ ...v, day })} />
        </>
      )}
    />
  );
}

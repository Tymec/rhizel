import type { ProductRole, ProductView } from "@rhizel/shared";
import { strings } from "../../strings";
import { SelectField } from "../fields";

/** pH adjust's product from the shelf: None, then pH down / pH up, then everything else. */
export function PhProductSelect({
  products,
  roles,
  value,
  onChange,
}: {
  products: readonly ProductView[];
  roles: readonly ProductRole[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <SelectField label={strings.care.product} value={value} onChange={onChange}>
      <option value="">{strings.gear.used.none}</option>
      {[...roles, null].map((r) => {
        const group = products.filter((p) => (r ? p.product_role === r : !roles.includes(p.product_role)));
        return (
          group.length > 0 && (
            <optgroup key={r ?? "rest"} label={r ? strings.gear.roles[r] : strings.gear.used.others}>
              {group.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </optgroup>
          )
        );
      })}
    </SelectField>
  );
}

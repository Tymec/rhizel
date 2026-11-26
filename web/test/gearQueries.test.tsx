import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { useDose, useEquipment, usePatchProduct, useProducts, useSetLogUses } from "../src/api/gearQueries";
import { EQUIPMENT_ID, equipment, PRODUCT_ID, product, ROOM, SYS_ID } from "./fixtures";
import { mockApi, renderAt } from "./render";

function Probe() {
  const products = useProducts({ include_archived: true });
  const gear = useEquipment({ location_id: ROOM.id, include_retired: true });
  const dose = useDose({ type: "system", id: SYS_ID }, 10);
  const set = useSetLogUses();
  const patch = usePatchProduct(PRODUCT_ID);
  return (
    <>
      <p>{products.data?.map((p) => p.name).join(",")}</p>
      <p>{gear.data?.map((e) => e.id).join(",")}</p>
      <p>{dose.data ? `${dose.data.litres} L` : ""}</p>
      <button type="button" onClick={() => set.mutate({ maintenance_id: SYS_ID, uses: [] })}>
        Set
      </button>
      <button type="button" onClick={() => patch.mutate({ dose_per_l: 5 })}>
        Patch
      </button>
    </>
  );
}

describe("gear queries", () => {
  it("sends the filters the routes expect and refetches products after a use change", async () => {
    let products = 0;
    let doses = 0;
    const calls = mockApi({
      "GET /api/products": () => {
        products++;
        return [product()];
      },
      "GET /api/equipment": [equipment()],
      "GET /api/dose": () => {
        doses++;
        return { litres: 10, stage: null, items: [] };
      },
      "PUT /api/uses": [],
      [`PATCH /api/products/${PRODUCT_ID}`]: product(),
    });
    renderAt(<Probe />, { path: "/", url: "/" });
    expect(await screen.findByText("Part A")).toBeInTheDocument();
    expect(await screen.findByText(EQUIPMENT_ID)).toBeInTheDocument();
    expect(await screen.findByText("10 L")).toBeInTheDocument();
    const urls = vi.mocked(fetch).mock.calls.map((c) => String(c[0]));
    expect(urls).toContain("/api/products?include_archived=true");
    expect(urls).toContain(`/api/equipment?location_id=${ROOM.id}&include_retired=true`);
    expect(urls).toContain(`/api/dose?scope_type=system&scope_id=${SYS_ID}&litres=10`);
    expect(products).toBe(1);
    await userEvent.click(screen.getByRole("button", { name: "Set" }));
    await vi.waitFor(() => expect(products).toBe(2));
    await vi.waitFor(() => expect(doses).toBe(2));
    await userEvent.click(screen.getByRole("button", { name: "Patch" }));
    await vi.waitFor(() => expect(doses).toBe(3));
    expect(calls.some((c) => c.method === "PATCH" && c.path === `/api/products/${PRODUCT_ID}`)).toBe(true);
    expect(calls.some((c) => c.method === "PUT" && c.path === "/api/uses")).toBe(true);
  });
});

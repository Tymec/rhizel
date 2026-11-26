import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { useDose, useEquipment, usePatchProduct, useProducts, useSetLogUses } from "../src/api/gearQueries";
import { useAddTreatment } from "../src/api/plantQueries";
import { useCreateBatch } from "../src/api/propagationQueries";
import { useCreateSystem } from "../src/api/queries";
import { EQUIPMENT_ID, equipment, PRODUCT_ID, product, ROOM, SYS_ID } from "./fixtures";
import { mockApi, renderAt } from "./render";

function Probe() {
  const products = useProducts({ include_archived: true });
  const gear = useEquipment({ location_id: ROOM.id, include_retired: true });
  const dose = useDose({ type: "system", id: SYS_ID });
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
    expect(urls).toContain(`/api/dose?scope_type=system&scope_id=${SYS_ID}`);
    expect(products).toBe(1);
    await userEvent.click(screen.getByRole("button", { name: "Set" }));
    await vi.waitFor(() => expect(products).toBe(2));
    await vi.waitFor(() => expect(doses).toBe(2));
    await userEvent.click(screen.getByRole("button", { name: "Patch" }));
    await vi.waitFor(() => expect(doses).toBe(3));
    expect(calls.some((c) => c.method === "PATCH" && c.path === `/api/products/${PRODUCT_ID}`)).toBe(true);
    expect(calls.some((c) => c.method === "PUT" && c.path === "/api/uses")).toBe(true);
  });

  it("a sowing, a treatment and a new system refetch the shelf: they can carry uses", async () => {
    let products = 0;
    mockApi({
      "GET /api/products": () => {
        products++;
        return [product()];
      },
      "POST /api/seed-batches": { id: "b1" },
      "POST /api/plants/p1/health-issues/i1/treatments": { id: "t1" },
      "POST /api/systems": { id: SYS_ID },
    });
    function Writes() {
      const shelf = useProducts();
      const batch = useCreateBatch();
      const treat = useAddTreatment("p1");
      const sys = useCreateSystem();
      return (
        <>
          <p>{shelf.data?.length ? "shelf" : ""}</p>
          <button type="button" onClick={() => batch.mutate({} as never)}>
            Sow
          </button>
          <button type="button" onClick={() => treat.mutate({ issueId: "i1", what: "Neem" })}>
            Treat
          </button>
          <button type="button" onClick={() => sys.mutate({} as never)}>
            System
          </button>
        </>
      );
    }
    renderAt(<Writes />, { path: "/", url: "/" });
    expect(await screen.findByText("shelf")).toBeInTheDocument();
    expect(products).toBe(1);
    await userEvent.click(screen.getByRole("button", { name: "Sow" }));
    await vi.waitFor(() => expect(products).toBe(2));
    await userEvent.click(screen.getByRole("button", { name: "Treat" }));
    await vi.waitFor(() => expect(products).toBe(3));
    await userEvent.click(screen.getByRole("button", { name: "System" }));
    await vi.waitFor(() => expect(products).toBe(4));
  });
});

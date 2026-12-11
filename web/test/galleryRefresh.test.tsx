import { QueryClient } from "@tanstack/react-query";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { usePatchPlant, useUngraduate } from "../src/api/plantQueries";
import { usePatchBatch, usePatchVessel } from "../src/api/propagationQueries";
import { usePatchSystem } from "../src/api/queries";
import { BATCH_ID } from "./fixtures";
import { mockApi, renderAt } from "./render";

// The Gallery names each photo's owner, and an undone graduation moves photos: every change to an owner refreshes it.
const ID = "11111111-1111-4111-8111-111111111111";

function Probe() {
  const undo = useUngraduate(ID);
  const plant = usePatchPlant(ID);
  const system = usePatchSystem(ID);
  const vessel = usePatchVessel(ID);
  const batch = usePatchBatch(BATCH_ID);
  return (
    <>
      <button type="button" onClick={() => undo.mutate()}>
        undo
      </button>
      <button type="button" onClick={() => plant.mutate({ name: "New" })}>
        plant
      </button>
      <button type="button" onClick={() => system.mutate({ name: "New" })}>
        system
      </button>
      <button type="button" onClick={() => vessel.mutate({ name: "New" })}>
        vessel
      </button>
      <button type="button" onClick={() => batch.mutate({ cultivar: "New" })}>
        batch
      </button>
    </>
  );
}

describe("Gallery refresh", () => {
  it.each([
    ["undo", "POST /api/plants/ID/ungraduate"],
    ["plant", "PATCH /api/plants/ID"],
    ["system", "PATCH /api/systems/ID"],
    ["vessel", "PATCH /api/vessels/ID"],
    ["batch", `PATCH /api/seed-batches/${BATCH_ID}`],
  ])("a %s change refetches the Gallery", async (button, route) => {
    mockApi({ [route.replace("ID", ID)]: { id: ID, batch: { id: BATCH_ID }, plant_id: ID } });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const spy = vi.spyOn(client, "invalidateQueries");
    renderAt(<Probe />, { path: "/", url: "/", client });
    await userEvent.click(screen.getByRole("button", { name: button }));
    await waitFor(() => expect(spy).toHaveBeenCalledWith({ queryKey: ["gallery"] }));
  });
});

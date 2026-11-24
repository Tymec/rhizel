import type { PlantView } from "@hydrocore/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useMovePlant } from "../src/api/plantQueries";
import { keys } from "../src/api/queries";
import { plant, ROOM, SYS_ID, system } from "./fixtures";

afterEach(() => vi.unstubAllGlobals());

describe("optimistic move", () => {
  it("a move to another system shows on both lid maps at once", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise(() => {})),
    );
    const other = system({ id: "other", name: "Tower", sites: [{ id: "t1", site_key: "R1C1", status: "active" }] });
    const p = plant() as unknown as PlantView;
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    qc.setQueryData(keys.systems(), [system(), other]);
    qc.setQueryData(keys.plants({ system_id: SYS_ID }), [p]);
    qc.setQueryData(keys.plants({ system_id: "other" }), []);
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useMovePlant(p.id), { wrapper });
    act(() => result.current.mutate({ type: "site", id: "t1" }));
    await vi.waitFor(() =>
      expect(qc.getQueryData<PlantView[]>(keys.plants({ system_id: "other" }))?.map((x) => x.id)).toEqual([p.id]),
    );
    expect(qc.getQueryData<PlantView[]>(keys.plants({ system_id: SYS_ID }))).toEqual([]);
    expect(ROOM.id).toBeTruthy();
  });
});

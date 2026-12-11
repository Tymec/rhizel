import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { useAreas, useCreateArea, useDeleteArea, useMoveToArea, usePatchArea } from "../src/api/areaQueries";
import { useAffects, useEquipment } from "../src/api/gearQueries";
import { useLocations, usePatchLocation, useSystems } from "../src/api/queries";
import { AREA_ID, area, equipment, ROOM, SYS_ID, system, VESSEL_ID } from "./fixtures";
import { mockApi, renderAt } from "./render";

function Probe() {
  const areas = useAreas(ROOM.id);
  const all = useAreas();
  const systems = useSystems({ location_id: ROOM.id });
  const gear = useEquipment({ location_id: ROOM.id });
  const affects = useAffects("vessel", VESSEL_ID);
  const create = useCreateArea();
  const patch = usePatchArea(AREA_ID);
  const del = useDeleteArea(AREA_ID);
  const move = useMoveToArea();
  const room = usePatchLocation(ROOM.id);
  const rooms = useLocations();
  return (
    <>
      <p>{areas.data?.map((a) => a.name).join(",")}</p>
      <p>{all.data?.length}</p>
      <p>{rooms.data?.length}</p>
      <p>{systems.data?.length}</p>
      <p>{gear.data?.length}</p>
      <p>{affects.data?.length}</p>
      <button type="button" onClick={() => move.mutate({ area_id: AREA_ID, items: [{ type: "system", id: SYS_ID }] })}>
        Move
      </button>
      <button type="button" onClick={() => create.mutate({ location_id: ROOM.id, name: "New", kind: "shelf" })}>
        Create
      </button>
      <button type="button" onClick={() => patch.mutate({ name: "Renamed" })}>
        Patch
      </button>
      <button type="button" onClick={() => del.mutate()}>
        Delete
      </button>
      <button type="button" onClick={() => room.mutate({ name: "Grow room" })}>
        Rename
      </button>
    </>
  );
}

function routes(counts: Record<string, number>) {
  const hit = (k: string, v: unknown) => () => {
    counts[k] = (counts[k] ?? 0) + 1;
    return v;
  };
  return {
    "GET /api/areas": hit("areas", [area()]),
    "GET /api/systems": hit("systems", [system()]),
    "GET /api/equipment": hit("equipment", [equipment()]),
    "GET /api/affects": hit("affects", []),
    "GET /api/locations": hit("locations", [ROOM]),
    "POST /api/areas": area(),
    [`PATCH /api/areas/${AREA_ID}`]: area({ name: "Renamed" }),
    [`DELETE /api/areas/${AREA_ID}`]: undefined,
    "POST /api/areas/move": { area: area(), count: 1 },
    [`PATCH /api/locations/${ROOM.id}`]: { ...ROOM, name: "Grow room" },
  };
}

describe("area queries", () => {
  it("lists a room's areas, or all of them", async () => {
    const counts: Record<string, number> = {};
    mockApi(routes(counts));
    renderAt(<Probe />, { path: "/", url: "/" });
    expect(await screen.findByText("Grow shelf")).toBeInTheDocument();
    const urls = vi.mocked(fetch).mock.calls.map((c) => String(c[0]));
    expect(urls).toContain(`/api/areas?location_id=${ROOM.id}`);
    expect(urls).toContain("/api/areas");
    expect(urls).toContain(`/api/affects?type=vessel&id=${VESSEL_ID}`);
  });

  it("a move refetches areas, systems, equipment and what affects things", async () => {
    const counts: Record<string, number> = {};
    mockApi(routes(counts));
    renderAt(<Probe />, { path: "/", url: "/" });
    await screen.findByText("Grow shelf");
    await vi.waitFor(() => expect(counts.affects).toBe(1));
    await userEvent.click(screen.getByRole("button", { name: "Move" }));
    await vi.waitFor(() => expect(counts.systems).toBe(2));
    await vi.waitFor(() => expect(counts.equipment).toBe(2));
    await vi.waitFor(() => expect(counts.affects).toBe(2));
    await vi.waitFor(() => expect(counts.areas).toBeGreaterThan(2));
  });

  it("create, patch and delete refetch the areas", async () => {
    const counts: Record<string, number> = {};
    const calls = mockApi(routes(counts));
    renderAt(<Probe />, { path: "/", url: "/" });
    await screen.findByText("Grow shelf");
    for (const name of ["Create", "Patch", "Delete"]) {
      const before = counts.areas ?? 0;
      await userEvent.click(screen.getByRole("button", { name }));
      await vi.waitFor(() => expect(counts.areas).toBeGreaterThan(before));
    }
    expect(calls.find((c) => c.method === "POST" && c.path === "/api/areas")?.body).toEqual({
      location_id: ROOM.id,
      name: "New",
      kind: "shelf",
    });
    expect(calls.some((c) => c.method === "DELETE" && c.path === `/api/areas/${AREA_ID}`)).toBe(true);
  });

  it("renaming a room sends the name and refetches the rooms", async () => {
    const counts: Record<string, number> = {};
    const calls = mockApi(routes(counts));
    renderAt(<Probe />, { path: "/", url: "/" });
    await screen.findByText("Grow shelf");
    await userEvent.click(screen.getByRole("button", { name: "Rename" }));
    await vi.waitFor(() =>
      expect(calls.find((c) => c.method === "PATCH" && c.path === `/api/locations/${ROOM.id}`)?.body).toEqual({
        name: "Grow room",
      }),
    );
    await vi.waitFor(() => expect(counts.locations).toBe(2));
  });
});

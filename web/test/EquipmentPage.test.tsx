import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Equipment } from "../src/pages/Equipment";
import { strings } from "../src/strings";
import {
  AREA_ID,
  EQUIPMENT_ID,
  envReading,
  equipment,
  photos,
  ROOM,
  settingsFixture,
  tool,
  VESSEL_ID,
} from "./fixtures";
import { setWide } from "./media";
import { mockApi, renderAt } from "./render";

const P = strings.gear.page;
const S = strings.gear.equipment;
const T = strings.light;

afterEach(() => setWide(false));

const reaches = {
  whole_room: false,
  counts: { systems: 0, vessels: 1, plants: 0 },
  areas: [{ id: AREA_ID, name: "Grow shelf", items: [] }],
  items: [{ type: "vessel", id: VESSEL_ID, name: "Basil tray", beside: false }],
};
const detail = (over: Record<string, unknown> = {}) => ({
  ...equipment({
    level: 20,
    level_max: 100,
    on_at: "06:00",
    off_at: "22:00",
    watts: 200,
    used_watts: 41,
    measured_watts: 41,
    measured_level: 20,
    reaches,
    ...over,
  }),
  month_cost_minor: 690,
  month_kwh: 19.7,
  readings: [] as unknown[],
  ...("readings" in over ? { readings: over.readings } : {}),
});

const page = (d: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
  const calls = mockApi({
    [`GET /api/equipment/${EQUIPMENT_ID}`]: d,
    "GET /api/locations": [ROOM],
    "GET /api/settings": settingsFixture(),
    "GET /api/racks": [],
    "GET /api/systems": [],
    "GET /api/vessels": [],
    "GET /api/plants": [],
    "GET /api/areas": [],
    ...extra,
  });
  renderAt(<Equipment />, { path: "/equipment/:id", url: `/equipment/${EQUIPMENT_ID}` });
  return calls;
};

describe("Equipment page", () => {
  it("a tool's page has no Now card", async () => {
    page({ ...tool(), reaches, month_cost_minor: null, month_kwh: null, readings: [] });
    expect(await screen.findByRole("heading", { name: "pH pen" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: P.now })).toBeNull();
    expect(screen.queryByText(P.uses)).toBeNull();
    expect(screen.queryByText(P.reaches)).toBeNull();
  });

  it("a light: its level, schedule, what it uses and what it reaches", async () => {
    page(detail());
    expect(await screen.findByRole("heading", { name: "LED panel" })).toBeInTheDocument();
    const now = screen.getByRole("region", { name: P.now });
    expect(within(now).getByText("20 %")).toBeInTheDocument();
    expect(within(now).getByText(P.scheduleLine("06:00", "22:00", 16))).toBeInTheDocument();
    expect(within(now).getByText("≈ 41 W")).toBeInTheDocument();
    expect(within(now).getByText(S.measured.line(41, "20 %"))).toBeInTheDocument();
    expect(within(now).getByText(/Grow shelf/)).toBeInTheDocument();
  });

  it("the header names the area it reaches, else the room", async () => {
    page(detail());
    await screen.findByRole("heading", { name: "LED panel" });
    const head = document.querySelector(".page-head") as HTMLElement;
    expect(head.textContent).toContain("Light · Grow shelf");
  });

  it("a heater: its set point, and probe readings with Log even when there are none", async () => {
    page(detail({ kind: "heater", level: null, level_max: null, on_at: null, off_at: null, setpoint_c: 27 }));
    const now = await screen.findByRole("region", { name: P.now });
    expect(within(now).getByText("27 °C")).toBeInTheDocument();
    const readings = screen.getByRole("region", { name: P.readings });
    expect(within(readings).getByText(P.noProbe)).toBeInTheDocument();
    expect(within(readings).getByRole("button", { name: P.logProbe })).toBeInTheDocument();
  });

  it("a heater lists its probe readings", async () => {
    page(
      detail({
        kind: "heater",
        setpoint_c: 27,
        readings: [envReading({ target_type: "equipment", target_id: EQUIPMENT_ID, metric: "probe_c", value: 25.5 })],
      }),
    );
    const readings = await screen.findByRole("region", { name: P.readings });
    expect(within(readings).getByText("25.5 °C")).toBeInTheDocument();
  });

  it("a light shows the newest lux at each thing it reaches, and hides Readings when there is none", async () => {
    page(detail({ readings: [envReading({ target_type: "vessel", target_id: VESSEL_ID, value: 23000 })] }));
    const readings = await screen.findByRole("region", { name: P.readings });
    expect(within(readings).getByText("Basil tray")).toBeInTheDocument();
    expect(within(readings).getByText("23k lx")).toBeInTheDocument();
    expect(within(readings).getByRole("button", { name: T.log })).toBeInTheDocument();
  });

  it("a light with nothing read yet shows no Readings", async () => {
    page(detail());
    await screen.findByRole("region", { name: P.now });
    expect(screen.queryByRole("region", { name: P.readings })).toBeNull();
  });

  it("This month shows its electricity, and is hidden when Costs is off", async () => {
    page(detail());
    const month = await screen.findByRole("region", { name: P.thisMonth });
    expect(within(month).getByText(P.perDay(0.66))).toBeInTheDocument();
    expect(within(month).getByText(/19.7 kWh so far/)).toBeInTheDocument();
  });

  it("This month is hidden when the Costs extra is off", async () => {
    page(detail(), { "GET /api/settings": settingsFixture({ extras: { costs: false } }) });
    await screen.findByRole("region", { name: P.now });
    await waitFor(() => expect(screen.queryByRole("region", { name: P.thisMonth })).toBeNull());
  });

  it("Edit opens the sheet and saving goes to the server", async () => {
    const user = userEvent.setup();
    const calls = page(detail(), { [`PATCH /api/equipment/${EQUIPMENT_ID}`]: equipment() });
    await user.click(await screen.findByRole("button", { name: strings.actions.edit }));
    const sheet = await screen.findByRole("dialog", { name: S.editTitle });
    const name = within(sheet).getByLabelText(S.name);
    await user.clear(name);
    await user.type(name, "Big panel");
    await user.click(within(sheet).getByRole("button", { name: S.save }));
    await waitFor(() =>
      expect(calls.some((c) => c.path === `/api/equipment/${EQUIPMENT_ID}` && c.method === "PATCH")).toBe(true),
    );
    expect(calls.find((c) => c.path === `/api/equipment/${EQUIPMENT_ID}` && c.method === "PATCH")!.body).toEqual({
      name: "Big panel",
    });
  });

  it("a stopped one offers Using it again", async () => {
    const user = userEvent.setup();
    const calls = page(detail({ status: "retired", retired_at: "2026-11-20T00:00:00Z" }), {
      [`POST /api/equipment/${EQUIPMENT_ID}/restore`]: equipment(),
    });
    await user.click(await screen.findByRole("button", { name: S.restore }));
    await waitFor(() => expect(calls.some((c) => c.path.endsWith("/restore"))).toBe(true));
  });

  it("wide: two columns, with Reaches as links on the right", async () => {
    setWide(true);
    page(detail());
    await screen.findByRole("region", { name: P.now });
    const cols = document.querySelector(".equipment-cols")!;
    expect(cols.children).toHaveLength(2);
    const reachesCard = within(cols.children[1] as HTMLElement).getByRole("region", { name: P.reaches });
    expect(within(reachesCard).getByRole("link", { name: "Basil tray" })).toHaveAttribute(
      "href",
      `/vessels/${VESSEL_ID}`,
    );
  });

  it("on the phone it is one column", async () => {
    page(detail());
    await screen.findByRole("region", { name: P.now });
    expect(document.querySelector(".equipment-cols")).toBeNull();
  });

  describe("photos", () => {
    const mine = (n: number) => photos(n, { owner_type: "equipment", owner_id: EQUIPMENT_ID });
    const withPhotos = (list: unknown, extra: Record<string, unknown> = {}) => {
      const searches: string[] = [];
      const calls = page(detail(), {
        "GET /api/photos": (_b: unknown, url: URL) => {
          searches.push(url.search);
          return typeof list === "function" ? list() : list;
        },
        ...extra,
      });
      return { calls, searches };
    };

    it("an equipment page without photos shows no Photos strip", async () => {
      withPhotos([]);
      await screen.findByRole("heading", { name: "LED panel" });
      expect(screen.queryByRole("region", { name: "Photos" })).toBeNull();
    });

    it("an equipment page with photos shows the strip with their count and no See all", async () => {
      withPhotos(mine(10));
      const section = await screen.findByRole("region", { name: "Photos" });
      // Equipment photos stay out of the Gallery: every photo shows, there is no See all.
      await waitFor(() => expect(within(section).getAllByRole("button", { name: /^Photo \d+$/ })).toHaveLength(10));
      expect(within(section).queryByRole("link")).toBeNull();
      expect(within(section).getByText("10")).toBeInTheDocument();
    });

    it("the equipment strip fetches photos with owner_type=equipment", async () => {
      const { searches } = withPhotos(mine(1));
      await screen.findByRole("region", { name: "Photos" });
      expect(searches[0]).toBe(`?owner_type=equipment&owner_id=${EQUIPMENT_ID}`);
    });

    /** Menu, Add photo, a file, Add. */
    const addFromMenu = async () => {
      const user = userEvent.setup();
      await user.click(await screen.findByRole("button", { name: P.menu }));
      await user.click(await screen.findByRole("button", { name: new RegExp(strings.gear.upkeep.addPhoto) }));
      const sheet = await screen.findByRole("dialog", { name: strings.photo.title });
      await user.upload(
        within(sheet).getByLabelText(strings.photo.choose),
        new File(["x"], "pen.jpg", { type: "image/jpeg" }),
      );
      await user.click(within(sheet).getByRole("button", { name: strings.photo.upload }));
    };
    const posted = () =>
      vi.mocked(fetch).mock.calls.find(([u, init]) => String(u).endsWith("/api/photos") && init?.method === "POST");

    it("the equipment menu's Add photo uploads with owner type equipment", async () => {
      withPhotos([], { "POST /api/photos": { id: "new" } });
      await addFromMenu();
      await waitFor(() => expect(posted()).toBeDefined());
      const form = posted()?.[1]?.body as FormData;
      expect(form.get("owner_type")).toBe("equipment");
      expect(form.get("owner_id")).toBe(EQUIPMENT_ID);
    });

    it("a new equipment photo refreshes its strip", async () => {
      let list: unknown[] = [];
      const { searches } = withPhotos(() => list, {
        "POST /api/photos": () => {
          list = mine(1);
          return { id: "new" };
        },
      });
      await screen.findByRole("heading", { name: "LED panel" });
      await addFromMenu();
      expect(await screen.findByRole("region", { name: "Photos" })).toBeInTheDocument();
      expect(searches.length).toBeGreaterThan(1);
    });
  });
});

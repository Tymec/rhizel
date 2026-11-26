import { addDays, todayIn } from "@rhizel/shared";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EquipmentSheet } from "../src/components/gear/EquipmentSheet";
import { OpenContainerSheet } from "../src/components/gear/OpenContainerSheet";
import { HarvestSheet } from "../src/components/HarvestSheet";
import { PacketForm } from "../src/components/PacketParts";
import { AddPlant } from "../src/pages/AddPlant";
import { Settings } from "../src/pages/Settings";
import { SpeciesDetail } from "../src/pages/Species";
import { strings } from "../src/strings";
import { EQUIPMENT_ID, equipment, harvest, PACKET_ID, PRODUCT_ID, packet, product, ROOM, species } from "./fixtures";
import { httpError, mockApi, renderAt } from "./render";

const C = strings.costs;
const plain = (s: string | null | undefined) => (s ?? "").replace(/\s/g, " ");
const today = todayIn("UTC");
const SETTINGS = { timezone: "UTC", currency: "PLN" };
type Call = { method: string; path: string; body: unknown };
const sent = (calls: Call[], method: string, path: string) => calls.find((c) => c.method === method && c.path === path);

beforeEach(() => {
  vi.spyOn(navigator, "language", "get").mockReturnValue("pl-PL");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Price field", () => {
  it("a new packet saves first, then puts its price with the new id", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /api/settings": SETTINGS,
      "GET /api/species": species,
      "POST /api/packets": packet(),
      [`PUT /api/prices/packet/${PACKET_ID}`]: { line: {} },
    });
    renderAt(<PacketForm speciesId="capsicum-chinense" onDone={() => {}} />, { path: "/", url: "/" });
    await user.type(await screen.findByLabelText(strings.packets.fields.countExact), "8");
    await user.type(screen.getByLabelText(C.price.label), "10,99");
    await user.click(screen.getByRole("button", { name: strings.packets.save }));
    await waitFor(() => expect(sent(calls, "PUT", `/api/prices/packet/${PACKET_ID}`)).toBeDefined());
    const post = calls.findIndex((c) => c.method === "POST" && c.path === "/api/packets");
    const put = calls.findIndex((c) => c.method === "PUT");
    expect(post).toBeGreaterThanOrEqual(0);
    expect(put).toBeGreaterThan(post);
    expect(calls[put]!.body).toEqual({ amount_minor: 1099 });
  });

  it("a new packet with no price puts nothing", async () => {
    const user = userEvent.setup();
    const done = vi.fn();
    const calls = mockApi({
      "GET /api/settings": SETTINGS,
      "GET /api/species": species,
      "POST /api/packets": packet(),
    });
    renderAt(<PacketForm speciesId="capsicum-chinense" onDone={done} />, { path: "/", url: "/" });
    await user.type(await screen.findByLabelText(strings.packets.fields.countExact), "8");
    await user.click(await screen.findByRole("button", { name: strings.packets.save }));
    await waitFor(() => expect(done).toHaveBeenCalled());
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
  });

  it("an edited packet saves a cleared price as null with the form, and an untouched one not at all", async () => {
    const user = userEvent.setup();
    const done = vi.fn();
    const calls = mockApi({
      "GET /api/settings": SETTINGS,
      "GET /api/species": species,
      [`GET /api/prices/packet/${PACKET_ID}`]: {
        price: { amount_minor: 1099, purchase_id: "p1", bought_on: "2026-11-02" },
      },
      [`PATCH /api/packets/${PACKET_ID}`]: packet(),
      [`PUT /api/prices/packet/${PACKET_ID}`]: { line: null },
    });
    renderAt(<PacketForm packet={packet() as never} onDone={done} />, { path: "/", url: "/" });
    const field = await screen.findByLabelText(C.price.label);
    await waitFor(() => expect(field).toHaveValue("10,99"));
    // Leaving the box alone saves no price, and blurring never does.
    fireEvent.blur(field);
    await user.click(screen.getByRole("button", { name: strings.packets.save }));
    await waitFor(() => expect(done).toHaveBeenCalledTimes(1));
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
    await user.clear(field);
    fireEvent.blur(field);
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
    await user.click(screen.getByRole("button", { name: strings.packets.save }));
    await waitFor(() => expect(done).toHaveBeenCalledTimes(2));
    expect(calls.filter((c) => c.method === "PUT")).toHaveLength(1);
    expect(sent(calls, "PUT", `/api/prices/packet/${PACKET_ID}`)!.body).toEqual({ amount_minor: null });
    // The price goes after the packet's own changes.
    const patch = calls.findIndex((c) => c.method === "PATCH");
    expect(calls.findIndex((c) => c.method === "PUT")).toBeGreaterThan(patch);
  });

  it("equipment being edited: Enter in the Price box saves the price with the form", async () => {
    const user = userEvent.setup();
    const done = vi.fn();
    const calls = mockApi({
      "GET /api/settings": SETTINGS,
      "GET /api/locations": [ROOM],
      "GET /api/racks": [],
      "GET /api/systems": [],
      "GET /api/vessels": [],
      "GET /api/plants": [],
      [`GET /api/prices/equipment/${EQUIPMENT_ID}`]: { price: null },
      [`PATCH /api/equipment/${EQUIPMENT_ID}`]: equipment(),
      [`PUT /api/prices/equipment/${EQUIPMENT_ID}`]: { line: {} },
    });
    renderAt(<EquipmentSheet open onClose={done} locationId={ROOM.id} equipment={equipment() as never} />, {
      path: "/",
      url: "/",
    });
    const field = await screen.findByLabelText(C.price.label);
    await user.type(field, "189,00{Enter}");
    await waitFor(() => expect(done).toHaveBeenCalled());
    expect(calls.filter((c) => c.method === "PUT")).toHaveLength(1);
    expect(sent(calls, "PUT", `/api/prices/equipment/${EQUIPMENT_ID}`)!.body).toEqual({ amount_minor: 18900 });
  });

  it("a failed price put on an edit shows the toast and the form stays to try again", async () => {
    const user = userEvent.setup();
    const done = vi.fn();
    mockApi({
      "GET /api/settings": SETTINGS,
      "GET /api/locations": [ROOM],
      "GET /api/racks": [],
      "GET /api/systems": [],
      "GET /api/vessels": [],
      "GET /api/plants": [],
      [`GET /api/prices/equipment/${EQUIPMENT_ID}`]: { price: null },
      [`PATCH /api/equipment/${EQUIPMENT_ID}`]: equipment(),
      [`PUT /api/prices/equipment/${EQUIPMENT_ID}`]: httpError(500, "boom", "internal"),
    });
    renderAt(<EquipmentSheet open onClose={done} locationId={ROOM.id} equipment={equipment() as never} />, {
      path: "/",
      url: "/",
    });
    await user.type(await screen.findByLabelText(C.price.label), "189,00");
    await user.click(screen.getByRole("button", { name: strings.gear.equipment.save }));
    expect(await screen.findByText(C.price.notSaved)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: strings.actions.tryAgain })).toBeInTheDocument();
    expect(done).not.toHaveBeenCalled();
  });

  it("new equipment with a price is created, then its price is put", async () => {
    const user = userEvent.setup();
    const done = vi.fn();
    const calls = mockApi({
      "GET /api/settings": SETTINGS,
      "GET /api/locations": [ROOM],
      "GET /api/racks": [],
      "GET /api/systems": [],
      "GET /api/vessels": [],
      "GET /api/plants": [],
      "POST /api/equipment": equipment(),
      [`PUT /api/prices/equipment/${EQUIPMENT_ID}`]: { line: {} },
    });
    renderAt(<EquipmentSheet open onClose={done} locationId={ROOM.id} />, { path: "/", url: "/" });
    await user.type(await screen.findByLabelText(strings.gear.equipment.name), "LED panel");
    await user.type(screen.getByLabelText(C.price.label), "189");
    await user.click(screen.getByRole("button", { name: strings.gear.equipment.save }));
    await waitFor(() => expect(done).toHaveBeenCalled());
    const post = calls.findIndex((c) => c.method === "POST" && c.path === "/api/equipment");
    const put = calls.findIndex((c) => c.method === "PUT");
    expect(put).toBeGreaterThan(post);
    expect(calls[put]!.body).toEqual({ amount_minor: 18900 });
  });

  it("a failed price put on a new packet shows the toast and the form still finishes", async () => {
    const user = userEvent.setup();
    const done = vi.fn();
    mockApi({
      "GET /api/settings": SETTINGS,
      "GET /api/species": species,
      "POST /api/packets": packet(),
      [`PUT /api/prices/packet/${PACKET_ID}`]: httpError(500, "boom", "internal"),
    });
    renderAt(<PacketForm speciesId="capsicum-chinense" onDone={done} />, { path: "/", url: "/" });
    await user.type(await screen.findByLabelText(strings.packets.fields.countExact), "8");
    await user.type(screen.getByLabelText(C.price.label), "10,99");
    await user.click(screen.getByRole("button", { name: strings.packets.save }));
    await waitFor(() => expect(done).toHaveBeenCalled());
    expect(await screen.findByText(C.price.notSaved)).toBeInTheDocument();
  });

  it("a bought plant gets a price after it is added; other origins have no price field", async () => {
    const user = userEvent.setup();
    const NEW = "pppppppp-pppp-4ppp-8ppp-pppppppppp99";
    const calls = mockApi({
      "GET /api/settings": SETTINGS,
      "GET /api/species": species,
      "GET /api/plants": [],
      "GET /api/locations": [],
      "GET /api/systems": [],
      "GET /api/vessels": [],
      "POST /api/plants": { id: NEW },
      [`PUT /api/prices/plant/${NEW}`]: { line: {} },
    });
    renderAt(<AddPlant />, { path: "/plants/new", url: "/plants/new" });
    await user.type(await screen.findByLabelText(strings.plants.name), "Monstera A");
    await user.type(screen.getByLabelText(C.price.label), "54");
    await user.click(screen.getByRole("button", { name: strings.plants.origins.seed }));
    expect(screen.queryByLabelText(C.price.label)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: strings.plants.origins.bought }));
    await user.click(screen.getByRole("button", { name: strings.plants.add }));
    await waitFor(() => expect(sent(calls, "PUT", `/api/prices/plant/${NEW}`)).toBeDefined());
    expect(sent(calls, "PUT", `/api/prices/plant/${NEW}`)!.body).toEqual({ amount_minor: 5400, bought_on: today });
  });
});

describe("Its price (opened a new one)", () => {
  const LINE_OLD = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1";
  const LINE_NEW = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2";
  const use = {
    id: "u1",
    product_id: PRODUCT_ID,
    product_name: "Part A",
    amount: 40,
    unit: "ml",
    time: "2026-11-24T10:00:00Z",
    target: { type: "system", id: "s1", name: "DWC tote A" },
    context: "care",
    log: null,
  };
  const open = (unopened: unknown[], recent = [use]) => {
    const calls = mockApi({
      "GET /api/settings": SETTINGS,
      [`GET /api/products/${PRODUCT_ID}/unopened`]: unopened,
      [`POST /api/products/${PRODUCT_ID}/containers`]: product(),
    });
    renderAt(<OpenContainerSheet product={{ ...product(), recent_uses: recent } as never} onDone={() => {}} />, {
      path: "/",
      url: "/",
    });
    return calls;
  };
  const posted = (calls: Call[]) => sent(calls, "POST", `/api/products/${PRODUCT_ID}/containers`)?.body;
  const lines = [
    {
      line_id: LINE_NEW,
      purchase_id: "p2",
      bought_on: "2026-11-20",
      shop: "Garden centre",
      unit_minor: 9500,
      left: 1,
    },
    { line_id: LINE_OLD, purchase_id: "p1", bought_on: "2026-11-09", shop: "Grow shop", unit_minor: 8900, left: 2 },
  ];

  it("preselects the oldest unopened one; left as it is, the server picks it", async () => {
    const user = userEvent.setup();
    const calls = open(lines);
    const oldest = await screen.findByRole("radio", { name: /Grow shop, 9 Nov/ });
    await waitFor(() => expect(oldest).toBeChecked());
    expect(plain(oldest.closest("label")?.textContent)).toContain("89,00 zł");
    expect(plain(oldest.closest("label")?.textContent)).toContain(C.price.unopened);
    expect(plain(screen.getByTestId("each-use").textContent)).toBe(
      "Each use of this bottle costs its share: 40 ml of 5 l = 0,71 zł.",
    );
    await user.click(screen.getByRole("button", { name: strings.gear.product.save }));
    await waitFor(() => expect(posted(calls)).toBeDefined());
    expect(posted(calls)).toEqual({ size: 5, opened_on: today });
  });

  it("a line the grower picks is posted", async () => {
    const user = userEvent.setup();
    const calls = open(lines);
    await user.click(await screen.findByRole("radio", { name: /Garden centre, 20 Nov/ }));
    expect(plain(screen.getByTestId("each-use").textContent)).toContain("= 0,76 zł.");
    await user.click(screen.getByRole("button", { name: strings.gear.product.save }));
    await waitFor(() => expect(posted(calls)).toBeDefined());
    expect(posted(calls)).toEqual({ size: 5, opened_on: today, purchase_line_id: LINE_NEW });
  });

  it("when the unopened lines can't load, there's no price choice and no line is sent", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /api/settings": SETTINGS,
      [`GET /api/products/${PRODUCT_ID}/unopened`]: httpError(500, "boom", "internal"),
      [`POST /api/products/${PRODUCT_ID}/containers`]: product(),
    });
    renderAt(<OpenContainerSheet product={{ ...product(), recent_uses: [use] } as never} onDone={() => {}} />, {
      path: "/",
      url: "/",
    });
    await waitFor(() => expect(sent(calls, "GET", `/api/products/${PRODUCT_ID}/unopened`)).toBeDefined());
    await user.click(screen.getByRole("button", { name: strings.gear.product.save }));
    await waitFor(() => expect(posted(calls)).toBeDefined());
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
    expect(posted(calls)).toEqual({ size: 5, opened_on: today });
  });

  it("No price posts purchase_line_id null", async () => {
    const user = userEvent.setup();
    const calls = open(lines);
    await user.click(await screen.findByRole("radio", { name: new RegExp(C.price.none) }));
    expect(screen.queryByTestId("each-use")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: strings.gear.product.save }));
    await waitFor(() => expect(posted(calls)).toBeDefined());
    expect(posted(calls)).toEqual({ size: 5, opened_on: today, purchase_line_id: null });
  });

  it("Type a price posts price_minor", async () => {
    const user = userEvent.setup();
    const calls = open(lines);
    await user.click(await screen.findByRole("radio", { name: new RegExp(C.price.type) }));
    await user.type(screen.getByLabelText(C.price.typed), "70,00");
    expect(plain(screen.getByTestId("each-use").textContent)).toContain("= 0,56 zł.");
    await user.click(screen.getByRole("button", { name: strings.gear.product.save }));
    await waitFor(() => expect(posted(calls)).toBeDefined());
    expect(posted(calls)).toEqual({ size: 5, opened_on: today, price_minor: 7000 });
  });

  it("with nothing unopened and no uses, No price is picked and no share line shows", async () => {
    const user = userEvent.setup();
    const calls = open([], []);
    const none = await screen.findByRole("radio", { name: new RegExp(C.price.none) });
    expect(none).toBeChecked();
    await user.click(screen.getByRole("radio", { name: new RegExp(C.price.type) }));
    await user.type(screen.getByLabelText(C.price.typed), "70");
    expect(screen.queryByTestId("each-use")).not.toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: new RegExp(C.price.none) }));
    await user.click(screen.getByRole("button", { name: strings.gear.product.save }));
    await waitFor(() => expect(posted(calls)).toBeDefined());
    expect(posted(calls)).toEqual({ size: 5, opened_on: today, purchase_line_id: null });
  });
});

describe("Settings › Money", () => {
  const prices = [
    { id: "e2", from_on: "2026-01-01", per_kwh: 1.1 },
    { id: "e1", from_on: "2025-06-01", per_kwh: 0.98 },
  ];
  const page = (energy: unknown[] = prices) => {
    const calls = mockApi({
      "GET /api/settings": SETTINGS,
      "PATCH /api/settings": (b: object) => ({ ...SETTINGS, ...b }),
      "GET /api/energy-prices": energy,
      "POST /api/energy-prices": (b: object) => ({ id: "e3", ...b }),
      "GET /api/notify": { push: { devices: [] } },
    });
    renderAt(<Settings section="money" />, { path: "/settings/money", url: "/settings/money" });
    return calls;
  };

  it("shows the price in force and the older one as Before its successor's day", async () => {
    page();
    expect(await screen.findByRole("heading", { name: strings.settings.sections.money })).toBeInTheDocument();
    const now = await screen.findByTestId("kwh-now");
    expect(plain(now.textContent)).toContain("1,10 zł");
    expect(plain(now.textContent)).toContain("1 Jan 2026");
    const before = screen.getByTestId("kwh-history");
    expect(plain(before.textContent)).toContain("Before 1 Jan 2026");
    expect(plain(before.textContent)).toContain("0,98 zł");
    expect(plain(before.textContent)).not.toContain("1,10");
    expect(screen.getByText(C.settings.keepsOld)).toBeInTheDocument();
  });

  it("New price from… posts the day and the price", async () => {
    const user = userEvent.setup();
    const calls = page();
    await user.click(await screen.findByRole("button", { name: C.settings.newPriceFrom }));
    await user.click(screen.getByLabelText(C.settings.from));
    await user.click(screen.getByRole("button", { name: strings.dates.yesterday }));
    await user.type(screen.getByLabelText(C.settings.perKwh), "1,25");
    await user.click(screen.getByRole("button", { name: C.settings.savePrice }));
    await waitFor(() => expect(sent(calls, "POST", "/api/energy-prices")).toBeDefined());
    expect(sent(calls, "POST", "/api/energy-prices")!.body).toEqual({ from_on: addDays(today, -1), per_kwh: 1.25 });
  });

  it("with no price yet the form is open, and changing the currency patches settings", async () => {
    const user = userEvent.setup();
    const calls = page([]);
    expect(await screen.findByLabelText(C.settings.perKwh)).toBeInTheDocument();
    const currency = screen.getByLabelText(C.settings.currency);
    await waitFor(() => expect(currency).toHaveValue("PLN"));
    await user.selectOptions(currency, "EUR");
    await waitFor(() => expect(sent(calls, "PATCH", "/api/settings")).toBeDefined());
    expect(sent(calls, "PATCH", "/api/settings")!.body).toEqual({ currency: "EUR" });
  });
});

describe("Species average price", () => {
  it("saves a new per kg price from today", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /api/settings": SETTINGS,
      "GET /api/species/capsicum-chinense": species[0],
      "GET /api/species/capsicum-chinense/prices": [],
      "POST /api/species/capsicum-chinense/prices": (b: object) => ({ id: "m1", per_piece: null, ...b }),
    });
    renderAt(<SpeciesDetail />, { path: "/settings/species/:id", url: "/settings/species/capsicum-chinense" });
    const kg = await screen.findByLabelText(C.market.perKg);
    await user.type(kg, "40");
    fireEvent.blur(kg);
    await waitFor(() => expect(sent(calls, "POST", "/api/species/capsicum-chinense/prices")).toBeDefined());
    expect(sent(calls, "POST", "/api/species/capsicum-chinense/prices")!.body).toEqual({ from_on: today, per_kg: 40 });
  });

  it("saving per kg keeps a per piece price being typed when the refetch lands", async () => {
    const user = userEvent.setup();
    let saved: unknown[] = [];
    let release = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const calls = mockApi({
      "GET /api/settings": SETTINGS,
      "GET /api/species/capsicum-chinense": species[0],
      "GET /api/species/capsicum-chinense/prices": async () => {
        if (saved.length) await gate;
        return saved;
      },
      "POST /api/species/capsicum-chinense/prices": (b: object) => {
        saved = [{ id: "m1", from_on: today, per_piece: null, ...b }];
        return saved[0];
      },
    });
    renderAt(<SpeciesDetail />, { path: "/settings/species/:id", url: "/settings/species/capsicum-chinense" });
    const kg = await screen.findByLabelText(C.market.perKg);
    await user.type(kg, "40");
    fireEvent.blur(kg);
    await waitFor(() => expect(sent(calls, "POST", "/api/species/capsicum-chinense/prices")).toBeDefined());
    const piece = screen.getByLabelText(C.market.perPiece);
    await user.type(piece, "1,");
    release();
    await waitFor(() =>
      expect(calls.filter((c) => c.method === "GET" && c.path.endsWith("/prices")).length).toBeGreaterThanOrEqual(2),
    );
    await waitFor(() => expect(kg).toHaveValue("40,00"));
    expect(piece).toHaveValue("1,");
  });

  it("clearing both boxes takes back a price set today", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /api/settings": SETTINGS,
      "GET /api/species/capsicum-chinense": species[0],
      "GET /api/species/capsicum-chinense/prices": [{ id: "m1", from_on: today, per_kg: 40, per_piece: null }],
      "DELETE /api/species/capsicum-chinense/prices/m1": undefined,
    });
    renderAt(<SpeciesDetail />, { path: "/settings/species/:id", url: "/settings/species/capsicum-chinense" });
    const kg = await screen.findByLabelText(C.market.perKg);
    await waitFor(() => expect(kg).toHaveValue("40,00"));
    await user.clear(kg);
    fireEvent.blur(kg);
    await waitFor(() => expect(sent(calls, "DELETE", "/api/species/capsicum-chinense/prices/m1")).toBeDefined());
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("clearing both boxes of an older price puts the saved one back", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /api/settings": SETTINGS,
      "GET /api/species/capsicum-chinense": species[0],
      "GET /api/species/capsicum-chinense/prices": [{ id: "m1", from_on: "2026-10-01", per_kg: 40, per_piece: null }],
    });
    renderAt(<SpeciesDetail />, { path: "/settings/species/:id", url: "/settings/species/capsicum-chinense" });
    const kg = await screen.findByLabelText(C.market.perKg);
    await waitFor(() => expect(kg).toHaveValue("40,00"));
    await user.clear(kg);
    fireEvent.blur(kg);
    await waitFor(() => expect(kg).toHaveValue("40,00"));
    expect(calls.some((c) => c.method === "POST" || c.method === "DELETE")).toBe(false);
  });

  it("shows the price in force, its day in the hint, and older ones", async () => {
    mockApi({
      "GET /api/settings": SETTINGS,
      "GET /api/species/capsicum-chinense": species[0],
      "GET /api/species/capsicum-chinense/prices": [
        { id: "m2", from_on: "2026-10-01", per_kg: 40, per_piece: null },
        { id: "m1", from_on: "2026-05-01", per_kg: 32.5, per_piece: 1.5 },
      ],
    });
    renderAt(<SpeciesDetail />, { path: "/settings/species/:id", url: "/settings/species/capsicum-chinense" });
    await waitFor(() => expect(screen.getByLabelText(C.market.perKg)).toHaveValue("40,00"));
    expect(screen.getByLabelText(C.market.perPiece)).toHaveValue("");
    expect(screen.getByText(C.market.hint("1 Oct"))).toBeInTheDocument();
    expect(plain(screen.getByTestId("market-history").textContent)).toContain("Before 1 Oct 2026");
    expect(plain(screen.getByTestId("market-history").textContent)).toContain("32,50 zł/kg · 1,50 zł/piece");
  });
});

describe("Harvest value", () => {
  const pid = "33333333-3333-4333-8333-333333333333";
  const edit = harvest({ id: "h1", weight_g: 50, value_minor: 200, value_from: "per_kg" });

  it("shows the value and saves an override", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /api/settings": SETTINGS,
      [`PATCH /api/plants/${pid}/harvests/h1`]: edit,
    });
    renderAt(<HarvestSheet open plantId={pid} plantName="Basil 2" onClose={() => {}} edit={edit as never} />, {
      path: "/",
      url: "/",
    });
    expect(plain((await screen.findByTestId("harvest-value")).textContent)).toContain("2,00 zł");
    await user.click(screen.getByRole("button", { name: C.harvests.change }));
    const box = screen.getByLabelText(C.harvests.value);
    await user.clear(box);
    await user.type(box, "3,50");
    await user.click(screen.getByRole("button", { name: strings.harvest.save }));
    await waitFor(() => expect(sent(calls, "PATCH", `/api/plants/${pid}/harvests/h1`)).toBeDefined());
    expect(sent(calls, "PATCH", `/api/plants/${pid}/harvests/h1`)!.body).toMatchObject({ value_minor: 350 });
  });

  it("clearing an override sends null; an untouched value sends nothing", async () => {
    const user = userEvent.setup();
    const own = harvest({ id: "h1", weight_g: 50, value_minor: 350, value_from: "override", override_minor: 350 });
    const calls = mockApi({
      "GET /api/settings": SETTINGS,
      [`PATCH /api/plants/${pid}/harvests/h1`]: own,
    });
    renderAt(<HarvestSheet open plantId={pid} plantName="Basil 2" onClose={() => {}} edit={own as never} />, {
      path: "/",
      url: "/",
    });
    await user.click(await screen.findByRole("button", { name: C.harvests.change }));
    await user.clear(screen.getByLabelText(C.harvests.value));
    await user.click(screen.getByRole("button", { name: strings.harvest.save }));
    await waitFor(() => expect(sent(calls, "PATCH", `/api/plants/${pid}/harvests/h1`)).toBeDefined());
    expect(sent(calls, "PATCH", `/api/plants/${pid}/harvests/h1`)!.body).toMatchObject({ value_minor: null });
  });

  it("an edit that leaves the value alone doesn't send one", async () => {
    const user = userEvent.setup();
    const calls = mockApi({ "GET /api/settings": SETTINGS, [`PATCH /api/plants/${pid}/harvests/h1`]: edit });
    renderAt(<HarvestSheet open plantId={pid} plantName="Basil 2" onClose={() => {}} edit={edit as never} />, {
      path: "/",
      url: "/",
    });
    await user.click(await screen.findByRole("button", { name: strings.harvest.save }));
    await waitFor(() => expect(sent(calls, "PATCH", `/api/plants/${pid}/harvests/h1`)).toBeDefined());
    expect(sent(calls, "PATCH", `/api/plants/${pid}/harvests/h1`)!.body).not.toHaveProperty("value_minor");
  });
});

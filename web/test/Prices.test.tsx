import { addDays, todayIn } from "@rhizel/shared";
import { onlineManager, QueryClient } from "@tanstack/react-query";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EquipmentSheet } from "../src/components/gear/EquipmentSheet";
import { ContainerPriceSheet, OpenContainerSheet } from "../src/components/gear/OpenContainerSheet";
import { ProductForm } from "../src/components/gear/ProductForm";
import { HarvestSheet } from "../src/components/HarvestSheet";
import { PacketForm } from "../src/components/PacketParts";
import { AddPlant } from "../src/pages/AddPlant";
import { EntrySheet } from "../src/pages/History";
import { Product } from "../src/pages/Product";
import { DetailsForm } from "../src/pages/plant/forms";
import { Settings } from "../src/pages/Settings";
import { SpeciesDetail } from "../src/pages/Species";
import { strings } from "../src/strings";
import {
  EQUIPMENT_ID,
  equipment,
  harvest,
  PACKET_ID,
  PRODUCT_ID,
  packet,
  plant,
  product,
  ROOM,
  settingsFixture,
  species,
} from "./fixtures";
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
});

describe("Price field with Costs off", () => {
  it("a packet form has no Price box and still saves", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /api/settings": settingsFixture({ currency: "PLN", extras: { costs: false } }),
      "GET /api/species": species,
      "POST /api/packets": packet(),
    });
    renderAt(<PacketForm speciesId="capsicum-chinense" onDone={() => {}} />, { path: "/", url: "/" });
    await user.type(await screen.findByLabelText(strings.packets.fields.countExact), "8");
    await waitFor(() => expect(screen.queryByLabelText(C.price.label)).toBeNull());
    await user.click(screen.getByRole("button", { name: strings.packets.save }));
    await waitFor(() => expect(sent(calls, "POST", "/api/packets")).toBeDefined());
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
  });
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
    // The box waits for the saved price.
    await waitFor(() => expect(field).toBeEnabled());
    await user.type(field, "189,00{Enter}");
    await waitFor(() => expect(done).toHaveBeenCalled());
    expect(calls.filter((c) => c.method === "PUT")).toHaveLength(1);
    expect(sent(calls, "PUT", `/api/prices/equipment/${EQUIPMENT_ID}`)!.body).toEqual({ amount_minor: 18900 });
  });

  it("the box of a thing that exists waits for its saved price, so clearing it early still removes it", async () => {
    const user = userEvent.setup();
    const done = vi.fn();
    let release: (v: unknown) => void = () => {};
    const calls = mockApi({
      "GET /api/settings": SETTINGS,
      "GET /api/locations": [ROOM],
      "GET /api/racks": [],
      "GET /api/systems": [],
      "GET /api/vessels": [],
      "GET /api/plants": [],
      [`GET /api/prices/equipment/${EQUIPMENT_ID}`]: () => new Promise((r) => (release = r)),
      [`PATCH /api/equipment/${EQUIPMENT_ID}`]: equipment(),
      [`PUT /api/prices/equipment/${EQUIPMENT_ID}`]: { line: null },
    });
    renderAt(<EquipmentSheet open onClose={done} locationId={ROOM.id} equipment={equipment() as never} />, {
      path: "/",
      url: "/",
    });
    const box = await screen.findByLabelText(C.price.label);
    expect(box).toBeDisabled();
    expect(screen.getByRole("button", { name: strings.gear.equipment.save })).toBeDisabled();
    release({ price: { amount_minor: 18900, purchase_id: "p", bought_on: "2026-11-01" } });
    await waitFor(() => expect(box).toBeEnabled());
    expect(box).toHaveValue("189,00");
    await user.clear(box);
    await user.click(screen.getByRole("button", { name: strings.gear.equipment.save }));
    await waitFor(() => expect(done).toHaveBeenCalled());
    expect(sent(calls, "PUT", `/api/prices/equipment/${EQUIPMENT_ID}`)!.body).toEqual({ amount_minor: null });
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
    const box = await screen.findByLabelText(C.price.label);
    await waitFor(() => expect(box).toBeEnabled());
    await user.type(box, "189,00");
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
    await user.click(screen.getByRole("button", { name: strings.gear.equipment.addConfirm }));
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
    await user.type(await screen.findByRole("textbox", { name: /What is it/ }), "mon");
    await user.click(screen.getByRole("radio", { name: "Monstera" }));
    await user.type(screen.getByLabelText(C.price.label), "54");
    await user.click(screen.getByRole("button", { name: strings.plants.origins.seed }));
    expect(screen.queryByLabelText(C.price.label)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: strings.plants.origins.bought }));
    await user.click(screen.getByRole("button", { name: strings.shortAdd.submit }));
    await waitFor(() => expect(sent(calls, "PUT", `/api/prices/plant/${NEW}`)).toBeDefined());
    expect(sent(calls, "PUT", `/api/prices/plant/${NEW}`)!.body).toEqual({ amount_minor: 5400, bought_on: today });
  });
});

describe("A bought plant's price on its details form", () => {
  it("puts the typed price after the plant's own changes", async () => {
    const user = userEvent.setup();
    const done = vi.fn();
    const p = plant({ origin: "bought" });
    const calls = mockApi({
      "GET /api/settings": SETTINGS,
      "GET /api/species": species,
      [`GET /api/prices/plant/${p.id}`]: { price: null },
      [`PATCH /api/plants/${p.id}`]: p,
      [`PUT /api/prices/plant/${p.id}`]: { line: {} },
    });
    renderAt(<DetailsForm p={p as never} onDone={done} />, { path: "/", url: "/" });
    const box = await screen.findByLabelText(C.price.label);
    await waitFor(() => expect(box).toBeEnabled());
    await user.type(box, "54,00");
    await user.click(screen.getByRole("button", { name: strings.actions.save }));
    await waitFor(() => expect(done).toHaveBeenCalled());
    expect(sent(calls, "PUT", `/api/prices/plant/${p.id}`)!.body).toEqual({ amount_minor: 5400 });
    const patch = calls.findIndex((c) => c.method === "PATCH");
    expect(calls.findIndex((c) => c.method === "PUT")).toBeGreaterThan(patch);
  });

  it("a plant from seed has no price box", async () => {
    mockApi({ "GET /api/settings": SETTINGS, "GET /api/species": species });
    renderAt(<DetailsForm p={plant() as never} onDone={() => {}} />, { path: "/", url: "/" });
    await screen.findByLabelText(strings.plants.name);
    expect(screen.queryByLabelText(C.price.label)).toBeNull();
  });
});

describe("The bottle on the shelf", () => {
  const CID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const LINE = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee3";
  const detail = (price: unknown) => ({
    ...product({ container: { id: CID, size: 5, opened_on: "2026-11-12", price } }),
    containers: [],
    recent_uses: [],
  });
  const page = (price: unknown, unopened: unknown[] = []) => {
    const calls = mockApi({
      "GET /api/settings": SETTINGS,
      [`GET /api/products/${PRODUCT_ID}`]: detail(price),
      [`GET /api/products/${PRODUCT_ID}/unopened`]: unopened,
      [`PATCH /api/products/${PRODUCT_ID}/containers/${CID}`]: product(),
    });
    renderAt(<Product />, { path: "/shelf/:id", url: `/shelf/${PRODUCT_ID}` });
    return calls;
  };

  it("shows its price, and Change sets it from a purchase line", async () => {
    const user = userEvent.setup();
    const calls = page(null, [
      { line_id: LINE, purchase_id: "p1", bought_on: "2026-11-09", shop: "Grow shop", unit_minor: 8900, left: 1 },
    ]);
    const line = await screen.findByTestId("shelf-price");
    expect(plain(line.textContent)).toContain(C.price.none);
    await user.click(within(line).getByRole("button", { name: C.purchases.change }));
    const sheet = await screen.findByRole("dialog", { name: C.price.thisOne("bottle") });
    expect(within(sheet).getByRole("radio", { name: new RegExp(C.price.none) })).toBeChecked();
    await user.click(within(sheet).getByRole("radio", { name: /Grow shop, 9 Nov/ }));
    await user.click(within(sheet).getByRole("button", { name: strings.gear.product.save }));
    await waitFor(() => expect(sent(calls, "PATCH", `/api/products/${PRODUCT_ID}/containers/${CID}`)).toBeDefined());
    expect(sent(calls, "PATCH", `/api/products/${PRODUCT_ID}/containers/${CID}`)!.body).toEqual({
      purchase_line_id: LINE,
    });
  });

  it("a priced bottle shows where its price came from; Type a price sends price_minor", async () => {
    const user = userEvent.setup();
    const calls = page({
      line_id: LINE,
      purchase_id: "p1",
      bought_on: "2026-11-09",
      shop: "Grow shop",
      unit_minor: 8900,
    });
    const line = await screen.findByTestId("shelf-price");
    expect(plain(line.textContent)).toContain("89,00 zł · Grow shop, 9 Nov");
    await user.click(within(line).getByRole("button", { name: C.purchases.change }));
    const sheet = await screen.findByRole("dialog", { name: C.price.thisOne("bottle") });
    expect(within(sheet).getByRole("radio", { name: /Grow shop, 9 Nov/ })).toBeChecked();
    await user.click(within(sheet).getByRole("radio", { name: new RegExp(C.price.type) }));
    await user.type(within(sheet).getByLabelText(C.price.typed), "75");
    await user.click(within(sheet).getByRole("button", { name: strings.gear.product.save }));
    await waitFor(() => expect(sent(calls, "PATCH", `/api/products/${PRODUCT_ID}/containers/${CID}`)).toBeDefined());
    expect(sent(calls, "PATCH", `/api/products/${PRODUCT_ID}/containers/${CID}`)!.body).toEqual({ price_minor: 7500 });
  });

  it("Change waits for the unopened lines, and says so plainly with a retry when they fail", async () => {
    const user = userEvent.setup();
    let fail = true;
    mockApi({
      "GET /api/settings": SETTINGS,
      [`GET /api/products/${PRODUCT_ID}`]: detail(null),
      [`GET /api/products/${PRODUCT_ID}/unopened`]: () => (fail ? httpError(500, "Disk full", "internal") : []),
    });
    renderAt(<Product />, { path: "/shelf/:id", url: `/shelf/${PRODUCT_ID}` });
    await user.click(
      within(await screen.findByTestId("shelf-price")).getByRole("button", { name: C.purchases.change }),
    );
    const sheet = await screen.findByRole("dialog", { name: C.price.thisOne("bottle") });
    expect(await within(sheet).findByRole("alert")).toBeInTheDocument();
    fail = false;
    await user.click(within(sheet).getByRole("button", { name: strings.actions.tryAgain }));
    expect(await within(sheet).findByRole("radio", { name: new RegExp(C.price.none) })).toBeChecked();
  });

  it("Try again shows it's loading while it refetches", async () => {
    const user = userEvent.setup();
    let release: (v: unknown) => void = () => {};
    let tries = 0;
    mockApi({
      "GET /api/settings": SETTINGS,
      [`GET /api/products/${PRODUCT_ID}/unopened`]: () =>
        ++tries === 1 ? httpError(500, "boom", "internal") : new Promise((r) => (release = r)),
    });
    const p = detail(null);
    renderAt(<ContainerPriceSheet product={p as never} container={p.container as never} onDone={() => {}} />, {
      path: "/",
      url: "/",
    });
    await user.click(await screen.findByRole("button", { name: strings.actions.tryAgain }));
    // Back to loading: the error and its button go while it refetches.
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(screen.queryByRole("button", { name: strings.actions.tryAgain })).toBeNull();
    release([]);
    expect(await screen.findByRole("radio", { name: new RegExp(C.price.none) })).toBeChecked();
  });

  it("offline with nothing loaded: a plain line, not an endless skeleton", async () => {
    mockApi({ "GET /api/settings": SETTINGS, [`GET /api/products/${PRODUCT_ID}/unopened`]: [] });
    onlineManager.setOnline(false);
    try {
      const p = detail(null);
      renderAt(<ContainerPriceSheet product={p as never} container={p.container as never} onDone={() => {}} />, {
        path: "/",
        url: "/",
      });
      expect(await screen.findByRole("alert")).toHaveTextContent(strings.errors.offline!);
      expect(screen.getByRole("button", { name: strings.actions.tryAgain })).toBeInTheDocument();
    } finally {
      onlineManager.setOnline(true);
    }
    expect(await screen.findByRole("radio", { name: new RegExp(C.price.none) })).toBeChecked();
  });

  it("a new product can be added with a typed price", async () => {
    const user = userEvent.setup();
    const calls = mockApi({ "GET /api/settings": SETTINGS, "POST /api/products": product() });
    renderAt(<ProductForm onDone={() => {}} />, { path: "/", url: "/" });
    await user.type(await screen.findByLabelText(strings.gear.form.name), "Part B");
    await user.type(screen.getByLabelText(strings.gear.form.size), "1");
    expect(screen.getByRole("radio", { name: new RegExp(C.price.none) })).toBeChecked();
    await user.click(screen.getByRole("radio", { name: new RegExp(C.price.type) }));
    await user.type(screen.getByLabelText(C.price.typed), "40");
    await user.click(screen.getByRole("button", { name: strings.gear.form.save }));
    await waitFor(() => expect(sent(calls, "POST", "/api/products")).toBeDefined());
    expect(sent(calls, "POST", "/api/products")!.body).toMatchObject({ name: "Part B", size: 1, price_minor: 4000 });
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
      "Each use of this bottle costs its share: 40 ml of 5 L = 0,71 zł.",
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

  it("opening a new one refreshes the money cards and the costs", async () => {
    const user = userEvent.setup();
    mockApi({
      "GET /api/settings": SETTINGS,
      [`GET /api/products/${PRODUCT_ID}/unopened`]: [],
      [`POST /api/products/${PRODUCT_ID}/containers`]: product(),
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const spy = vi.spyOn(client, "invalidateQueries");
    renderAt(<OpenContainerSheet product={{ ...product(), recent_uses: [] } as never} onDone={() => {}} />, {
      path: "/",
      url: "/",
      client,
    });
    await user.click(await screen.findByRole("button", { name: strings.gear.product.save }));
    await waitFor(() => expect(spy).toHaveBeenCalledWith({ queryKey: ["costs"] }));
    expect(spy).toHaveBeenCalledWith({ queryKey: ["purchases"] });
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
    await user.click(screen.getByRole("button", { name: "Done" }));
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

  it("offers one fixed list: popular first, no metals, test codes or old currencies", async () => {
    page();
    const currency = await screen.findByLabelText(C.settings.currency);
    await waitFor(() => expect(currency).toHaveValue("PLN"));
    const values = within(currency)
      .getAllByRole("option")
      .map((o) => (o as HTMLOptionElement).value);
    expect(values.slice(0, 4)).toEqual(["PLN", "EUR", "USD", "GBP"]);
    for (const gone of ["XPD", "XAU", "XTS", "XDR", "PLZ", "HRK"]) expect(values).not.toContain(gone);
    expect(values).toContain("JPY");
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

  it("a blur while the other box is saving queues its save", async () => {
    const user = userEvent.setup();
    let release = () => {};
    const posts: unknown[] = [];
    const calls = mockApi({
      "GET /api/settings": SETTINGS,
      "GET /api/species/capsicum-chinense": species[0],
      "GET /api/species/capsicum-chinense/prices": [],
      "POST /api/species/capsicum-chinense/prices": async (b: object) => {
        posts.push(b);
        if (posts.length === 1) await new Promise<void>((r) => (release = r));
        return { id: `m${posts.length}`, per_piece: null, ...b };
      },
    });
    renderAt(<SpeciesDetail />, { path: "/settings/species/:id", url: "/settings/species/capsicum-chinense" });
    const kg = await screen.findByLabelText(C.market.perKg);
    await user.type(kg, "40");
    fireEvent.blur(kg);
    await waitFor(() => expect(posts).toHaveLength(1));
    const piece = screen.getByLabelText(C.market.perPiece);
    await user.type(piece, "2");
    fireEvent.blur(piece);
    release();
    await waitFor(() => expect(posts).toHaveLength(2));
    expect(posts[1]).toEqual({ from_on: today, per_kg: 40, per_piece: 2 });
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(2);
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

  it("editing from the history waits for the harvest list before the form starts", async () => {
    const user = userEvent.setup();
    const own = harvest({ id: "h9", weight_g: 50, value_minor: 350, value_from: "override", override_minor: 350 });
    let release: (v: unknown) => void = () => {};
    mockApi({
      "GET /api/settings": SETTINGS,
      [`GET /api/plants/${pid}`]: plant(),
      [`GET /api/plants/${pid}/harvests`]: () => new Promise((r) => (release = r)),
    });
    const event = {
      id: "harvest:h9",
      kind: "harvest",
      time: "2026-11-20T10:00:00Z",
      data: { weight_g: 50, count: null, fruits_g: null, quality: null, note: null, record: false, value_minor: 350 },
    };
    renderAt(<EntrySheet plantId={pid} event={event as never} onClose={() => {}} />, { path: "/", url: "/" });
    await user.click(await screen.findByRole("button", { name: strings.history.edit }));
    expect(screen.queryByTestId("harvest-value")).toBeNull();
    expect(screen.queryByRole("button", { name: strings.harvest.save })).toBeNull();
    release({ harvests: [own], stats: {} });
    expect(plain((await screen.findByTestId("harvest-value")).textContent)).toContain(C.harvests.ownFigure);
  });

  it("offline, editing from the history starts from the timeline's copy at once", async () => {
    const user = userEvent.setup();
    mockApi({ "GET /api/settings": SETTINGS });
    const event = {
      id: "harvest:h9",
      kind: "harvest",
      time: "2026-11-20T10:00:00Z",
      data: { weight_g: 50, count: null, fruits_g: null, quality: null, note: null, record: false, value_minor: 350 },
    };
    onlineManager.setOnline(false);
    try {
      renderAt(<EntrySheet plantId={pid} event={event as never} onClose={() => {}} />, { path: "/", url: "/" });
      await user.click(await screen.findByRole("button", { name: strings.history.edit }));
      expect(plain((await screen.findByTestId("harvest-value")).textContent)).toContain("3,50 zł");
      expect(screen.getByRole("button", { name: strings.harvest.save })).toBeInTheDocument();
    } finally {
      onlineManager.setOnline(true);
    }
  });

  it("editing from the history shows the harvest's own value and clears the grower's figure", async () => {
    const user = userEvent.setup();
    const own = harvest({ id: "h9", weight_g: 50, value_minor: 350, value_from: "override", override_minor: 350 });
    const calls = mockApi({
      "GET /api/settings": SETTINGS,
      [`GET /api/plants/${pid}`]: plant(),
      [`GET /api/plants/${pid}/harvests`]: { harvests: [own], stats: {} },
      [`PATCH /api/plants/${pid}/harvests/h9`]: own,
    });
    const event = {
      id: "harvest:h9",
      kind: "harvest",
      time: "2026-11-20T10:00:00Z",
      data: { weight_g: 50, count: null, fruits_g: null, quality: null, note: null, record: false, value_minor: 350 },
    };
    renderAt(<EntrySheet plantId={pid} event={event as never} onClose={() => {}} />, { path: "/", url: "/" });
    await user.click(await screen.findByRole("button", { name: strings.history.edit }));
    const value = await screen.findByTestId("harvest-value");
    await waitFor(() => expect(plain(value.textContent)).toContain(C.harvests.ownFigure));
    expect(plain(screen.getByTestId("harvest-value").textContent)).toContain("3,50 zł");
    await user.click(screen.getByRole("button", { name: C.harvests.change }));
    await user.clear(screen.getByLabelText(C.harvests.value));
    await user.click(screen.getByRole("button", { name: strings.harvest.save }));
    await waitFor(() => expect(sent(calls, "PATCH", `/api/plants/${pid}/harvests/h9`)).toBeDefined());
    expect(sent(calls, "PATCH", `/api/plants/${pid}/harvests/h9`)!.body).toMatchObject({ value_minor: null });
  });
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

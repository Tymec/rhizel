import type { TimelineEvent, VesselView } from "@rhizel/shared";
import { addDays } from "@rhizel/shared";
import { onlineManager, QueryClient } from "@tanstack/react-query";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BatchForm } from "../src/components/BatchParts";
import { CareTiles } from "../src/components/care/CareTiles";
import { ScopeHistory } from "../src/components/care/ScopeHistory";
import { TimelineList } from "../src/components/Timeline";
import { clearOutbox } from "../src/offline/outbox";
import { EntrySheet } from "../src/pages/History";
import { NewSystem } from "../src/pages/NewSystem";
import { TreatmentForm } from "../src/pages/plant/forms";
import { strings } from "../src/strings";
import { PACKET_ID, packet, product, ROOM, SYS_ID, species, system, vessel } from "./fixtures";
import { httpError, mockApi, renderAt } from "./render";

afterEach(async () => {
  vi.unstubAllGlobals();
  // The typed pH product is remembered per device.
  localStorage.clear();
  await clearOutbox();
});

const U = strings.gear.used;
const A = "a0000000-0000-4000-8000-00000000000a";
const B = "a0000000-0000-4000-8000-00000000000b";
const H = "a0000000-0000-4000-8000-0000000000c1";
const D = "a0000000-0000-4000-8000-0000000000d1";
const N = "a0000000-0000-4000-8000-0000000000e1";
const PLANT = "33333333-3333-4333-8333-333333333333";
const ISSUE = "44444444-4444-4444-8444-444444444444";
const shelf = [
  product({ id: A, name: "Part A" }),
  product({ id: B, name: "Part B" }),
  product({ id: H, name: "HOCl", product_role: "sanitiser", unit: "ml" }),
  product({ id: D, name: "pH Down", product_role: "ph_down", unit: "ml" }),
  product({ id: N, name: "Neem", product_role: "pest", unit: "ml" }),
];
const use = (over: Record<string, unknown>) => ({
  id: crypto.randomUUID(),
  product_id: H,
  product_name: "HOCl",
  amount: 20,
  unit: "ml",
  time: "2026-11-20T10:00:00Z",
  target: { type: "system", id: SYS_ID, name: "DWC tote A" },
  context: "care",
  log: { type: "maintenance", id: "m-old", kind: "clean" },
  ...over,
});

const today = new Date().toLocaleDateString("sv");
const kind = (k: string) => ({
  kind: k,
  rule_id: `r-${k}`,
  every_days: 3,
  learned: false,
  text: null,
  last_done: addDays(today, -1),
  due: addDays(today, 2),
  state: "soon",
});
function tiles(kinds: string[], extra: Record<string, unknown> = {}) {
  const calls = mockApi({
    "GET /api/care/status": [{ scope: { type: "system", id: SYS_ID, name: "DWC tote A" }, kinds: kinds.map(kind) }],
    [`GET /api/systems/${SYS_ID}`]: system(),
    "GET /api/readings/latest": { ph: { value: 6.4, time: "2026-11-01T10:00:00Z" } },
    "GET /api/maintenance": [],
    "GET /api/products": shelf,
    "GET /api/uses": [],
    "POST /api/maintenance": { id: "m1", time: new Date().toISOString(), scope: { type: "system", id: SYS_ID } },
    "PUT /api/uses": [],
    ...extra,
  });
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  router = renderAt(<CareTiles scope={{ type: "system", id: SYS_ID }} />, { path: "/", url: "/", client }).router;
  return calls;
}
let router: ReturnType<typeof renderAt>["router"];
let client: QueryClient;
/** The shelf the sheets read has come back and React has drawn what it says. */
const shelfLoaded = () =>
  waitFor(() => expect(client.getQueryState(["products", "list", true])?.status).toBe("success"));
const tile = (name: string) => screen.findByRole("button", { name: new RegExp(`^${name}`) });
const posted = (calls: { method: string; path: string; body: unknown }[]) =>
  calls.find((c) => c.method === "POST" && c.path === "/api/maintenance")?.body as Record<string, unknown> | undefined;

describe("what you used on a reservoir change", () => {
  const dose = {
    litres: 18,
    stage: "flowering",
    items: [
      { product_id: A, name: "Part A", amount: 40, per_l: null, from: "last" },
      { product_id: B, name: "Part B", amount: 40, per_l: null, from: "last" },
    ],
  };

  it("prefills the dose and sends it with the log", async () => {
    const calls = tiles(["reservoir_change"], { "GET /api/dose": dose });
    await userEvent.click(await tile(strings.careKinds.reservoir_change!));
    const dialog = await screen.findByRole("dialog");
    const a = await within(dialog).findByRole("group", { name: "Part A" });
    expect(a).toHaveTextContent("40 ml");
    expect(within(dialog).getByRole("group", { name: "Part B" })).toHaveTextContent("40 ml");
    expect(within(dialog).getByText(/Same as last time/)).toBeInTheDocument();
    await userEvent.click(
      within(dialog).getByRole("button", { name: strings.care.save(strings.careKinds.reservoir_change!) }),
    );
    await waitFor(() =>
      expect(posted(calls)?.uses).toEqual([
        { product_id: A, amount: 40 },
        { product_id: B, amount: 40 },
      ]),
    );
  });

  it("offline, new litres work the amounts out from the cached dose and Save stays on", async () => {
    const calls = tiles(["reservoir_change"], {
      "GET /api/dose": {
        litres: 18,
        stage: null,
        items: [
          { product_id: A, name: "Part A", amount: 36, per_l: 2, from: "per_l" },
          { product_id: B, name: "Part B", amount: 40, per_l: null, from: "last" },
        ],
      },
    });
    await userEvent.click(await tile(strings.careKinds.reservoir_change!));
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(within(dialog).getByTestId("stepper-litres-value")).toHaveTextContent("18.0"));
    expect(await within(dialog).findByRole("group", { name: "Part A" })).toHaveTextContent("36 ml");
    const doses = () => calls.filter((c) => c.path === "/api/dose").length;
    const before = doses();
    onlineManager.setOnline(false);
    try {
      await userEvent.click(within(dialog).getByRole("button", { name: `More ${strings.care.litres}` }));
      await waitFor(() => expect(within(dialog).getByRole("group", { name: "Part A" })).toHaveTextContent("37 ml"));
      // Last time's amount doesn't scale.
      expect(within(dialog).getByRole("group", { name: "Part B" })).toHaveTextContent("40 ml");
      expect(within(dialog).getByText(/Dose × 18\.5 L/)).toBeInTheDocument();
      expect(
        within(dialog).getByRole("button", { name: strings.care.save(strings.careKinds.reservoir_change!) }),
      ).toBeEnabled();
      // Litres aren't in the query: one dose per scope, worked out here.
      expect(doses()).toBe(before);
    } finally {
      onlineManager.setOnline(true);
    }
  });

  it("an amount can be typed; nothing above 0 is marked and the last good amount stays", async () => {
    const calls = tiles(["reservoir_change"], { "GET /api/dose": dose });
    await userEvent.click(await tile(strings.careKinds.reservoir_change!));
    const dialog = await screen.findByRole("dialog");
    const box = await within(dialog).findByRole("textbox", { name: U.amount("Part A") });
    expect(box).toHaveAttribute("inputmode", "decimal");
    await userEvent.clear(box);
    await userEvent.type(box, "2000");
    expect(within(dialog).getByRole("group", { name: "Part A" })).toHaveTextContent("2000 ml");
    // Read out as it changes, like the steppers.
    expect(within(within(dialog).getByRole("group", { name: "Part A" })).getByText("2000 ml")).toHaveAttribute(
      "aria-live",
      "polite",
    );
    await userEvent.clear(box);
    await userEvent.type(box, "0");
    expect(box).toHaveAttribute("aria-invalid", "true");
    await userEvent.clear(box);
    await userEvent.type(box, "12,5");
    expect(box).not.toHaveAttribute("aria-invalid");
    await save(dialog, "reservoir_change");
    await waitFor(() =>
      expect(posted(calls)?.uses).toEqual([
        { product_id: A, amount: 12.5 },
        { product_id: B, amount: 40 },
      ]),
    );
  });

  it("new litres rescale the rows still as prefilled; an edited row stays, and the dose line stays for the rest", async () => {
    tiles(["reservoir_change"], {
      "GET /api/dose": {
        litres: 18,
        stage: null,
        items: [
          { product_id: A, name: "Part A", amount: 36, per_l: 2, from: "per_l" },
          { product_id: B, name: "Part B", amount: 54, per_l: 3, from: "per_l" },
        ],
      },
    });
    await userEvent.click(await tile(strings.careKinds.reservoir_change!));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByRole("group", { name: "Part B" });
    await userEvent.click(within(dialog).getByRole("button", { name: `More ${U.amount("Part B")}` }));
    expect(within(dialog).getByRole("group", { name: "Part B" })).toHaveTextContent("59 ml");
    await userEvent.click(within(dialog).getByRole("button", { name: `More ${strings.care.litres}` }));
    expect(within(dialog).getByRole("group", { name: "Part A" })).toHaveTextContent("37 ml");
    expect(within(dialog).getByRole("group", { name: "Part B" })).toHaveTextContent("59 ml");
    expect(within(dialog).getByText(/Dose × 18\.5 L/)).toBeInTheDocument();
  });

  it("a removed row is left out", async () => {
    const calls = tiles(["reservoir_change"], { "GET /api/dose": dose });
    await userEvent.click(await tile(strings.careKinds.reservoir_change!));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByRole("group", { name: "Part B" });
    await userEvent.click(within(dialog).getByRole("button", { name: `${U.remove} Part B` }));
    expect(within(dialog).queryByRole("group", { name: "Part B" })).toBeNull();
    await userEvent.click(
      within(dialog).getByRole("button", { name: strings.care.save(strings.careKinds.reservoir_change!) }),
    );
    await waitFor(() => expect(posted(calls)?.uses).toEqual([{ product_id: A, amount: 40 }]));
  });
});

const save = (dialog: HTMLElement, kind: string) =>
  userEvent.click(within(dialog).getByRole("button", { name: strings.care.save(strings.careKinds[kind]!) }));
const lastPh = use({ product_id: D, product_name: "pH Down", amount: 2, log: { type: "maintenance", id: "m-ph" } });

describe("pH adjust", () => {
  it("with pH products on the shelf, the product box is a picker; last time's product and amount come pre-picked", async () => {
    const calls = tiles(["ph_adjust"], { "GET /api/uses": [lastPh] });
    await userEvent.click(await tile(strings.careKinds.ph_adjust!));
    const dialog = await screen.findByRole("dialog");
    const pick = await within(dialog).findByRole("combobox", { name: strings.care.product });
    expect(within(dialog).queryByRole("textbox", { name: strings.care.product })).toBeNull();
    await waitFor(() => expect(pick).toHaveValue(D));
    expect(within(dialog).getByTestId("stepper-ml-value")).toHaveTextContent("2.0");
    expect(within(dialog).getByTestId("stepper-ml-value").closest(".stepper-field")).toHaveTextContent("ml");
    await save(dialog, "ph_adjust");
    await waitFor(() => expect(posted(calls)?.uses).toEqual([{ product_id: D, amount: 2 }]));
    expect((posted(calls)!.data as Record<string, unknown>).product).toBeUndefined();
  });

  it("with no pH use on this scope yet, the picker starts at None and nothing is used", async () => {
    const calls = tiles(["ph_adjust"]);
    await userEvent.click(await tile(strings.careKinds.ph_adjust!));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByRole("combobox", { name: strings.care.product })).toHaveValue("");
    await save(dialog, "ph_adjust");
    await waitFor(() => expect(posted(calls)?.data).toMatchObject({ ml: 1 }));
    expect(posted(calls)?.uses).toBeUndefined();
  });

  it("the amount is in the picked product's small unit, and grams aren't stored as ml", async () => {
    const calls = tiles(["ph_adjust"], {
      "GET /api/products": [product({ id: D, name: "pH Down powder", product_role: "ph_down", unit: "kg" })],
    });
    await userEvent.click(await tile(strings.careKinds.ph_adjust!));
    const dialog = await screen.findByRole("dialog");
    await userEvent.selectOptions(await within(dialog).findByRole("combobox", { name: strings.care.product }), D);
    expect(within(dialog).getByTestId("stepper-ml-value")).toHaveTextContent("1.0");
    expect(within(dialog).getByTestId("stepper-ml-value").closest(".stepper-field")).toHaveTextContent("g");
    await save(dialog, "ph_adjust");
    await waitFor(() => expect(posted(calls)?.uses).toEqual([{ product_id: D, amount: 1 }]));
    expect(posted(calls)!.data).not.toHaveProperty("ml");
  });

  it("text typed before the shelf arrives is kept: the box stays and the text is saved", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const calls = tiles(["ph_adjust"], {
      "GET /api/products": async () => {
        await gate;
        return shelf;
      },
    });
    await userEvent.click(await tile(strings.careKinds.ph_adjust!));
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(await within(dialog).findByRole("textbox", { name: strings.care.product }), "Citric acid");
    release();
    await shelfLoaded();
    expect(within(dialog).getByRole("textbox", { name: strings.care.product })).toHaveValue("Citric acid");
    expect(within(dialog).queryByRole("combobox", { name: strings.care.product })).toBeNull();
    await save(dialog, "ph_adjust");
    await waitFor(() => expect(posted(calls)?.data).toMatchObject({ product: "Citric acid", ml: 1 }));
    expect(posted(calls)?.uses).toBeUndefined();
  });

  for (const [what, shelfNow] of [
    ["an empty shelf", []],
    ["a shelf with no pH products", shelf.filter((p) => !["ph_down", "ph_up"].includes(p.product_role as string))],
  ] as const)
    it(`with ${what}, it stays a text box`, async () => {
      const calls = tiles(["ph_adjust"], { "GET /api/products": shelfNow });
      await userEvent.click(await tile(strings.careKinds.ph_adjust!));
      const dialog = await screen.findByRole("dialog");
      const box = await within(dialog).findByRole("textbox", { name: strings.care.product });
      await shelfLoaded();
      expect(within(dialog).queryByRole("combobox", { name: strings.care.product })).toBeNull();
      await userEvent.type(box, "Phosphoric acid");
      await save(dialog, "ph_adjust");
      await waitFor(() => expect(posted(calls)?.data).toMatchObject({ product: "Phosphoric acid", ml: 1 }));
      expect(posted(calls)?.uses).toBeUndefined();
    });
});

describe("EC adjust", () => {
  it("with nutrients on the shelf, What you used replaces the product box", async () => {
    const calls = tiles(["ec_adjust"]);
    await userEvent.click(await tile(strings.careKinds.ec_adjust!));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(await within(dialog).findByRole("button", { name: U.addLine }));
    expect(within(dialog).queryByRole("textbox", { name: strings.care.product })).toBeNull();
    const first = within(dialog).getByRole("group", { name: strings.gear.roles.nutrient });
    await userEvent.click(within(first).getByRole("button", { name: "Part A" }));
    await save(dialog, "ec_adjust");
    await waitFor(() => expect(posted(calls)?.uses).toEqual([{ product_id: A, amount: 1 }]));
    // The rows carry the amounts: no ml of its own, and no ml stepper.
    expect(posted(calls)!.data).not.toHaveProperty("ml");
    expect(within(dialog).queryByTestId("stepper-ml-value")).toBeNull();
    expect((posted(calls)!.data as Record<string, unknown>).product).toBeUndefined();
  });

  it("without nutrients on the shelf, it keeps the text box and no section", async () => {
    const calls = tiles(["ec_adjust"], { "GET /api/products": shelf.filter((p) => p.product_role === "sanitiser") });
    await userEvent.click(await tile(strings.careKinds.ec_adjust!));
    const dialog = await screen.findByRole("dialog");
    const box = await within(dialog).findByRole("textbox", { name: strings.care.product });
    await shelfLoaded();
    expect(within(dialog).queryByRole("button", { name: U.addLine })).toBeNull();
    await userEvent.type(box, "Part A");
    await save(dialog, "ec_adjust");
    await waitFor(() => expect(posted(calls)?.data).toMatchObject({ product: "Part A", ml: 1 }));
    expect(posted(calls)?.uses).toBeUndefined();
  });
});

describe("one-tap kinds", () => {
  it("the toast offers What you used, prefilled with last time's sanitiser", async () => {
    const calls = tiles(["clean"], { "GET /api/uses": [use({})] });
    await userEvent.click(await tile(strings.careKinds.clean!));
    await waitFor(() => expect(posted(calls)).toBeDefined());
    expect(posted(calls)?.uses).toBeUndefined();
    await userEvent.click(await screen.findByRole("button", { name: U.title }));
    const dialog = await screen.findByRole("dialog", { name: U.title });
    expect(await within(dialog).findByRole("group", { name: "HOCl" })).toHaveTextContent("20 ml");
    expect(within(dialog).getByText(U.lastTimeOn("system", "20 ml"))).toBeInTheDocument();
    // The sheet's title says it; the section doesn't say it again.
    expect(within(dialog).getAllByText(U.title)).toHaveLength(1);
    expect(within(dialog).getByRole("region", { name: U.title })).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: U.save }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "PUT")?.body).toEqual({
        maintenance_id: "m1",
        uses: [{ product_id: H, amount: 20 }],
      }),
    );
  });

  it("Nothing this time closes without saving", async () => {
    const calls = tiles(["clean"], { "GET /api/uses": [use({})] });
    await userEvent.click(await tile(strings.careKinds.clean!));
    await userEvent.click(await screen.findByRole("button", { name: U.title }));
    const dialog = await screen.findByRole("dialog", { name: U.title });
    await userEvent.click(within(dialog).getByRole("button", { name: U.nothing }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: U.title })).toBeNull());
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
  });

  it("a one-tap kind without roles of its own (check) gets no What you used", async () => {
    tiles(["check"]);
    await userEvent.click(await tile(strings.careKinds.check!));
    expect(await screen.findByRole("button", { name: strings.actions.undo })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: U.title })).toBeNull();
  });

  it("the toast's What you used still opens after leaving the page", async () => {
    tiles(["clean"], { "GET /api/uses": [use({})] });
    await userEvent.click(await tile(strings.careKinds.clean!));
    const action = await screen.findByRole("button", { name: U.title });
    await act(() => router.navigate("/somewhere-else"));
    expect(screen.getByText("elsewhere")).toBeInTheDocument();
    await userEvent.click(action);
    const dialog = await screen.findByRole("dialog", { name: U.title });
    expect(await within(dialog).findByRole("group", { name: "HOCl" })).toHaveTextContent("20 ml");
  });

  it("a log still waiting to sync gets no What you used", async () => {
    tiles(["clean"], {
      "POST /api/maintenance": () => {
        throw new TypeError("Failed to fetch");
      },
    });
    await userEvent.click(await tile(strings.careKinds.clean!));
    expect(await screen.findByRole("button", { name: strings.actions.undo })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: U.title })).toBeNull();
  });

  it("with an empty shelf the toast doesn't offer What you used", async () => {
    tiles(["clean"], { "GET /api/products": [] });
    // The shelf as another sheet left it in the cache.
    client.setQueryData(["products", "list", true], []);
    await userEvent.click(await tile(strings.careKinds.clean!));
    expect(await screen.findByRole("button", { name: strings.actions.undo })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: U.title })).toBeNull();
  });

  it("the sheet's line to an empty shelf closes the sheet", async () => {
    // Not loaded when the toast offers it; empty once the sheet reads it.
    tiles(["clean"], { "GET /api/products": [], "GET /api/uses": [] });
    await userEvent.click(await tile(strings.careKinds.clean!));
    await userEvent.click(await screen.findByRole("button", { name: U.title }));
    const dialog = await screen.findByRole("dialog", { name: U.title });
    await userEvent.click(await within(dialog).findByRole("link", { name: U.addLine }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: U.title })).toBeNull());
    expect(router.state.location.search).toBe("?tab=shelf");
  });

  it("fertilize on a soil pot asks for litres, doses from the pot's own last feed, and saves the litres", async () => {
    const doseKinds: (string | null)[] = [];
    const calls = tiles(["fertilize"], {
      [`GET /api/systems/${SYS_ID}`]: system({ type: "soil_pot", reservoir: null }),
      "GET /api/dose": (_: unknown, url: URL) => {
        doseKinds.push(url.searchParams.get("kind"));
        return {
          litres: 1,
          stage: null,
          items: [{ product_id: A, name: "Part A", amount: 4, per_l: 4, from: "per_l" }],
        };
      },
    });
    await userEvent.click(await tile(strings.careKinds.fertilize!));
    await userEvent.click(await screen.findByRole("button", { name: U.title }));
    const dialog = await screen.findByRole("dialog", { name: U.title });
    expect(await within(dialog).findByRole("group", { name: "Part A" })).toHaveTextContent("4 ml");
    expect(doseKinds).toContain("fertilize");
    await userEvent.click(within(dialog).getByRole("button", { name: `More ${U.litres}` }));
    expect(within(dialog).getByRole("group", { name: "Part A" })).toHaveTextContent("6 ml");
    await userEvent.click(within(dialog).getByRole("button", { name: U.save }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "PUT")?.body).toEqual({
        maintenance_id: "m1",
        uses: [{ product_id: A, amount: 6 }],
        litres: 1.5,
      }),
    );
  });

  it("change water asks for litres while the system is still loading", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    tiles(["change_water"], {
      [`GET /api/systems/${SYS_ID}`]: async () => {
        await gate;
        return system();
      },
      "GET /api/dose": { litres: 18, stage: null, items: [] },
    });
    await userEvent.click(await tile(strings.careKinds.change_water!));
    await userEvent.click(await screen.findByRole("button", { name: U.title }));
    const dialog = await screen.findByRole("dialog", { name: U.title });
    expect(await within(dialog).findByRole("button", { name: `More ${U.litres}` })).toBeInTheDocument();
    release();
    await waitFor(() => expect(within(dialog).queryByRole("button", { name: `More ${U.litres}` })).toBeNull());
  });

  it("change water on a system with a reservoir volume doesn't ask for litres", async () => {
    tiles(["change_water"], {
      "GET /api/dose": {
        litres: 18,
        stage: null,
        items: [{ product_id: A, name: "Part A", amount: 4, per_l: null, from: "last" }],
      },
    });
    await userEvent.click(await tile(strings.careKinds.change_water!));
    await userEvent.click(await screen.findByRole("button", { name: U.title }));
    const dialog = await screen.findByRole("dialog", { name: U.title });
    await within(dialog).findByRole("group", { name: "Part A" });
    await waitFor(() => expect(client.getQueryState(["systems", "one", SYS_ID])?.status).toBe("success"));
    expect(within(dialog).queryByRole("button", { name: `More ${U.litres}` })).toBeNull();
  });

  it("the picker puts this log's roles first and folds the rest", async () => {
    tiles(["clean"]);
    await userEvent.click(await tile(strings.careKinds.clean!));
    await userEvent.click(await screen.findByRole("button", { name: U.title }));
    const dialog = await screen.findByRole("dialog", { name: U.title });
    await userEvent.click(await within(dialog).findByRole("button", { name: U.addProduct }));
    const first = within(dialog).getByRole("group", { name: strings.gear.roles.sanitiser });
    expect(within(first).getByRole("button", { name: "HOCl" })).toBeInTheDocument();
    expect(within(dialog).getByText(U.everythingElse(4))).toBeInTheDocument();
    await userEvent.click(within(first).getByRole("button", { name: "HOCl" }));
    expect(within(dialog).getByRole("group", { name: "HOCl" })).toBeInTheDocument();
  });
});

describe("treatment", () => {
  it("posts what was used, last time's pest product preselected", async () => {
    const calls = mockApi({
      "GET /api/products": shelf,
      "GET /api/uses": [
        use({
          product_id: N,
          product_name: "Neem",
          amount: 5,
          target: { type: "plant", id: PLANT, name: "Basil" },
          context: "treatment",
          log: { type: "treatment", id: "t0" },
        }),
      ],
      [`POST /api/plants/${PLANT}/health-issues/${ISSUE}/treatments`]: { id: "t1" },
    });
    renderAt(<TreatmentForm plantId={PLANT} issueId={ISSUE} onDone={() => {}} />, { path: "/", url: "/" });
    expect(await screen.findByRole("group", { name: "Neem" })).toHaveTextContent("5 ml");
    expect(screen.getByText(U.lastTimeOn("plant", "5 ml"))).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(strings.plant.treatmentWhat), "Sprayed neem");
    await userEvent.click(screen.getByRole("button", { name: strings.plant.treatmentSave }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "POST")?.body).toEqual({
        what: "Sprayed neem",
        uses: [{ product_id: N, amount: 5 }],
      }),
    );
  });
});

describe("history", () => {
  const ev = (over: Partial<TimelineEvent> = {}): TimelineEvent => ({
    id: "maintenance:m9",
    time: "2026-11-24T10:00:00Z",
    kind: "maintenance",
    data: {
      maintenance_id: "m9",
      kind: "reservoir_change",
      litres: 10,
      note: null,
      scope_type: "system",
      scope_id: SYS_ID,
      uses: [
        { product_id: A, product_name: "Part A", amount: 40, unit: "ml" },
        { product_id: B, product_name: "Part B", amount: 40, unit: "ml" },
      ],
    },
    ...over,
  });

  it("care entries show what was used on a second line", () => {
    mockApi({});
    renderAt(<TimelineList events={[ev()]} />, { path: "/", url: "/" });
    expect(screen.getByText("Part A 40 ml · Part B 40 ml")).toBeInTheDocument();
  });

  it("a care entry in a plant's history offers What you used on the scope it was logged on", async () => {
    const calls = mockApi({
      "GET /api/products": shelf,
      // Last time's sanitiser on the system, not on the plant.
      "GET /api/uses": (_: unknown, url: URL) => (url.searchParams.get("target_id") === SYS_ID ? [use({})] : []),
      "PUT /api/uses": [],
    });
    const e = ev({ data: { ...ev().data, kind: "clean", uses: [], scope_name: "DWC tote A" } });
    renderAt(<EntrySheet plantId={PLANT} event={e} onClose={() => {}} />, { path: "/", url: "/" });
    await userEvent.click(await screen.findByRole("button", { name: U.title }));
    const dialog = await screen.findByRole("dialog", { name: U.title });
    expect(await within(dialog).findByRole("group", { name: "HOCl" })).toHaveTextContent("20 ml");
    await userEvent.click(within(dialog).getByRole("button", { name: U.save }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "PUT")?.body).toEqual({
        maintenance_id: "m9",
        uses: [{ product_id: H, amount: 20 }],
      }),
    );
  });

  it("the plant's own log says the plant's name in What you used", async () => {
    mockApi({
      [`GET /api/plants/${PLANT}`]: { id: PLANT, name: "Basil" },
      "GET /api/products": shelf,
      "GET /api/uses": [],
    });
    const own = ev({
      data: { maintenance_id: "m9", kind: "clean", litres: null, note: null, uses: [] },
    });
    renderAt(<EntrySheet plantId={PLANT} event={own} onClose={() => {}} />, { path: "/", url: "/" });
    await userEvent.click(await screen.findByRole("button", { name: U.title }));
    const dialog = await screen.findByRole("dialog", { name: U.title });
    expect(await within(dialog).findByText(/Basil/)).toBeInTheDocument();
  });

  it("a care entry on a system opens What you used, with its uses", async () => {
    const calls = mockApi({
      [`GET /api/systems/${SYS_ID}/timeline`]: [
        ev(),
        { id: "reading:e1", time: "2026-11-23T10:00:00Z", kind: "reading", data: { ph: 6 } },
      ],
      "GET /api/products": shelf,
      "GET /api/uses": [],
      "GET /api/dose": {
        litres: 10,
        stage: null,
        items: [{ product_id: A, name: "Part A", amount: 99, per_l: null, from: "last" }],
      },
      "PUT /api/uses": [],
    });
    renderAt(<ScopeHistory scope={{ type: "system", id: SYS_ID, name: "DWC tote A" }} />, { path: "/", url: "/" });
    const reading = await screen.findByRole("button", { name: /pH 6/ });
    expect(reading).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: /Part A 40 ml/ }));
    const dialog = await screen.findByRole("dialog", { name: U.title });
    await within(dialog).findByRole("group", { name: "Part B" });
    await userEvent.click(within(dialog).getByRole("button", { name: `${U.remove} Part B` }));
    await userEvent.click(within(dialog).getByRole("button", { name: U.save }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "PUT")?.body).toEqual({
        maintenance_id: "m9",
        uses: [{ product_id: A, amount: 40 }],
      }),
    );
  });
});

describe("treatment delete and undo", () => {
  it("deleting a treatment refreshes the shelf; Undo brings it back with what it used", async () => {
    const calls = mockApi({
      [`DELETE /api/plants/${PLANT}/health-issues/${ISSUE}/treatments/t9`]: undefined,
      [`POST /api/plants/${PLANT}/health-issues/${ISSUE}/treatments`]: { id: "t10" },
    });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    qc.setQueryData(["products", "list", true], shelf);
    const e: TimelineEvent = {
      id: "treatment:t9",
      time: "2026-11-24T10:00:00Z",
      kind: "treatment",
      data: {
        issue_id: ISSUE,
        what: "Neem spray",
        note: null,
        uses: [{ product_id: N, product_name: "Neem", amount: 5, unit: "ml" }],
      },
    };
    renderAt(<EntrySheet plantId={PLANT} event={e} onClose={() => {}} />, { path: "/", url: "/", client: qc });
    await userEvent.click(await screen.findByRole("button", { name: strings.history.delete }));
    await waitFor(() => expect(qc.getQueryState(["products", "list", true])?.isInvalidated).toBe(true));
    qc.setQueryData(["products", "list", true], shelf);
    await userEvent.click(await screen.findByRole("button", { name: strings.actions.undo }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "POST")?.body).toEqual({
        at: "2026-11-24T10:00:00Z",
        what: "Neem spray",
        uses: [{ product_id: N, amount: 5 }],
      }),
    );
    await waitFor(() => expect(qc.getQueryState(["products", "list", true])?.isInvalidated).toBe(true));
  });
});

describe("treatment undo with a finished product", () => {
  const e: TimelineEvent = {
    id: "treatment:t9",
    time: "2026-11-24T10:00:00Z",
    kind: "treatment",
    data: {
      issue_id: ISSUE,
      what: "Neem spray",
      note: null,
      uses: [
        { product_id: N, product_name: "Neem", amount: 5, unit: "ml" },
        { product_id: H, product_name: "HOCl", amount: 2, unit: "ml" },
      ],
    },
  };
  const undoWith = async (post: unknown) => {
    const calls = mockApi({
      [`DELETE /api/plants/${PLANT}/health-issues/${ISSUE}/treatments/t9`]: undefined,
      [`POST /api/plants/${PLANT}/health-issues/${ISSUE}/treatments`]: post,
    });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    // HOCl has been finished since.
    qc.setQueryData(
      ["products", "list", true],
      shelf.map((p) => (p.id === H ? { ...p, archived_at: "2026-11-25T10:00:00Z" } : p)),
    );
    renderAt(<EntrySheet plantId={PLANT} event={e} onClose={() => {}} />, { path: "/", url: "/", client: qc });
    await userEvent.click(await screen.findByRole("button", { name: strings.history.delete }));
    await userEvent.click(await screen.findByRole("button", { name: strings.actions.undo }));
    return calls;
  };

  it("brings the treatment back with only the products still on the shelf", async () => {
    const calls = await undoWith({ id: "t10" });
    await waitFor(() =>
      expect(calls.find((c) => c.method === "POST")?.body).toMatchObject({ uses: [{ product_id: N, amount: 5 }] }),
    );
    expect(await screen.findByText(strings.plant.toasts.restored)).toBeInTheDocument();
  });

  it("when its products are refused, it comes back without them and says so", async () => {
    let n = 0;
    const calls = await undoWith((body: { uses?: unknown }) => {
      n++;
      return body.uses ? httpError(400, "Neem is marked finished", "invalid_input") : { id: "t10" };
    });
    expect(await screen.findByText(strings.plant.toasts.restoredWithoutUses)).toBeInTheDocument();
    const posts = calls.filter((c) => c.method === "POST");
    expect(n).toBe(2);
    expect(posts[1]!.body).not.toHaveProperty("uses");
  });
});

describe("setup and sowing", () => {
  const cubes = product({ id: N, name: "Rockwool cubes", product_role: "medium", unit: "pcs" });

  it("sowing sends the medium it used", async () => {
    const calls = mockApi({
      "GET /api/packets": [packet()],
      "GET /api/species": species,
      "GET /api/products": [...shelf.slice(0, 2), cubes],
      "POST /api/seed-batches": { id: "b1" },
    });
    renderAt(<BatchForm vessels={[vessel() as unknown as VesselView]} packetId={PACKET_ID} onDone={() => {}} />, {
      path: "/",
      url: "/",
    });
    await userEvent.click(await screen.findByRole("button", { name: U.addLine }));
    const first = screen.getByRole("group", { name: strings.gear.roles.medium });
    await userEvent.click(within(first).getByRole("button", { name: "Rockwool cubes" }));
    await userEvent.click(screen.getByRole("button", { name: `More ${U.amount("Rockwool cubes")}` }));
    expect(screen.getByRole("group", { name: "Rockwool cubes" })).toHaveTextContent("2 pcs");
    await userEvent.click(screen.getByRole("button", { name: strings.batch.sowN(8) }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "POST")?.body).toMatchObject({ uses: [{ product_id: N, amount: 2 }] }),
    );
  });

  it("a new system with an empty shelf offers the shelf in one line", async () => {
    mockApi({ "GET /api/locations": [ROOM], "GET /api/racks": [], "GET /api/products": [] });
    renderAt(<NewSystem />, { path: "/systems/new", url: `/systems/new?location_id=${ROOM.id}` });
    expect(await screen.findByRole("link", { name: U.addLine })).toHaveAttribute("href", "/places?tab=shelf");
  });
});

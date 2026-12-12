import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Places } from "../src/pages/Places";
import { strings } from "../src/strings";
import { PRODUCT_ID, product, ROOM, settingsFixture } from "./fixtures";
import { setWide } from "./media";
import { mockApi, renderAt } from "./render";

const S = strings.gear;
const ID2 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
const ID3 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3";
const ID4 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4";

afterEach(() => {
  setWide(false);
});

const shelf = (extra: Record<string, unknown> = {}) => {
  const calls = mockApi({
    "GET /api/locations": [ROOM],
    "GET /api/systems": [],
    "GET /api/vessels": [],
    "GET /api/plants": [],
    "GET /api/species": [],
    "GET /api/products": [
      product({
        id: ID3,
        name: "Clay pebbles",
        product_role: "medium",
        unit: "kg",
        container: { id: "c3", size: 10, opened_on: "2026-11-01" },
        left_pct: 60,
      }),
      product(),
      product({
        id: ID2,
        name: "Cal-Mag",
        product_role: "supplement",
        unit: "ml",
        container: { id: "c2", size: 500, opened_on: "2026-11-01" },
        left_pct: 40,
      }),
      product({
        id: ID4,
        name: "Rockwool cubes",
        product_role: "medium",
        unit: "pcs",
        container: { id: "c4", size: 50, opened_on: "2026-11-01" },
        left_pct: 60,
        left_pcs: 32,
      }),
      product({ id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5", name: "Old Bloom", archived_at: "2026-11-20T10:00:00Z" }),
    ],
    ...extra,
  });
  renderAt(<Places />, { path: "/places", url: "/places?tab=shelf" });
  return calls;
};

describe("Supplies extra off", () => {
  it("Places shows rooms only: no Shelf switch, and ?tab=shelf falls back to Rooms", async () => {
    shelf({ "GET /api/settings": settingsFixture({ extras: { supplies: false } }) });
    await waitFor(() => expect(screen.queryByRole("group", { name: S.shelf.tabsLabel })).toBeNull());
    expect(screen.queryByText("Part A")).toBeNull();
    expect(await screen.findByText(ROOM.name)).toBeInTheDocument();
  });

  it("on, the switch is there", async () => {
    shelf({ "GET /api/settings": settingsFixture() });
    expect(await screen.findByRole("group", { name: S.shelf.tabsLabel })).toBeInTheDocument();
  });
});

describe("Shelf tab", () => {
  it("groups by role in table order and hides empty roles", async () => {
    shelf();
    await screen.findByText("Part A");
    const labels = screen.getAllByRole("region").map((r) => r.getAttribute("aria-label"));
    expect(labels).toEqual([S.roles.nutrient, S.roles.supplement, S.roles.medium]);
  });

  it("shows size and a rounded left in words, and opens the product", async () => {
    shelf();
    const row = (await screen.findByText("Part A")).closest("a")!;
    expect(within(row).getByText("5 L · about 60% left")).toBeInTheDocument();
    expect(row).toHaveAttribute("href", `/products/${PRODUCT_ID}`);
    expect(screen.getByText("50 pcs · about 32 left")).toBeInTheDocument();
    expect(screen.getByText("10 kg · about 60% left")).toBeInTheDocument();
  });

  it("summarises the shelf and folds the finished ones", async () => {
    shelf();
    await screen.findByText("Part A");
    expect(screen.getByText("4 products on the shelf")).toBeInTheDocument();
    expect(screen.queryByText("Old Bloom")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: S.shelf.finished(1) }));
    expect(screen.getByText("Old Bloom")).toBeInTheDocument();
  });

  it("an empty shelf says what it is for and offers the add button", async () => {
    shelf({ "GET /api/products": [] });
    expect(await screen.findByText(S.shelf.empty)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: S.shelf.add })).toBeInTheDocument();
  });

  it("the tab lives in the URL, so a reload keeps it", async () => {
    shelf();
    expect(await screen.findByText("Part A")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: S.shelf.tabs.shelf })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByText(ROOM.name)).toBeNull();
  });

  it("rooms stay the default tab", async () => {
    mockApi({
      "GET /api/locations": [ROOM],
      "GET /api/systems": [],
      "GET /api/vessels": [],
      "GET /api/plants": [],
      "GET /api/species": [],
      "GET /api/products": [],
    });
    renderAt(<Places />, { path: "/places", url: "/places" });
    expect(await screen.findByText(ROOM.name)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: S.shelf.tabs.shelf }));
    expect(await screen.findByText(S.shelf.empty)).toBeInTheDocument();
  });

  it("adds a product from the header", async () => {
    const calls = shelf({ "POST /api/products": (b: unknown) => product(b as Record<string, unknown>) });
    await screen.findByText("Part A");
    await userEvent.click(screen.getByRole("button", { name: S.shelf.add }));
    const dialog = screen.getByRole("dialog");
    await userEvent.type(within(dialog).getByLabelText(S.form.name), "pH up");
    await userEvent.click(within(dialog).getByRole("button", { name: S.role.ph_up }));
    await userEvent.click(within(dialog).getByRole("button", { name: S.units.l }));
    await userEvent.type(within(dialog).getByLabelText(S.form.size), "1");
    await userEvent.click(within(dialog).getByRole("button", { name: S.form.save }));
    await vi.waitFor(() => expect(calls.find((c) => c.method === "POST")).toBeDefined());
    expect(calls.find((c) => c.method === "POST")!.body).toEqual({
      name: "pH up",
      product_role: "ph_up",
      unit: "l",
      size: 1,
    });
  });

  it("wide: the role groups are panels and the header button is outlined", async () => {
    setWide(true);
    shelf();
    await screen.findByText("Part A");
    expect(screen.getByRole("button", { name: S.shelf.add })).toHaveClass("button-outline");
    expect(screen.getAllByRole("region")).toHaveLength(3);
  });
});

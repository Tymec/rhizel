import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { Plants } from "../src/pages/Plants";
import { strings } from "../src/strings";
import { endDetour } from "../src/wishDetour";
import { plant, ROOM, safetyFixture, species, system, vessel } from "./fixtures";
import { setWide } from "./media";
import { mockApi, renderAt } from "./render";

afterEach(() => {
  setWide(false);
  endDetour();
});

const open = () => {
  mockApi({
    "GET /api/species": species,
    "GET /api/locations": [ROOM],
    "GET /api/systems": [system()],
    "GET /api/vessels": [vessel()],
    "GET /api/plants": [plant()],
    "GET /api/safety": safetyFixture(),
    "GET /api/alerts": [],
  });
  return renderAt(<Plants />, { path: "/plants", url: "/plants" });
};

describe("Plants add menu", () => {
  it("phone: one + opens a menu with Add plant and Add several at once, and no Bulk add pill", async () => {
    const user = userEvent.setup();
    const view = open();
    expect(screen.queryByRole("link", { name: strings.plants.bulkAdd })).toBeNull();
    await user.click(await screen.findByRole("button", { name: strings.plants.addMenu }));
    const menu = await screen.findByRole("dialog", { name: strings.plants.addMenu });
    expect(
      within(menu).getAllByRole("button").length + within(menu).getAllByRole("link").length,
    ).toBeGreaterThanOrEqual(2);
    expect(within(menu).getByRole("link", { name: strings.plants.addSeveral })).toHaveAttribute(
      "href",
      "/plants/import",
    );
    await user.click(within(menu).getByRole("button", { name: strings.plants.add }));
    expect(await screen.findByRole("dialog", { name: strings.plants.add })).toBeInTheDocument();
    expect(view.router.state.location.pathname).toBe("/plants");
  });

  it("phone: the header holds the + and More only while Safety isn't pinned", async () => {
    open();
    await screen.findByRole("button", { name: strings.plants.addMenu });
    expect(screen.getByRole("link", { name: strings.more.button })).toHaveAttribute("href", "/more");
  });

  it("wide: Bulk add and Add stay as they were", async () => {
    setWide(true);
    open();
    expect(await screen.findByRole("link", { name: strings.plants.bulkAdd })).toHaveAttribute("href", "/plants/import");
    expect(screen.getByRole("button", { name: strings.actions.add })).toBeInTheDocument();
  });
});

describe("Plants list", () => {
  const POT = "22222222-2222-4222-8222-222222222201";
  const JAR = "22222222-2222-4222-8222-222222222202";
  const single = (id: string, name: string, type: string) =>
    system({
      id,
      name,
      type,
      layout: { type: "single" },
      sites: [{ id: `${id}-s`, site_key: "S1", status: "active" }],
    });
  const inPot = (id: string, name: string, sys: string, sysName: string) =>
    plant({
      id,
      name,
      placement: { ...plant().placement, site_id: `${sys}-s`, site_key: "S1", system_id: sys, system_name: sysName },
    });

  it("one-plant pots and jars are listed under their room; a system keeps its own heading", async () => {
    mockApi({
      "GET /api/species": species,
      "GET /api/locations": [ROOM],
      "GET /api/systems": [system(), single(POT, "Basil pot", "soil_pot"), single(JAR, "Blue vase", "water_culture")],
      "GET /api/vessels": [],
      "GET /api/plants": [
        plant(),
        inPot("33333333-3333-4333-8333-333333333301", "Basil", POT, "Basil pot"),
        inPot("33333333-3333-4333-8333-333333333302", "Ivy", JAR, "Blue vase"),
      ],
      "GET /api/safety": safetyFixture(),
      "GET /api/alerts": [],
    });
    const { container } = renderAt(<Plants />, { path: "/plants", url: "/plants" });
    await screen.findByText("Basil");
    const heads = [...container.querySelectorAll(".group-h")].map((h) => h.textContent);
    expect(heads).toEqual([`DWC tote A${ROOM.name}1`, `${ROOM.name}2`]);
    // A pot named after its plant isn't repeated; one with a name of its own ends the row.
    expect(screen.queryByText("Basil pot")).toBeNull();
    expect(screen.getByText("Blue vase")).toBeInTheDocument();
  });

  it("searching still finds a plant by its pot", async () => {
    mockApi({
      "GET /api/species": species,
      "GET /api/locations": [ROOM],
      "GET /api/systems": [single(JAR, "Blue vase", "water_culture")],
      "GET /api/vessels": [],
      "GET /api/plants": [plant(), inPot("33333333-3333-4333-8333-333333333302", "Ivy", JAR, "Blue vase")],
      "GET /api/safety": safetyFixture(),
      "GET /api/alerts": [],
    });
    renderAt(<Plants />, { path: "/plants", url: "/plants" });
    await userEvent.type(await screen.findByRole("searchbox"), "vase");
    expect(screen.getByText("Ivy")).toBeInTheDocument();
    expect(screen.queryByText("Habanero 1")).toBeNull();
  });

  it("searching finds a plant by one of its other names (the phone has no other search)", async () => {
    mockApi({
      "GET /api/species": species,
      "GET /api/locations": [ROOM],
      "GET /api/systems": [single(JAR, "Blue vase", "water_culture")],
      "GET /api/vessels": [],
      "GET /api/plants": [
        plant(),
        { ...inPot("33333333-3333-4333-8333-333333333302", "Ivy", JAR, "Blue vase"), aliases: ["Kitchen trailer"] },
      ],
      "GET /api/safety": safetyFixture(),
      "GET /api/alerts": [],
    });
    renderAt(<Plants />, { path: "/plants", url: "/plants" });
    await userEvent.type(await screen.findByRole("searchbox"), "trailer");
    expect(screen.getByText("Ivy")).toBeInTheDocument();
    expect(screen.getByText(strings.search.alsoCalled("Kitchen trailer"))).toBeInTheDocument();
    expect(screen.queryByText("Habanero 1")).toBeNull();
  });

  it("names the other name only when no name the row shows matched", async () => {
    mockApi({
      "GET /api/species": species,
      "GET /api/locations": [ROOM],
      "GET /api/systems": [single(JAR, "Blue vase", "water_culture")],
      "GET /api/vessels": [],
      "GET /api/plants": [
        { ...inPot("33333333-3333-4333-8333-333333333302", "Ivy", JAR, "Blue vase"), aliases: ["Kitchen trailer"] },
      ],
      "GET /api/safety": safetyFixture(),
      "GET /api/alerts": [],
    });
    renderAt(<Plants />, { path: "/plants", url: "/plants" });
    const box = await screen.findByRole("searchbox");
    expect(screen.queryByText(/Also called/)).toBeNull();
    await userEvent.type(box, "ivy");
    expect(screen.getByText("Ivy")).toBeInTheDocument();
    expect(screen.queryByText(/Also called/)).toBeNull();
  });
});

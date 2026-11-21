import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Places } from "../src/pages/Places";
import { System } from "../src/pages/System";
import { strings } from "../src/strings";
import { plant, ROOM, SYS_ID, species, system } from "./fixtures";
import { mockApi, renderAt } from "./render";

afterEach(() => vi.unstubAllGlobals());

describe("Places", () => {
  it("places cards show plain status", async () => {
    mockApi({
      "GET /api/locations": [ROOM],
      "GET /api/systems": [system(), system({ id: "44444444-4444-4444-8444-444444444444", name: "Kratky jar", status: "commissioning" })],
      "GET /api/plants": [],
      "GET /api/species": species,
    });
    renderAt(<Places />, { path: "/places", url: "/places" });
    const tote = await screen.findByRole("link", { name: /DWC tote A/ });
    expect(within(tote).getByText(strings.places.status.ok)).toBeInTheDocument();
    expect(within(screen.getByRole("link", { name: /Kratky jar/ })).getByText(strings.places.status.leakTest)).toBeInTheDocument();
    expect(within(tote).queryByText(/R1C1/)).toBeNull();
  });

  it("places cards keep one height with long names", async () => {
    const long = "A very long system name that goes on and on";
    mockApi({ "GET /api/locations": [ROOM], "GET /api/systems": [system({ name: long })], "GET /api/plants": [], "GET /api/species": species });
    renderAt(<Places />, { path: "/places", url: "/places" });
    const card = await screen.findByRole("link", { name: new RegExp(long) });
    expect(card).toHaveClass("place-card");
    expect(within(card).getByText(long)).toHaveClass("ellipsis");
  });
});

describe("System page", () => {
  it("system page shows plants on the lid map", async () => {
    mockApi({ [`GET /api/systems/${SYS_ID}`]: system(), "GET /api/plants": [plant()], "GET /api/species": species });
    renderAt(<System />, { path: "/systems/:id", url: `/systems/${SYS_ID}` });
    expect(await screen.findByRole("link", { name: "Habanero 1 · Row 1 · spot 1" })).toHaveAttribute("href", `/plants/${plant().id}`);
    expect(screen.getByText("1 of 6 spots used")).toBeInTheDocument();
  });

  it("system actions live in the menu", async () => {
    const user = userEvent.setup();
    mockApi({ [`GET /api/systems/${SYS_ID}`]: system(), "GET /api/plants": [], "GET /api/species": species });
    renderAt(<System />, { path: "/systems/:id", url: `/systems/${SYS_ID}` });
    await user.click(await screen.findByRole("button", { name: strings.system.menu }));
    await user.click(screen.getByRole("button", { name: strings.retire.action }));
    expect(screen.getByRole("dialog", { name: strings.retire.action })).toBeInTheDocument();
  });
});

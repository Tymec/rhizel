import { QueryClient } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { System } from "../src/pages/System";
import { strings } from "../src/strings";
import { affects, equipment, ROOM, SYS_ID, species, system } from "./fixtures";
import { httpError, mockApi, renderAt } from "./render";

const roomFan = affects({
  equipment: {
    ...affects().equipment,
    id: "cccccccc-cccc-4ccc-8ccc-ccccccccccc3",
    name: "Room fan",
    kind: "fan",
    watts: null,
  },
  via: "room",
  via_name: ROOM.name,
});

function open(entries: unknown[], extra: Record<string, unknown> = {}, sys = system(), client?: QueryClient) {
  const calls = mockApi({
    [`GET /api/systems/${SYS_ID}`]: sys,
    [`GET /api/locations/${ROOM.id}`]: ROOM,
    "GET /api/locations": [ROOM],
    "GET /api/species": species,
    "GET /api/plants": [],
    "GET /api/areas": [],
    "GET /api/racks": [],
    "GET /api/systems": [sys],
    "GET /api/vessels": [],
    "GET /api/equipment": [equipment()],
    "GET /api/affects": entries,
    "POST /api/equipment": equipment(),
    ...extra,
  });
  renderAt(<System />, { path: "/systems/:id", url: `/systems/${SYS_ID}`, client });
  return calls;
}

describe("What affects it", () => {
  it("asks for the system's reach and says why each device reaches it", async () => {
    open([affects(), roomFan]);
    const card = await screen.findByRole("region", { name: strings.gear.affects.title });
    expect(within(card).getByText("LED panel")).toBeInTheDocument();
    expect(within(card).getByText("Light · 45 W · Grow shelf")).toBeInTheDocument();
    expect(within(card).getByText("Room fan")).toBeInTheDocument();
    expect(within(card).getByText(`Fan · ${strings.gear.affects.wholeRoom}`)).toBeInTheDocument();
    const url = vi
      .mocked(fetch)
      .mock.calls.map(([u]) => new URL(String(u), "http://localhost"))
      .find((u) => u.pathname === "/api/affects")!;
    expect(url.searchParams.get("type")).toBe("system");
    expect(url.searchParams.get("id")).toBe(SYS_ID);
  });

  it("marks a light that sits beside it", async () => {
    open([affects({ position: "beside" })]);
    const card = await screen.findByRole("region", { name: strings.gear.affects.title });
    expect(within(card).getByText(strings.gear.affects.beside)).toBeInTheDocument();
  });

  it("without a Beside badge when it sits under the light", async () => {
    open([affects()]);
    const card = await screen.findByRole("region", { name: strings.gear.affects.title });
    expect(within(card).queryByText(strings.gear.affects.beside)).toBeNull();
  });

  it("an empty card on a live system says so and offers Add equipment, which serves this system", async () => {
    const user = userEvent.setup();
    const calls = open([]);
    const card = await screen.findByRole("region", { name: strings.gear.affects.title });
    expect(within(card).getByText(strings.gear.affects.none)).toBeInTheDocument();
    await user.click(within(card).getByRole("button", { name: strings.gear.equipment.add }));
    const sheet = screen.getByRole("dialog");
    await user.type(within(sheet).getByLabelText(strings.gear.equipment.name), "Extra light");
    await user.click(within(sheet).getByRole("button", { name: strings.gear.equipment.addConfirm }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    expect(calls.find((c) => c.method === "POST")!.body).toMatchObject({ serves: [{ type: "system", id: SYS_ID }] });
  });

  it("tapping a row opens that equipment to edit", async () => {
    const user = userEvent.setup();
    open([affects()]);
    await user.click(await screen.findByRole("button", { name: /LED panel/ }));
    expect(await screen.findByRole("dialog", { name: strings.gear.equipment.editTitle })).toBeInTheDocument();
  });

  it("says so when the list can't be loaded, and still offers Add equipment", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    open([], { "GET /api/affects": httpError(500, "Boom", "internal") }, system(), client);
    const card = await screen.findByRole("region", { name: strings.gear.affects.title });
    expect(await within(card).findByRole("alert")).toHaveTextContent(strings.errors.loadInternal);
    expect(within(card).getByRole("button", { name: strings.gear.equipment.add })).toBeInTheDocument();
  });

  it("a retired system with nothing reaching it shows no card", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const calls = open([], {}, system({ status: "retired", retired_at: "2026-11-01T00:00:00Z" }), client);
    await screen.findByRole("heading", { name: "DWC tote A" });
    await waitFor(() => expect(calls.some((c) => c.path === "/api/affects")).toBe(true));
    // Nothing is still loading, so the missing card is the settled answer.
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(screen.queryByRole("region", { name: strings.gear.affects.title })).toBeNull();
  });
});

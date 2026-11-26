import { WISH_MESSAGES } from "@rhizel/shared";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AddPlant } from "../src/pages/AddPlant";
import { Propagation } from "../src/pages/Propagation";
import { NewSpecies } from "../src/pages/Species";
import { strings } from "../src/strings";
import { packet, plant, ROOM, species, system, vessel, wish } from "./fixtures";
import { httpError, mockApi, renderAt } from "./render";

const S = strings.wishes;
const P = strings.packets;
const W = "77777777-7777-4777-8777-000000000001";

afterEach(() => vi.unstubAllGlobals());

const orange = wish({
  id: W,
  species_id: "capsicum-chinense",
  cultivar: "Orange",
  form: "seeds",
  source: "Kaufland.pl",
  notes: "Sweet ones",
});
const passion = wish({ id: W, species_text: "Passiflora edulis", cultivar: "Passion fruit", form: "seeds" });
const figgy = wish({
  id: W,
  species_text: "Dwarf fig",
  cultivar: "Little Miss Figgy",
  form: "plant",
  notes: "Compact, fine in a pot.",
});
const monstera = wish({ id: W, species_id: "monstera-deliciosa", form: "cutting" });

function setup(w: unknown, extra: Record<string, unknown> = {}) {
  return mockApi({
    "GET /api/locations": [ROOM],
    "GET /api/vessels": [vessel()],
    "GET /api/systems": [system()],
    "GET /api/seed-batches": [],
    "GET /api/plants": [plant()],
    "GET /api/packets": [packet()],
    "GET /api/species": species,
    "GET /api/wishes": [w],
    [`GET /api/wishes/${W}`]: w,
    ...extra,
  });
}
const wishlist = (url = "/propagation?tab=wishlist") => renderAt(<Propagation />, { path: "/propagation", url });

async function gotIt(name: string) {
  await userEvent.click(await screen.findByText(name));
  await userEvent.click(screen.getByRole("button", { name: S.gotIt }));
}

describe("Got it on a seeds wish", () => {
  it("opens the packet form filled from the wish and saves it with the wish id", async () => {
    const calls = setup(orange, { "POST /api/packets": (b: unknown) => ({ ...packet(), ...(b as object) }) });
    wishlist();
    await gotIt("Orange");
    expect(await screen.findByText(S.fromWish("Orange"))).toBeInTheDocument();
    expect(screen.getByLabelText(P.fields.species)).toHaveValue("capsicum-chinense");
    expect(screen.getByLabelText(P.fields.cultivar)).toHaveValue("Orange");
    expect(screen.getByLabelText(P.fields.source)).toHaveValue("Kaufland.pl");
    expect(screen.getByLabelText(P.fields.notes)).toHaveValue("Sweet ones");
    expect(screen.getByText(S.savingMoves)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(P.fields.countExact), "20");
    await userEvent.click(screen.getByRole("button", { name: P.save }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "POST" && c.path === "/api/packets")?.body).toEqual({
        species_id: "capsicum-chinense",
        count_kind: "exact",
        count: 20,
        cultivar: "Orange",
        source: "Kaufland.pl",
        notes: "Sweet ones",
        wish_id: W,
      }),
    );
    await waitFor(() => expect(screen.queryByText(S.savingMoves)).toBeNull());
  });

  it("starts the species empty for free text and links to a new species that comes back", async () => {
    setup(passion);
    const { router } = wishlist();
    await gotIt("Passion fruit");
    expect(await screen.findByText(S.youWrote("Passiflora edulis"))).toBeInTheDocument();
    expect(screen.getByLabelText(P.fields.species)).toHaveValue("");
    expect(screen.getByRole("button", { name: P.save })).toBeDisabled();
    // The typed species is the new species' name, never the cultivar.
    const link = screen.getByRole("link", { name: S.addAsSpecies("Passiflora edulis") });
    const href = new URL(link.getAttribute("href")!, "http://localhost");
    expect(href.pathname).toBe("/settings/species/new");
    expect(href.searchParams.get("common")).toBe("Passiflora edulis");
    expect(href.searchParams.get("back")).toBe(`/propagation?tab=wishlist&wish=${W}&got=1`);
    expect(link.getAttribute("href")).toContain("common=Passiflora%20edulis");
    expect(screen.queryByRole("link", { name: S.addAsSpecies("Passion fruit") })).toBeNull();
    expect(router.state.location.pathname).toBe("/propagation");
  });

  it("shows an already-got wish's 409 in the packet form, keeping the typing", async () => {
    setup(orange, { "POST /api/packets": httpError(409, WISH_MESSAGES.alreadyGot) });
    wishlist();
    await gotIt("Orange");
    await userEvent.type(await screen.findByLabelText(P.fields.countExact), "20");
    await userEvent.click(screen.getByRole("button", { name: P.save }));
    expect(await screen.findByRole("alert")).toHaveTextContent(WISH_MESSAGES.alreadyGot);
    expect(screen.getByLabelText(P.fields.countExact)).toHaveValue("20");
  });

  it("offers an empty new species, with no hint, for a cultivar-only wish", async () => {
    setup(wish({ id: W, cultivar: "Mara des Bois", form: "seeds" }));
    wishlist();
    await gotIt("Mara des Bois");
    expect(await screen.findByText(S.fromWish("Mara des Bois"))).toBeInTheDocument();
    expect(screen.getByLabelText(P.fields.species)).toHaveValue("");
    expect(screen.queryByText(/You wrote/)).toBeNull();
    const link = screen.getByRole("link", { name: strings.species.add });
    const href = new URL(link.getAttribute("href")!, "http://localhost");
    expect(href.pathname).toBe("/settings/species/new");
    expect(href.searchParams.has("common")).toBe(false);
    expect(href.searchParams.get("back")).toBe(`/propagation?tab=wishlist&wish=${W}&got=1`);
  });

  it("reopens the packet form with the new species after the detour, then clears the params", async () => {
    setup(passion);
    const { router } = wishlist(`/propagation?tab=wishlist&wish=${W}&got=1&species=monstera-deliciosa`);
    expect(await screen.findByText(S.fromWish("Passion fruit"))).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText(P.fields.species)).toHaveValue("monstera-deliciosa"));
    expect(screen.getByLabelText(P.fields.cultivar)).toHaveValue("Passion fruit");
    await waitFor(() => expect(router.state.location.search).toBe("?tab=wishlist"));
  });
  it("falls back to the wish's species when ?species= isn't a known species", async () => {
    setup(orange);
    const { router } = wishlist(`/propagation?tab=wishlist&wish=${W}&got=1&species=nope`);
    expect(await screen.findByText(S.fromWish("Orange"))).toBeInTheDocument();
    expect(screen.getByLabelText(P.fields.species)).toHaveValue("capsicum-chinense");
    await waitFor(() => expect(router.state.location.search).toBe("?tab=wishlist"));
  });

  it("falls back to an empty species for a free-text wish and an unknown ?species=", async () => {
    setup(passion);
    wishlist(`/propagation?tab=wishlist&wish=${W}&got=1&species=nope`);
    expect(await screen.findByText(S.fromWish("Passion fruit"))).toBeInTheDocument();
    expect(screen.getByLabelText(P.fields.species)).toHaveValue("");
  });

  it("doesn't reopen the packet form for a wish that's already got", async () => {
    setup({ ...orange, got_at: "2026-11-25T10:00:00Z", got_packet_id: packet().id });
    const { router } = wishlist(`/propagation?tab=wishlist&wish=${W}&got=1&species=capsicum-chinense`);
    await waitFor(() => expect(router.state.location.search).toBe("?tab=wishlist"));
    expect(screen.queryByText(S.fromWish("Orange"))).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("Got it on a plant or cutting wish", () => {
  it("goes to Add plant with the wish", async () => {
    setup(figgy);
    const { router } = wishlist();
    await gotIt("Little Miss Figgy");
    await waitFor(() => expect(router.state.location.pathname).toBe("/plants/new"));
    expect(router.state.location.search).toBe(`?wish=${W}`);
  });

  it("Add plant fills the name, cultivar, notes and origin and saves with the wish id", async () => {
    const calls = setup(monstera, { "POST /api/plants": (b: unknown) => ({ ...plant(), ...(b as object) }) });
    renderAt(<AddPlant />, { path: "/plants/new", url: `/plants/new?wish=${W}` });
    expect(await screen.findByText(S.fromWish("Monstera"))).toBeInTheDocument();
    expect(screen.getByLabelText(strings.plants.name)).toHaveValue("Monstera");
    expect(screen.getByLabelText(strings.plants.species)).toHaveValue("monstera-deliciosa");
    expect(screen.getByRole("button", { name: strings.plants.origins.cutting })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByText(S.savingMoves)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: strings.plants.add }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "POST" && c.path === "/api/plants")?.body).toMatchObject({
        name: "Monstera",
        species_id: "monstera-deliciosa",
        origin: "cutting",
        stage: "rooting",
        wish_id: W,
      }),
    );
    const body = calls.find((c) => c.method === "POST" && c.path === "/api/plants")?.body as object;
    expect(body).not.toHaveProperty("parent_plant_id");
  });

  it("Add plant starts the species empty for free text, with the hint and the detour", async () => {
    const calls = setup(figgy, { "POST /api/plants": (b: unknown) => ({ ...plant(), ...(b as object) }) });
    renderAt(<AddPlant />, { path: "/plants/new", url: `/plants/new?wish=${W}` });
    expect(await screen.findByText(S.youWrote("Dwarf fig"))).toBeInTheDocument();
    expect(screen.getByLabelText(strings.plants.name)).toHaveValue("Little Miss Figgy");
    expect(screen.getByLabelText(strings.plants.cultivar)).toHaveValue("Little Miss Figgy");
    expect(screen.getByLabelText(strings.plants.notes)).toHaveValue("Compact, fine in a pot.");
    expect(screen.getByLabelText(strings.plants.species)).toHaveValue("");
    expect(screen.getByRole("button", { name: strings.plants.origins.bought })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: strings.plants.add })).toBeDisabled();
    const link = screen.getByRole("link", { name: S.addAsSpecies("Dwarf fig") });
    const href = new URL(link.getAttribute("href")!, "http://localhost");
    expect(href.searchParams.get("common")).toBe("Dwarf fig");
    expect(href.searchParams.get("back")).toBe(`/plants/new?wish=${W}`);
    await userEvent.selectOptions(screen.getByLabelText(strings.plants.species), "capsicum-chinense");
    await userEvent.click(screen.getByRole("button", { name: strings.plants.add }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "POST" && c.path === "/api/plants")?.body).toMatchObject({
        species_id: "capsicum-chinense",
        origin: "bought",
        wish_id: W,
      }),
    );
  });

  it("Add plant shows an already-got wish's 409", async () => {
    setup(monstera, { "POST /api/plants": httpError(409, WISH_MESSAGES.alreadyGot) });
    renderAt(<AddPlant />, { path: "/plants/new", url: `/plants/new?wish=${W}` });
    await screen.findByText(S.fromWish("Monstera"));
    await userEvent.click(screen.getByRole("button", { name: strings.plants.add }));
    expect(await screen.findByRole("alert")).toHaveTextContent(WISH_MESSAGES.alreadyGot);
    expect(screen.getByLabelText(strings.plants.name)).toHaveValue("Monstera");
  });

  it("Add plant preselects ?species= after the detour", async () => {
    setup(figgy);
    renderAt(<AddPlant />, { path: "/plants/new", url: `/plants/new?wish=${W}&species=monstera-deliciosa` });
    await screen.findByText(S.fromWish("Little Miss Figgy"));
    expect(screen.getByLabelText(strings.plants.species)).toHaveValue("monstera-deliciosa");
    expect(screen.queryByText(S.youWrote("Dwarf fig"))).toBeNull();
  });
});

describe("New species detour", () => {
  const saved = (b: unknown) => ({ ...species[0], ...(b as object), source: "custom", edited: false });

  it("prefills the common name and returns to back with the new species", async () => {
    mockApi({ "POST /api/species": saved });
    const back = `/propagation?tab=wishlist&wish=${W}&got=1`;
    const { router } = renderAt(<NewSpecies />, {
      path: "/settings/species/new",
      url: `/settings/species/new?common=Passiflora%20edulis&back=${encodeURIComponent(back)}`,
    });
    expect(await screen.findByLabelText(strings.species.commonName)).toHaveValue("Passiflora edulis");
    await userEvent.click(screen.getByRole("button", { name: strings.actions.save }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/propagation"));
    const q = new URLSearchParams(router.state.location.search);
    expect(Object.fromEntries(q)).toEqual({ tab: "wishlist", wish: W, got: "1", species: "passiflora-edulis" });
  });

  it("goes back to the Got-it flow from the breadcrumb when there's a back", async () => {
    mockApi({});
    const back = `/plants/new?wish=${W}`;
    renderAt(<NewSpecies />, {
      path: "/settings/species/new",
      url: `/settings/species/new?common=Kiwi&back=${encodeURIComponent(back)}`,
    });
    expect(await screen.findByRole("link", { name: strings.species.title })).toHaveAttribute("href", back);
  });

  it("keeps the breadcrumb on the species list without a safe back", async () => {
    mockApi({});
    renderAt(<NewSpecies />, {
      path: "/settings/species/new",
      url: `/settings/species/new?back=${encodeURIComponent("/.//evil.com")}`,
    });
    expect(await screen.findByRole("link", { name: strings.species.title })).toHaveAttribute(
      "href",
      "/settings/species",
    );
  });

  it("lands on the species page when back isn't a same-app path", async () => {
    mockApi({ "POST /api/species": saved });
    const { router } = renderAt(<NewSpecies />, {
      path: "/settings/species/new",
      url: `/settings/species/new?common=Kiwi&back=${encodeURIComponent("//evil.com/x")}`,
    });
    await screen.findByLabelText(strings.species.commonName);
    await userEvent.click(screen.getByRole("button", { name: strings.actions.save }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/settings/species/kiwi"));
  });
});

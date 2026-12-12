import { WISH_MESSAGES } from "@rhizel/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it } from "vitest";
import { ToastProvider } from "../src/components/Toast";
import { AddPlant } from "../src/pages/AddPlant";
import { Propagation } from "../src/pages/Propagation";
import { NewSpecies } from "../src/pages/Species";
import { strings } from "../src/strings";
import { endDetour, handSpecies, startDetour } from "../src/wishDetour";
import { packet, plant, ROOM, species, system, vessel, wish } from "./fixtures";
import { httpError, mockApi, renderAt, trackClient } from "./render";

const S = strings.wishes;
const P = strings.packets;
const W = "77777777-7777-4777-8777-000000000001";

afterEach(() => {
  endDetour();
});

const orange = wish({
  id: W,
  species_id: "capsicum-chinense",
  cultivar: "Orange",
  form: "seeds",
  source: "Garden centre",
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
  await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: strings.actions.add }));
}

describe("Add as seed packet", () => {
  it("opens the packet form filled from the wish and saves it with the wish id", async () => {
    const calls = setup(orange, { "POST /api/packets": (b: unknown) => ({ ...packet(), ...(b as object) }) });
    wishlist();
    await gotIt("Orange");
    expect(await screen.findByText(S.fromWish("Orange"))).toBeInTheDocument();
    expect(screen.getByLabelText(P.fields.species)).toHaveValue("capsicum-chinense");
    expect(screen.getByLabelText(P.fields.cultivar)).toHaveValue("Orange");
    expect(screen.getByLabelText(P.fields.source)).toHaveValue("Garden centre");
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
        source: "Garden centre",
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

describe("Add as plant", () => {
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
    await screen.findByLabelText(strings.shortAdd.name);
    expect(screen.getByLabelText(strings.shortAdd.name)).toHaveValue("Monstera");
    expect(screen.getByRole("button", { name: strings.shortAdd.change }).parentElement).toHaveTextContent("Monstera");
    expect(screen.getByRole("button", { name: strings.plants.origins.cutting })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByText(S.savingMoves)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: strings.shortAdd.submit }));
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
    expect(screen.getByLabelText(strings.shortAdd.name)).toHaveValue("Little Miss Figgy");
    expect(screen.getByLabelText(strings.plants.cultivar)).toHaveValue("Little Miss Figgy");
    expect(screen.getByLabelText(strings.plants.notes)).toHaveValue("Compact, fine in a pot.");
    expect(screen.getByRole("textbox", { name: /What is it/ })).toHaveValue("");
    expect(screen.getByRole("button", { name: strings.plants.origins.bought })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: strings.shortAdd.submit })).toBeDisabled();
    const link = screen.getByRole("link", { name: S.addAsSpecies("Dwarf fig") });
    const href = new URL(link.getAttribute("href")!, "http://localhost");
    expect(href.searchParams.get("common")).toBe("Dwarf fig");
    expect(href.searchParams.get("back")).toBe(`/plants/new?wish=${W}`);
    await userEvent.type(screen.getByRole("textbox", { name: /What is it/ }), "hab");
    await userEvent.click(screen.getByRole("radio", { name: "Habanero" }));
    await userEvent.click(screen.getByRole("button", { name: strings.shortAdd.submit }));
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
    await screen.findByLabelText(strings.shortAdd.name);
    await userEvent.click(screen.getByRole("button", { name: strings.shortAdd.submit }));
    expect(await screen.findByRole("alert")).toHaveTextContent(WISH_MESSAGES.alreadyGot);
    expect(screen.getByLabelText(strings.shortAdd.name)).toHaveValue("Monstera");
  });

  it("Add plant preselects ?species= after the detour", async () => {
    setup(figgy);
    renderAt(<AddPlant />, { path: "/plants/new", url: `/plants/new?wish=${W}&species=monstera-deliciosa` });
    await screen.findByText(S.fromWish("Little Miss Figgy"));
    await screen.findByLabelText(strings.shortAdd.name);
    expect(screen.getByRole("button", { name: strings.shortAdd.change }).parentElement).toHaveTextContent("Monstera");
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
    expect(await screen.findByLabelText(strings.kinds.name)).toHaveValue("Passiflora edulis");
    await userEvent.click(screen.getByRole("button", { name: strings.kinds.submit }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/propagation"));
    const q = new URLSearchParams(router.state.location.search);
    expect(Object.fromEntries(q)).toEqual({ tab: "wishlist", wish: W, got: "1", species: "passiflora-edulis" });
  });

  it("names Add plant on the back link and goes back to the form it came from, with no extra history step", async () => {
    mockApi({});
    const back = `/plants/new?wish=${W}`;
    const { router } = renderAt(<NewSpecies />, {
      path: "/settings/species/new",
      url: `/settings/species/new?common=Kiwi&back=${encodeURIComponent(back)}`,
    });
    const link = await screen.findByRole("link", { name: strings.plants.add });
    expect(link).toHaveAttribute("href", back);
    expect(screen.queryByRole("link", { name: strings.settings.sections.species })).toBeNull();
    await userEvent.click(link);
    await waitFor(() => expect(router.state.location.pathname).toBe("/plants/new"));
    expect(router.state.historyAction).toBe("REPLACE");
  });

  it("says Back when it came from another form", async () => {
    mockApi({});
    const back = `/propagation?tab=wishlist&wish=${W}&got=1`;
    renderAt(<NewSpecies />, {
      path: "/settings/species/new",
      url: `/settings/species/new?common=Kiwi&back=${encodeURIComponent(back)}`,
    });
    expect(await screen.findByRole("link", { name: strings.actions.back })).toHaveAttribute("href", back);
  });

  it("keeps the breadcrumb on the species list without a safe back", async () => {
    mockApi({});
    renderAt(<NewSpecies />, {
      path: "/settings/species/new",
      url: `/settings/species/new?back=${encodeURIComponent("/.//evil.com")}`,
    });
    expect(await screen.findByRole("link", { name: strings.settings.sections.species })).toHaveAttribute(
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
    await screen.findByLabelText(strings.kinds.name);
    await userEvent.click(screen.getByRole("button", { name: strings.kinds.submit }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/settings/species/kiwi"));
  });
});

describe("Wishes that name a species", () => {
  it("prefills the packet form with the species a written name matches, with no hint", async () => {
    setup(wish({ id: W, species_text: "habanero", cultivar: "Red", form: "seeds" }));
    wishlist();
    await gotIt("Red");
    expect(await screen.findByText(S.fromWish("Red"))).toBeInTheDocument();
    expect(screen.getByLabelText(P.fields.species)).toHaveValue("capsicum-chinense");
    expect(screen.queryByText(/You wrote/)).toBeNull();
    expect(screen.queryByRole("link", { name: /as a new species/ })).toBeNull();
  });

  it("prefills Add plant with the species a written name matches", async () => {
    setup(wish({ id: W, species_text: "Monstera", form: "plant" }));
    renderAt(<AddPlant />, { path: "/plants/new", url: `/plants/new?wish=${W}` });
    await screen.findByText(S.fromWish("Monstera"));
    await screen.findByLabelText(strings.shortAdd.name);
    expect(screen.getByRole("button", { name: strings.shortAdd.change }).parentElement).toHaveTextContent("Monstera");
    expect(screen.queryByText(/You wrote/)).toBeNull();
  });
});

describe("The new-species detour, end to end", () => {
  // The species list is cached before the detour and the server answers its refetch slowly, as on a phone.
  function detour(w: unknown, common: string, id: string) {
    let added = false;
    const made = { ...species[0], id, names: { common }, source: "custom", edited: false };
    const calls = setup(w, {
      "GET /api/species": async () => {
        await new Promise((r) => setTimeout(r, 150));
        return added ? [...species, made] : species;
      },
      "POST /api/species": () => {
        added = true;
        return made;
      },
    });
    const client = trackClient(
      new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } }),
    );
    /** Opens the last of `urls`; the ones before it are the history behind it. */
    const start = (...urls: string[]) => {
      const router = createMemoryRouter(
        [
          { path: "/propagation", element: <Propagation /> },
          { path: "/plants/new", element: <AddPlant /> },
          { path: "/settings/species/new", element: <NewSpecies /> },
          { path: "*", element: <p>elsewhere</p> },
        ],
        { initialEntries: urls, initialIndex: urls.length - 1 },
      );
      render(
        <QueryClientProvider client={client}>
          <ToastProvider>
            <RouterProvider router={router} />
          </ToastProvider>
        </QueryClientProvider>,
      );
      return router;
    };
    return { calls, start };
  }

  it("comes back to the packet form with the new species picked", async () => {
    const { start } = detour(passion, "Passiflora edulis", "passiflora-edulis");
    const router = start("/propagation?tab=wishlist");
    await gotIt("Passion fruit");
    await userEvent.click(await screen.findByRole("link", { name: S.addAsSpecies("Passiflora edulis") }));
    await userEvent.click(await screen.findByRole("button", { name: strings.kinds.submit }));
    expect(await screen.findByText(S.fromWish("Passion fruit"))).toBeInTheDocument();
    expect(screen.getByLabelText(P.fields.species)).toHaveValue("passiflora-edulis");
    expect(screen.queryByText(/You wrote/)).toBeNull();
    await waitFor(() => expect(router.state.location.search).toBe("?tab=wishlist"));
  });

  it("packet detour: Back on the species page returns to the packet form; Save returns with the species", async () => {
    const { start } = detour(passion, "Passiflora edulis", "passiflora-edulis");
    const router = start("/plants", "/propagation?tab=wishlist");
    await gotIt("Passion fruit");
    await userEvent.click(await screen.findByRole("link", { name: S.addAsSpecies("Passiflora edulis") }));
    expect(router.state.historyAction).toBe("PUSH");
    await screen.findByRole("button", { name: strings.kinds.submit });

    // Changed their mind: phone Back.
    await act(() => router.navigate(-1));
    expect(router.state.location.pathname).toBe("/propagation");
    expect(await screen.findByText(S.fromWish("Passion fruit"))).toBeInTheDocument();
    expect(screen.getByLabelText(P.fields.species)).toHaveValue("");

    // Again, and this time the breadcrumb's Back.
    await userEvent.click(screen.getByRole("link", { name: S.addAsSpecies("Passiflora edulis") }));
    await userEvent.click(await screen.findByRole("link", { name: strings.actions.back }));
    expect(router.state.historyAction).toBe("POP");
    expect(await screen.findByText(S.fromWish("Passion fruit"))).toBeInTheDocument();

    // And saved: back on the form with the species, and one Back leaves for the page before the wishlist.
    await userEvent.click(screen.getByRole("link", { name: S.addAsSpecies("Passiflora edulis") }));
    await userEvent.click(await screen.findByRole("button", { name: strings.kinds.submit }));
    expect(await screen.findByText(S.fromWish("Passion fruit"))).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText(P.fields.species)).toHaveValue("passiflora-edulis"));
    expect(router.state.location.search).toBe("?tab=wishlist");
    await act(() => router.navigate(-1));
    expect(router.state.location.pathname).toBe("/plants");
  });

  it("plant detour: Back on the species page returns to Add plant; Save returns with the species", async () => {
    const { start } = detour(figgy, "Dwarf fig", "dwarf-fig");
    const router = start("/propagation?tab=wishlist", `/plants/new?wish=${W}`);
    await userEvent.click(await screen.findByRole("link", { name: S.addAsSpecies("Dwarf fig") }));
    await screen.findByRole("button", { name: strings.kinds.submit });
    await act(() => router.navigate(-1));
    expect(router.state.location.pathname).toBe("/plants/new");
    expect(await screen.findByRole("textbox", { name: /What is it/ })).toHaveValue("");
    expect(screen.getByText(S.youWrote("Dwarf fig"))).toBeInTheDocument();

    await userEvent.click(screen.getByRole("link", { name: S.addAsSpecies("Dwarf fig") }));
    await userEvent.click(await screen.findByRole("button", { name: strings.kinds.submit }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/plants/new"));
    expect(router.state.historyAction).toBe("POP");
    expect((await screen.findByRole("button", { name: strings.shortAdd.change })).parentElement).toHaveTextContent(
      "Dwarf fig",
    );
    expect(router.state.location.search).toBe(`?wish=${W}`);
    await act(() => router.navigate(-1));
    expect(router.state.location.pathname).toBe("/propagation");
    expect(router.state.location.search).toBe("?tab=wishlist");
  });

  // A memory router's first entry has the key "default".
  it("a detour record applies to its own wish on its own history entry only", async () => {
    const OTHER = "77777777-7777-4777-8777-000000000099";
    setup(figgy);
    startDetour({ key: "default", wishId: OTHER, form: "plant" });
    const one = renderAt(<AddPlant />, { path: "/plants/new", url: `/plants/new?wish=${W}` });
    expect(await screen.findByRole("textbox", { name: /What is it/ })).toHaveValue("");
    one.unmount();

    startDetour({ key: "some-other-entry", wishId: W, form: "plant" });
    handSpecies("monstera-deliciosa");
    const two = renderAt(<AddPlant />, { path: "/plants/new", url: `/plants/new?wish=${W}` });
    expect(await screen.findByRole("textbox", { name: /What is it/ })).toHaveValue("");
    two.unmount();

    // The control: the right wish on the right entry does pick it.
    startDetour({ key: "default", wishId: W, form: "plant" });
    handSpecies("monstera-deliciosa");
    renderAt(<AddPlant />, { path: "/plants/new", url: `/plants/new?wish=${W}` });
    expect((await screen.findByRole("button", { name: strings.shortAdd.change })).parentElement).toHaveTextContent(
      "Monstera",
    );
  });

  it("a stale packet record for another entry or a plant form doesn't open the packet sheet", async () => {
    setup(passion);
    startDetour({ key: "some-other-entry", wishId: W, form: "packet" });
    handSpecies("monstera-deliciosa");
    const one = wishlist();
    await screen.findByText("Passion fruit");
    expect(screen.queryByRole("dialog")).toBeNull();
    one.unmount();

    startDetour({ key: "default", wishId: W, form: "plant" });
    handSpecies("monstera-deliciosa");
    wishlist();
    await screen.findByText("Passion fruit");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("after the packet detour, one Back leaves the wishlist for the page before it", async () => {
    const { start } = detour(passion, "Passiflora edulis", "passiflora-edulis");
    const router = start("/plants", "/propagation?tab=wishlist");
    await gotIt("Passion fruit");
    await userEvent.click(await screen.findByRole("link", { name: S.addAsSpecies("Passiflora edulis") }));
    await userEvent.click(await screen.findByRole("button", { name: strings.kinds.submit }));
    expect(await screen.findByText(S.fromWish("Passion fruit"))).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.search).toBe("?tab=wishlist"));
    await act(() => router.navigate(-1));
    expect(router.state.location.pathname).toBe("/plants");
    expect(await screen.findByText("elsewhere")).toBeInTheDocument();
  });

  it("after the plant detour, one Back leaves Add plant for the wishlist", async () => {
    const { start } = detour(figgy, "Dwarf fig", "dwarf-fig");
    const router = start("/propagation?tab=wishlist", `/plants/new?wish=${W}`);
    await userEvent.click(await screen.findByRole("link", { name: S.addAsSpecies("Dwarf fig") }));
    await userEvent.click(await screen.findByRole("button", { name: strings.kinds.submit }));
    expect((await screen.findByRole("button", { name: strings.shortAdd.change })).parentElement).toHaveTextContent(
      "Dwarf fig",
    );
    await act(() => router.navigate(-1));
    expect(router.state.location.pathname).toBe("/propagation");
    expect(router.state.location.search).toBe("?tab=wishlist");
  });

  it("comes back to Add plant with the new species picked", async () => {
    const { start } = detour(figgy, "Dwarf fig", "dwarf-fig");
    const router = start(`/plants/new?wish=${W}`);
    await userEvent.click(await screen.findByRole("link", { name: S.addAsSpecies("Dwarf fig") }));
    await userEvent.click(await screen.findByRole("button", { name: strings.kinds.submit }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/plants/new"));
    expect((await screen.findByRole("button", { name: strings.shortAdd.change })).parentElement).toHaveTextContent(
      "Dwarf fig",
    );
    expect(screen.queryByText(/You wrote/)).toBeNull();
  });
});

describe("Adding from a wish: edges", () => {
  it("clears the detour params and opens the form when the species don't load", async () => {
    setup(passion, { "GET /api/species": httpError(500, "Broken", "internal") });
    const { router } = wishlist(`/propagation?tab=wishlist&wish=${W}&got=1&species=passiflora-edulis`);
    await waitFor(() => expect(router.state.location.search).toBe("?tab=wishlist"));
    expect(await screen.findByText(S.fromWish("Passion fruit"))).toBeInTheDocument();
  });

  it("Add plant from a wish goes back to the wishlist", async () => {
    setup(monstera);
    renderAt(<AddPlant />, { path: "/plants/new", url: `/plants/new?wish=${W}` });
    await screen.findByText(S.fromWish("Monstera"));
    expect(screen.getByRole("link", { name: strings.pages.propagation })).toHaveAttribute(
      "href",
      "/propagation?tab=wishlist",
    );
  });

  it("Add plant without a wish goes back to Plants", async () => {
    setup(monstera);
    renderAt(<AddPlant />, { path: "/plants/new", url: "/plants/new" });
    expect(await screen.findByRole("link", { name: strings.pages.plants })).toHaveAttribute("href", "/plants");
  });

  it("refetches the wish after a refused plant save", async () => {
    const calls = setup(monstera, { "POST /api/plants": httpError(409, WISH_MESSAGES.alreadyGot) });
    renderAt(<AddPlant />, { path: "/plants/new", url: `/plants/new?wish=${W}` });
    await screen.findByText(S.fromWish("Monstera"));
    await screen.findByLabelText(strings.shortAdd.name);
    const reads = () => calls.filter((c) => c.method === "GET" && c.path === `/api/wishes/${W}`).length;
    const before = reads();
    await userEvent.click(screen.getByRole("button", { name: strings.shortAdd.submit }));
    await screen.findByRole("alert");
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
  });

  it("swaps the packet form for what the wish became when a save finds it already got", async () => {
    let posted = false;
    setup(orange, {
      "GET /api/wishes": () => [
        posted ? { ...orange, got_at: "2026-11-25T10:00:00Z", got_packet_id: packet().id } : orange,
      ],
      "POST /api/packets": () => {
        posted = true;
        return httpError(409, WISH_MESSAGES.alreadyGot);
      },
    });
    wishlist();
    await gotIt("Orange");
    await userEvent.type(await screen.findByLabelText(P.fields.countExact), "20");
    await userEvent.click(screen.getByRole("button", { name: P.save }));
    const link = await screen.findByRole("link", { name: S.isNowPacket("Orange") });
    expect(link).toHaveAttribute("href", `/packets/${packet().id}`);
    expect(link.closest("p")).toHaveTextContent(`${S.alreadyGotLead}${S.isNowPacket("Orange")}.`);
    expect(screen.queryByRole("button", { name: P.save })).toBeNull();
  });

  it("Add plant for a got wish says so and links the plant instead of the form", async () => {
    const PL = "11111111-1111-4111-8111-000000000009";
    setup({ ...monstera, got_at: "2026-11-25T10:00:00Z", got_plant_id: PL });
    renderAt(<AddPlant />, { path: "/plants/new", url: `/plants/new?wish=${W}` });
    expect(await screen.findByRole("link", { name: S.isNowPlant("Monstera") })).toHaveAttribute(
      "href",
      `/plants/${PL}`,
    );
    expect(screen.queryByRole("button", { name: strings.shortAdd.submit })).toBeNull();
  });

  it("Add plant for a got wish whose plant is gone just says it's got", async () => {
    setup({ ...monstera, got_at: "2026-11-25T10:00:00Z" });
    renderAt(<AddPlant />, { path: "/plants/new", url: `/plants/new?wish=${W}` });
    expect(await screen.findByText(S.alreadyGot)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: strings.shortAdd.submit })).toBeNull();
  });

  it("Add plant shows the form from the cached wishlist when the wish can't be fetched", async () => {
    setup(monstera, { [`GET /api/wishes/${W}`]: httpError(500, "Broken", "internal") });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    client.setQueryData(["wishes", "list", true], [monstera]);
    renderAt(<AddPlant />, { path: "/plants/new", url: `/plants/new?wish=${W}`, client });
    expect(await screen.findByText(S.fromWish("Monstera"))).toBeInTheDocument();
    expect(await screen.findByLabelText(strings.shortAdd.name)).toHaveValue("Monstera");
    expect(screen.queryByText(strings.errors.internal)).toBeNull();
  });

  it("Add plant with no species yet still offers the wish's species", async () => {
    setup(figgy, { "GET /api/species": [] });
    renderAt(<AddPlant />, { path: "/plants/new", url: `/plants/new?wish=${W}` });
    expect(await screen.findByText(S.youWrote("Dwarf fig"))).toBeInTheDocument();
    expect(screen.getByRole("link", { name: S.addAsSpecies("Dwarf fig") })).toBeInTheDocument();
  });

  it("Add plant shows a placeholder while the wish loads", async () => {
    setup(monstera, {
      [`GET /api/wishes/${W}`]: async () => {
        await new Promise((r) => setTimeout(r, 200));
        return monstera;
      },
    });
    const { container } = renderAt(<AddPlant />, { path: "/plants/new", url: `/plants/new?wish=${W}` });
    await waitFor(() => expect(container.querySelector(".skeleton")).not.toBeNull());
    expect(await screen.findByLabelText(strings.shortAdd.name)).toHaveValue("Monstera");
    expect(container.querySelector(".skeleton")).toBeNull();
  });

  it("Add plant ignores a ?wish= that isn't an id", async () => {
    const calls = setup(monstera);
    renderAt(<AddPlant />, { path: "/plants/new", url: "/plants/new?wish=../plants/x" });
    expect(await screen.findByLabelText(strings.shortAdd.name)).toHaveValue("");
    expect(calls.some((c) => c.path.startsWith("/api/wishes"))).toBe(false);
    expect(calls.some((c) => c.path.startsWith("/api/plants/"))).toBe(false);
  });

  it("offers the existing species when the new one's name is taken", async () => {
    const taken = { ...species[0], id: "passiflora-edulis", names: { common: "Passiflora edulis" } };
    mockApi({ "GET /api/species": [...species, taken] });
    const back = `/propagation?tab=wishlist&wish=${W}&got=1`;
    renderAt(<NewSpecies />, {
      path: "/settings/species/new",
      url: `/settings/species/new?common=Passiflora%20edulis&back=${encodeURIComponent(back)}`,
    });
    expect(await screen.findByText(strings.kinds.exists, { exact: false })).toBeInTheDocument();
    const link = screen.getByRole("link", { name: strings.species.pickExisting("Passiflora edulis") });
    const href = new URL(link.getAttribute("href")!, "http://localhost");
    expect(href.pathname).toBe("/propagation");
    expect(Object.fromEntries(href.searchParams)).toEqual({
      tab: "wishlist",
      wish: W,
      got: "1",
      species: "passiflora-edulis",
    });
    expect(screen.getByRole("button", { name: strings.kinds.submit })).toBeDisabled();
  });
});

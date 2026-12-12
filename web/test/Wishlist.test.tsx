import { WISH_MESSAGES } from "@rhizel/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Propagation } from "../src/pages/Propagation";
import { strings } from "../src/strings";
import { PACKET_ID, packet, ROOM, settingsFixture, species, wish } from "./fixtures";
import { setWide } from "./media";
import { httpError, mockApi, renderAt } from "./render";

const S = strings.wishes;
const W1 = "77777777-7777-4777-8777-000000000001";
const W2 = "77777777-7777-4777-8777-000000000002";
const W3 = "77777777-7777-4777-8777-000000000003";
const W4 = "77777777-7777-4777-8777-000000000004";
const W5 = "77777777-7777-4777-8777-000000000005";
const PLANT_ID = "11111111-1111-4111-8111-000000000009";

const figgy = wish({
  id: W1,
  species_text: "Dwarf fig",
  cultivar: "Little Miss Figgy",
  form: "plant",
  source: "Garden centre",
  link: "https://example.com/figgy",
  notes: "Compact, fine in a pot.",
});
const orange = wish({ id: W5, species_id: "capsicum-chinense", cultivar: "Orange", form: "seeds" });
const lily = wish({ id: W2, species_text: "Spider lily", form: "plant" });
const mara = wish({
  id: W3,
  species_text: "Strawberry",
  cultivar: "Mara des Bois",
  form: "plant",
  from_month: "2027-03",
  ready: false,
});
const monstera = wish({
  id: W4,
  species_id: "monstera-deliciosa",
  form: "cutting",
  got_at: "2026-11-24T10:00:00Z",
  got_plant_id: PLANT_ID,
});

function setup(list: unknown[] = [figgy, orange, lily, mara, monstera], extra: Record<string, unknown> = {}) {
  return mockApi({
    "GET /api/locations": [ROOM],
    "GET /api/vessels": [],
    "GET /api/seed-batches": [],
    "GET /api/plants": [],
    "GET /api/packets": [packet()],
    "GET /api/species": species,
    "GET /api/wishes": (_b: unknown, url: URL) =>
      url.searchParams.get("include_got") ? list : list.filter((w) => !(w as { got_at: unknown }).got_at),
    ...extra,
  });
}
const tab = () => renderAt(<Propagation />, { path: "/propagation", url: "/propagation?tab=wishlist" });
const rowOf = (name: string) => screen.getByText(name).closest(".kit-row") as HTMLElement;

afterEach(() => {
  setWide(false);
  vi.useRealTimers();
});
/** Today is 15 November 2026 (only Date is faked, so timers and user events run as usual). */
const fixToday = () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-15T12:00:00Z"));
};

describe("Supplies extra off", () => {
  it("Propagate has no Wishlist tab, and ?tab=wishlist falls back to Vessels", async () => {
    setup(undefined, { "GET /api/settings": settingsFixture({ extras: { supplies: false } }) });
    tab();
    expect(await screen.findByRole("button", { name: strings.packets.tabs.seeds })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("button", { name: S.tab })).toBeNull());
    expect(screen.queryByText("Little Miss Figgy")).toBeNull();
  });
});

describe("Wishlist tab", () => {
  it("switches to the wishlist with Ready and Waiting in server order", async () => {
    setup();
    renderAt(<Propagation />, { path: "/propagation", url: "/propagation" });
    await userEvent.click(await screen.findByRole("button", { name: S.tab }));
    await screen.findByText("Little Miss Figgy");
    expect(screen.getByText("4 wishes · 3 ready")).toBeInTheDocument();
    const titles = [...document.querySelectorAll(".kit-row-title")].map((e) => e.textContent);
    expect(titles).toEqual(["Little Miss Figgy", "Orange", "Spider lily", "Mara des Bois"]);
    const groups = [...document.querySelectorAll(".group-h-title")].map((e) => e.textContent);
    expect(groups).toEqual([S.ready, S.waiting]);
    // The got wish stays hidden until asked for.
    expect(screen.queryByText("Monstera")).toBeNull();
  });

  it("writes the species under a cultivar, then the form and source", async () => {
    setup();
    tab();
    await screen.findByText("Little Miss Figgy");
    expect(within(rowOf("Little Miss Figgy")).getByText("Dwarf fig · Plant · Garden centre")).toBeInTheDocument();
    expect(within(rowOf("Orange")).getByText("Habanero · Seeds")).toBeInTheDocument();
    expect(within(rowOf("Spider lily")).getByText("Plant")).toBeInTheDocument();
  });

  it("says when a waiting wish can be got", async () => {
    setup();
    tab();
    await screen.findByText("Mara des Bois");
    expect(within(rowOf("Mara des Bois")).getByText("From March")).toBeInTheDocument();
    expect(within(rowOf("Spider lily")).queryByText(/^From /)).toBeNull();
  });

  it("says when the wishlist is empty", async () => {
    setup([]);
    tab();
    expect(await screen.findByText(S.none)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: S.showGot(0) })).toBeNull();
    // The zero-count line keeps its height but is hidden until the first wish arrives.
    expect(screen.getByText("0 wishes · 0 ready")).toHaveClass("zero-line");
  });

  it("puts Ready and Waiting side by side on wide screens", async () => {
    setWide(true);
    setup();
    tab();
    await screen.findByText("Little Miss Figgy");
    const columns = document.querySelector(".wish-columns")!;
    const heads = [...columns.children].map((c) => c.querySelector(".group-h-title")?.textContent);
    expect(heads).toEqual([S.ready, S.waiting]);
    expect(within(columns.children[1] as HTMLElement).getByText("Mara des Bois")).toBeInTheDocument();
  });

  it("reveals got wishes and links what they became", async () => {
    setup();
    tab();
    await screen.findByText("Little Miss Figgy");
    await userEvent.click(screen.getByRole("button", { name: S.showGot(1) }));
    expect(await screen.findByText("Monstera")).toBeInTheDocument();
    expect(screen.getByText(S.got)).toBeInTheDocument();
    expect(within(rowOf("Monstera")).getByText("Cutting · owned 24 Nov · now a plant")).toBeInTheDocument();
    await userEvent.click(rowOf("Monstera"));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("link", { name: "Monstera plant" })).toHaveAttribute("href", `/plants/${PLANT_ID}`);
    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("button", { name: S.hideGot }));
    expect(screen.queryByText("Monstera")).toBeNull();
  });

  it("links a got packet", async () => {
    setup([
      wish({
        cultivar: "Habanada",
        species_id: "capsicum-chinense",
        got_at: "2026-12-03T10:00:00Z",
        got_packet_id: PACKET_ID,
      }),
    ]);
    tab();
    await userEvent.click(await screen.findByRole("button", { name: S.showGot(1) }));
    await userEvent.click(rowOf("Habanada"));
    expect(within(screen.getByRole("dialog")).getByRole("link", { name: "Habanada packet" })).toHaveAttribute(
      "href",
      `/packets/${PACKET_ID}`,
    );
  });
});

describe("A wish's sheet", () => {
  it("opens with Add as plant, Edit, Remove and the link in a new tab", async () => {
    setup();
    tab();
    await userEvent.click(await screen.findByText("Little Miss Figgy"));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("button", { name: strings.actions.add })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: S.edit })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: S.remove })).toBeInTheDocument();
    expect(within(dialog).getByText(S.notInSpecies).closest("dd")).toHaveTextContent(`Dwarf fig ${S.notInSpecies}`);
    expect(within(dialog).getByText("Garden centre")).toBeInTheDocument();
    const link = within(dialog).getByRole("link", { name: S.openLink });
    expect(link.tagName).toBe("A");
    expect(link).toHaveAttribute("href", "https://example.com/figgy");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("puts Open link and Add as plant above Edit and Remove on a phone", async () => {
    setup();
    tab();
    await userEvent.click(await screen.findByText("Little Miss Figgy"));
    const dialog = screen.getByRole("dialog");
    const order = [...dialog.querySelectorAll(".wish-action")].map((e) => e.textContent);
    expect(order).toEqual([S.openLink, S.gotIt.plant, S.edit, S.remove]);
    expect(within(dialog).getByRole("button", { name: S.remove })).not.toHaveClass("button-danger");
    expect(dialog.querySelectorAll(".wish-kv").length).toBe(3);
  });

  it("puts Remove on the left and Edit, Add as plant on the right on a wide screen", async () => {
    setWide(true);
    setup();
    tab();
    await userEvent.click(await screen.findByText("Mara des Bois"));
    const row = screen.getByRole("dialog").querySelector(".wish-actions-row")!;
    expect([...row.querySelectorAll(".wish-action")].map((e) => e.textContent)).toEqual([
      S.remove,
      S.edit,
      S.gotIt.plant,
    ]);
    // A waiting wish shows its month first.
    expect(screen.getByRole("dialog").querySelector(".wish-kv dt")).toHaveTextContent(S.details.from);
  });

  it("names the main action by what the wish becomes", async () => {
    setup([
      wish({ id: W2, species_text: "Basil", form: "seeds" }),
      wish({ id: W5, species_text: "Fig", form: "cutting" }),
    ]);
    tab();
    await userEvent.click(await screen.findByText("Basil"));
    expect(within(screen.getByRole("dialog")).getByRole("button", { name: S.gotIt.seeds })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await userEvent.click(await screen.findByText("Fig"));
    expect(within(screen.getByRole("dialog")).getByRole("button", { name: S.gotIt.cutting })).toBeInTheDocument();
  });

  it("marks required fields and keeps optional labels clean", async () => {
    setup();
    tab();
    await userEvent.click(screen.getByRole("button", { name: S.add }));
    const dialog = await screen.findByRole("dialog");
    for (const label of ["Cultivar", "Where to get it", "Link", "Notes"])
      expect(within(dialog).getByText(label)).toBeInTheDocument();
    const speciesLabel = within(dialog).getByText("Species");
    expect(speciesLabel).toHaveClass("field-req");
    expect(within(dialog).getByLabelText("Species")).toHaveAttribute("aria-required", "true");
  });

  it("labels the details without (optional), and puts long text under its label", async () => {
    setup([
      wish({
        id: W2,
        species_text: "Spider lily",
        source: "The garden centre on the far side of town",
        notes: "Short",
        from_month: "2099-03",
        ready: false,
      }),
    ]);
    tab();
    await userEvent.click(await screen.findByText("Spider lily"));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByText(/\(optional\)/)).toBeNull();
    const kv = (label: string) => within(dialog).getByText(label, { selector: "dt" }).parentElement!;
    expect(kv(S.details.from)).not.toHaveClass("wish-kv-block");
    expect(kv(S.details.source)).toHaveClass("wish-kv-block");
    expect(kv(S.details.notes)).toHaveClass("wish-kv-block");
  });

  it("treats a written name that matches a species as that species", async () => {
    setup([wish({ id: W2, species_text: "habanero", cultivar: "Red", form: "seeds" })]);
    tab();
    await userEvent.click(await screen.findByText("Red"));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByText(S.notInSpecies)).toBeNull();
    expect(within(dialog).getByText(S.fields.species).nextElementSibling).toHaveTextContent("Habanero");
  });

  it("shows no link that isn't http or https", async () => {
    setup([wish({ id: W2, species_text: "Spider lily", link: "javascript:alert(1)" })]);
    tab();
    await userEvent.click(await screen.findByText("Spider lily"));
    expect(within(screen.getByRole("dialog")).queryByRole("link", { name: S.openLink })).toBeNull();
  });

  it("lets a waiting wish be got early", async () => {
    setup();
    tab();
    await userEvent.click(await screen.findByText("Mara des Bois"));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("button", { name: strings.actions.add })).toBeInTheDocument();
    expect(within(dialog).queryByRole("link", { name: S.openLink })).toBeNull();
  });

  it("removes a wish after asking", async () => {
    const calls = setup(undefined, { [`DELETE /api/wishes/${W2}`]: { deleted: true } });
    tab();
    await userEvent.click(await screen.findByText("Spider lily"));
    const dialog = screen.getByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: S.remove }));
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    expect(within(dialog).getByText(S.removeAsk("Spider lily"))).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: S.removeConfirm }));
    await vi.waitFor(() => expect(calls.find((c) => c.method === "DELETE")?.path).toBe(`/api/wishes/${W2}`));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("puts a got wish back on the list", async () => {
    const calls = setup(undefined, { [`POST /api/wishes/${W4}/back`]: { ...monstera, got_at: null } });
    tab();
    await userEvent.click(await screen.findByRole("button", { name: S.showGot(1) }));
    await userEvent.click(rowOf("Monstera"));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByRole("button", { name: /^Add as / })).toBeNull();
    await userEvent.click(within(dialog).getByRole("button", { name: S.putBack }));
    await vi.waitFor(() => expect(calls.find((c) => c.method === "POST")?.path).toBe(`/api/wishes/${W4}/back`));
  });

  it("edits a wish, linking a species picked from the list", async () => {
    const calls = setup(undefined, { [`PATCH /api/wishes/${W2}`]: (b: object) => ({ ...lily, ...b }) });
    tab();
    await userEvent.click(await screen.findByText("Spider lily"));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: S.edit }));
    const dialog = screen.getByRole("dialog");
    const sp = within(dialog).getByLabelText(S.fields.species);
    expect(sp).toHaveValue("Spider lily");
    await userEvent.clear(sp);
    await userEvent.type(sp, "Monstera");
    await userEvent.click(within(dialog).getByRole("button", { name: S.save }));
    await vi.waitFor(() =>
      expect(calls.find((c) => c.method === "PATCH")?.body).toMatchObject({
        species_id: "monstera-deliciosa",
        species_text: null,
        form: "plant",
      }),
    );
  });
});

describe("Editing a wish", () => {
  it("keeps the linked species when only the notes change, even with a twin name", async () => {
    const twin = { ...species[0]!, id: "capsicum-twin" };
    const linked = wish({ id: W5, species_id: "capsicum-twin", form: "seeds" });
    const calls = setup([linked], {
      "GET /api/species": [...species, twin],
      [`PATCH /api/wishes/${W5}`]: (b: object) => ({ ...linked, ...b }),
    });
    tab();
    await userEvent.click(await screen.findByText("Habanero"));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: S.edit }));
    const dialog = screen.getByRole("dialog");
    await userEvent.type(within(dialog).getByLabelText(S.fields.notes), "Hot");
    await userEvent.click(within(dialog).getByRole("button", { name: S.save }));
    await vi.waitFor(() =>
      expect(calls.find((c) => c.method === "PATCH")?.body).toMatchObject({
        species_id: "capsicum-twin",
        species_text: null,
        notes: "Hot",
      }),
    );
  });

  it("sends null for cleared fields", async () => {
    const calls = setup(undefined, { [`PATCH /api/wishes/${W1}`]: (b: object) => ({ ...figgy, ...b }) });
    tab();
    await userEvent.click(await screen.findByText("Little Miss Figgy"));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: S.edit }));
    const dialog = screen.getByRole("dialog");
    for (const label of [S.fields.source, S.fields.link, S.fields.notes])
      await userEvent.clear(within(dialog).getByLabelText(label));
    await userEvent.click(within(dialog).getByRole("button", { name: S.save }));
    await vi.waitFor(() =>
      expect(calls.find((c) => c.method === "PATCH")?.body).toMatchObject({
        species_text: "Dwarf fig",
        cultivar: "Little Miss Figgy",
        source: null,
        link: null,
        notes: null,
      }),
    );
  });

  it("Cancel on Edit goes back to the wish's sheet", async () => {
    setup();
    tab();
    await userEvent.click(await screen.findByText("Little Miss Figgy"));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: S.edit }));
    expect(screen.getByRole("dialog", { name: S.editTitle })).toBeInTheDocument();
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: strings.actions.cancel }));
    expect(await screen.findByRole("dialog", { name: "Little Miss Figgy" })).toBeInTheDocument();
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: S.edit }));
    await userEvent.keyboard("{Escape}");
    expect(await screen.findByRole("dialog", { name: "Little Miss Figgy" })).toBeInTheDocument();
  });

  it("shows the saved values at once, before the list refetches", async () => {
    let list = [figgy];
    setup(undefined, {
      "GET /api/wishes": async () => {
        await new Promise((r) => setTimeout(r, 400));
        return list;
      },
      [`PATCH /api/wishes/${W1}`]: (b: object) => {
        list = [{ ...figgy, ...b }];
        return list[0];
      },
    });
    tab();
    await userEvent.click(await screen.findByText("Little Miss Figgy"));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: S.edit }));
    const notes = within(screen.getByRole("dialog")).getByLabelText(S.fields.notes);
    await userEvent.clear(notes);
    await userEvent.type(notes, "Repot in spring");
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: S.save }));
    const sheet = await screen.findByRole("dialog", { name: "Little Miss Figgy" });
    expect(within(sheet).getByText("Repot in spring")).toBeInTheDocument();
    expect(within(sheet).queryByText("Compact, fine in a pot.")).toBeNull();
  });

  it("marks a bad link invalid, and the I want radios share a name of their own", async () => {
    setup();
    tab();
    await screen.findByText("Little Miss Figgy");
    await userEvent.click(screen.getByRole("button", { name: S.add }));
    const dialog = screen.getByRole("dialog");
    const link = within(dialog).getByLabelText(S.fields.link);
    expect(link).not.toHaveAttribute("aria-invalid");
    await userEvent.type(link, "shop.example");
    expect(link).toHaveAttribute("aria-invalid", "true");
    const names = within(dialog)
      .getAllByRole("radio")
      .map((r) => r.getAttribute("name"));
    expect(new Set(names).size).toBe(1);
    expect(names[0]).not.toBe("wish-form");
  });

  it("keeps focus in the dialog when the month or Remove swap their buttons", async () => {
    setup();
    tab();
    await userEvent.click(await screen.findByText("Spider lily"));
    let dialog = screen.getByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: S.remove }));
    const confirm = within(dialog).getByRole("button", { name: S.removeConfirm });
    expect(confirm).toHaveFocus();
    await userEvent.click(
      within(confirm.closest(".wish-confirm-foot") as HTMLElement).getByRole("button", {
        name: strings.actions.cancel,
      }),
    );
    expect(within(dialog).getByRole("button", { name: S.remove })).toHaveFocus();
    await userEvent.keyboard("{Escape}");

    await userEvent.click(screen.getByRole("button", { name: S.add }));
    dialog = screen.getByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: S.fields.addFrom }));
    expect(within(dialog).getByLabelText(S.fields.from)).toHaveFocus();
    await userEvent.click(within(dialog).getByRole("button", { name: S.fields.removeMonth }));
    expect(within(dialog).getByRole("button", { name: S.fields.addFrom })).toHaveFocus();
  });

  it("names the wish once in the sheet's header (the icon is decoration)", async () => {
    setup();
    tab();
    await userEvent.click(await screen.findByText("Little Miss Figgy"));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByRole("img", { name: "Little Miss Figgy" })).toBeNull();
    expect(within(dialog).getByRole("heading", { name: "Little Miss Figgy" })).toBeInTheDocument();
  });

  it("ties the hints to their fields", async () => {
    setup();
    tab();
    await screen.findByText("Little Miss Figgy");
    await userEvent.click(screen.getByRole("button", { name: S.add }));
    const dialog = screen.getByRole("dialog");
    const sp = within(dialog).getByLabelText(S.fields.species);
    expect(sp).toHaveAccessibleDescription(S.fields.speciesHint);
    await userEvent.type(sp, "Spider lily");
    expect(sp).toHaveAccessibleDescription(`Spider lily ${S.notInSpecies}`);
    const link = within(dialog).getByLabelText(S.fields.link);
    await userEvent.type(link, "javascript:alert(1)");
    expect(link).toHaveAccessibleDescription(WISH_MESSAGES.badLink);
    expect(within(dialog).getByRole("button", { name: S.add })).toBeDisabled();
  });
});

describe("Adding a wish", () => {
  it("says why the form can't open when the species don't load", async () => {
    setup(undefined, { "GET /api/species": httpError(500, "Broken", "internal") });
    tab();
    await screen.findByText("Little Miss Figgy");
    await userEvent.click(screen.getByRole("button", { name: S.add }));
    expect(await within(screen.getByRole("dialog")).findByText(strings.errors.loadInternal)).toBeInTheDocument();
  });

  it("POSTs a free-text plant from the header", async () => {
    const calls = setup(undefined, { "POST /api/wishes": (b: object) => wish(b as Record<string, unknown>) });
    tab();
    await screen.findByText("Little Miss Figgy");
    await userEvent.click(screen.getByRole("button", { name: S.add }));
    const dialog = screen.getByRole("dialog");
    const save = within(dialog).getByRole("button", { name: S.add });
    expect(save).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText(S.fields.species), "Spider lily");
    await userEvent.click(within(dialog).getByRole("radio", { name: S.forms.plant }));
    await userEvent.click(save);
    await vi.waitFor(() =>
      expect(calls.find((c) => c.method === "POST")?.body).toEqual({ species_text: "Spider lily", form: "plant" }),
    );
  });

  it("picks a month, from this month to three years ahead", async () => {
    fixToday();
    const calls = setup(undefined, { "POST /api/wishes": (b: object) => wish(b as Record<string, unknown>) });
    tab();
    await screen.findByText("Little Miss Figgy");
    await userEvent.click(screen.getByRole("button", { name: S.add }));
    const dialog = screen.getByRole("dialog");
    await userEvent.type(within(dialog).getByLabelText(S.fields.cultivar), "Albion");
    await userEvent.click(within(dialog).getByRole("button", { name: S.fields.addFrom }));
    const month = within(dialog).getByLabelText(S.fields.from);
    const values = within(month)
      .getAllByRole("option")
      .map((o) => (o as HTMLOptionElement).value);
    expect(values[0]).toBe("2026-11");
    expect(values.at(-1)).toBe("2029-12");
    await userEvent.selectOptions(month, "2027-03");
    expect(within(month).getByRole("option", { selected: true })).toHaveTextContent("March 2027");
    await userEvent.click(within(dialog).getByRole("button", { name: S.add }));
    await vi.waitFor(() =>
      expect(calls.find((c) => c.method === "POST")?.body).toEqual({
        cultivar: "Albion",
        form: "seeds",
        from_month: "2027-03",
      }),
    );
  });

  it("keeps a stored month later than the range at the end", async () => {
    fixToday();
    const far = "2031-06";
    const later = wish({
      id: W3,
      species_text: "Strawberry",
      cultivar: "Far",
      form: "plant",
      from_month: far,
      ready: false,
    });
    setup([later]);
    tab();
    await userEvent.click(await screen.findByText("Far"));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: S.edit }));
    const month = within(screen.getByRole("dialog")).getByLabelText(S.fields.from);
    expect(month).toHaveValue(far);
    const values = within(month)
      .getAllByRole("option")
      .map((o) => (o as HTMLOptionElement).value);
    expect(values.at(-1)).toBe(far);
    expect(values[0]).toBe("2026-11");
    expect(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove month" })).toBeInTheDocument();
  });

  it("starts a new month at next month, so the wish waits", async () => {
    fixToday();
    setup();
    tab();
    await screen.findByText("Little Miss Figgy");
    await userEvent.click(screen.getByRole("button", { name: S.add }));
    const dialog = screen.getByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: S.fields.addFrom }));
    expect(within(dialog).getByLabelText(S.fields.from)).toHaveValue("2026-12");
  });

  it("drops a removed month", async () => {
    const calls = setup(undefined, { "POST /api/wishes": (b: object) => wish(b as Record<string, unknown>) });
    tab();
    await screen.findByText("Little Miss Figgy");
    await userEvent.click(screen.getByRole("button", { name: S.add }));
    const dialog = screen.getByRole("dialog");
    await userEvent.type(within(dialog).getByLabelText(S.fields.cultivar), "Albion");
    await userEvent.click(within(dialog).getByRole("button", { name: S.fields.addFrom }));
    await userEvent.click(within(dialog).getByRole("button", { name: S.fields.removeMonth }));
    expect(within(dialog).queryByRole("combobox", { name: S.fields.from })).toBeNull();
    await userEvent.click(within(dialog).getByRole("button", { name: S.add }));
    await vi.waitFor(() =>
      expect(calls.find((c) => c.method === "POST")?.body).toEqual({ cultivar: "Albion", form: "seeds" }),
    );
  });
});

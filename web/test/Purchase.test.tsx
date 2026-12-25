import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Costs } from "../src/pages/Costs";
import { strings } from "../src/strings";
import { setMedia, setWide } from "./media";
import { httpError, mockApi, renderAt } from "./render";

const P = strings.costs.purchases;
const plain = (s: string | null) => (s ?? "").replace(/\s/g, " ");

beforeEach(() => {
  vi.spyOn(navigator, "language", "get").mockReturnValue("pl-PL");
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:receipt"), revokeObjectURL: vi.fn() }));
});
afterEach(() => {
  vi.restoreAllMocks();
});

const ids = {
  a: "00000000-0000-4000-8000-00000000000a",
  b: "00000000-0000-4000-8000-00000000000b",
  c: "00000000-0000-4000-8000-00000000000c",
  soil: "00000000-0000-4000-8000-0000000000f1",
  feed: "00000000-0000-4000-8000-0000000000f2",
  line1: "00000000-0000-4000-8000-0000000000e1",
  line2: "00000000-0000-4000-8000-0000000000e2",
};
const plant = (id: string, name: string) => ({
  id,
  name,
  species: { id: "s1", common: "Monstera", latin: null },
  status: "alive",
  placement: { type: "vessel", vessel_id: "v1", vessel_name: "Big pot", location_id: "r1", since: "2026-11-01" },
});
const SUMMARY = {
  from: "2026-11-01",
  to: "2026-11-26",
  currency: "PLN",
  spent_minor: 0,
  bought_minor: 0,
  electricity_minor: 0,
  kwh: 0,
  kwh_price: null,
  grown_minor: 0,
  grown: { grams: 0, pieces: 0 },
  by_kind: [],
  by_room: [],
  electricity: [],
  not_counted: [],
  purchases: [],
};
const VIEW = {
  id: "p1",
  bought_on: "2026-11-14",
  shop: "Garden centre",
  note: null,
  total_minor: 8399,
  receipts: [],
  lines: [
    {
      id: ids.line1,
      what: "Pots ×3",
      amount_minor: 5400,
      quantity: 1,
      link: null,
      split: {
        mode: "ratio",
        targets: [
          { type: "plant", id: ids.a, name: "Monstera A", room: "Living room", typed: 2, share_minor: 2700 },
          { type: "plant", id: ids.b, name: "Monstera B", room: "Bedroom", typed: 1, share_minor: 1350 },
        ],
      },
      kind: "other",
    },
    { id: ids.line2, what: "Soil 20 l", amount_minor: 2999, quantity: 1, link: null, split: null, kind: "other" },
  ],
};

function setup(url: string, extra: Record<string, unknown> = {}) {
  const calls = mockApi({
    "GET /api/costs/summary": SUMMARY,
    "GET /api/settings": { timezone: "UTC", currency: "PLN" },
    "GET /api/plants": [plant(ids.a, "Monstera A"), plant(ids.b, "Monstera B"), plant(ids.c, "Monstera C")],
    "GET /api/systems": [],
    "GET /api/vessels": [],
    "GET /api/locations": [],
    "GET /api/seed-batches": [],
    "GET /api/species": [],
    "GET /api/packets": [],
    "GET /api/equipment": [],
    "GET /api/products": [
      { id: ids.soil, name: "Soil", product_role: "other", unit: "kg", archived_at: null },
      { id: ids.feed, name: "Grow feed", product_role: "other", unit: "ml", archived_at: null },
    ],
    "POST /api/purchases": (body: { lines: unknown[] }) => ({ ...VIEW, id: "p-new", ...(body as object) }),
    "GET /api/purchases/p1": VIEW,
    "PATCH /api/purchases/p1": VIEW,
    "DELETE /api/purchases/p1": { deleted: true },
    "POST /api/photos": { id: "ph1" },
    ...extra,
  });
  const view = renderAt(<Costs />, { path: "/costs", url });
  return { calls, router: view.router };
}
const posted = (calls: { method: string; path: string; body: unknown }[], method = "POST", path = "/api/purchases") =>
  calls.find((c) => c.method === method && c.path === path)?.body as {
    lines: Record<string, unknown>[];
    [k: string]: unknown;
  };

/** Phone: the line sheet a new purchase opens on, else "+ Add a line"; type what and amount in it. */
async function addLine(user: ReturnType<typeof userEvent.setup>, what: string, amount: string) {
  await screen.findByRole("button", { name: P.addLine });
  if (!screen.queryByRole("dialog", { name: P.line }))
    await user.click(screen.getByRole("button", { name: P.addLine }));
  const sheet = await screen.findByRole("dialog", { name: P.line });
  await user.type(within(sheet).getByLabelText(P.what), what);
  await user.type(within(sheet).getByLabelText(P.amount), amount);
  return sheet;
}

async function pickTargets(user: ReturnType<typeof userEvent.setup>, names: string[]) {
  await user.click(screen.getByRole("button", { name: P.addTarget }));
  const picker = await screen.findByRole("dialog", { name: P.pickTarget });
  for (const n of names) await user.click(within(picker).getByRole("button", { name: new RegExp(n) }));
  await user.click(within(picker).getByRole("button", { name: P.done }));
}

describe("Purchase sheet", () => {
  it("splits a line 2 : 1 : 1 between three plants and posts the ratio", async () => {
    const user = userEvent.setup();
    const { calls, router } = setup("/costs?purchase=new");
    expect(await screen.findByRole("dialog", { name: P.add })).toBeInTheDocument();
    const sheet = await addLine(user, "Pots ×3", "54,00");
    await user.click(within(sheet).getByRole("button", { name: P.for.targets }));
    await user.click(within(sheet).getByRole("button", { name: P.splits.ratio }));
    await pickTargets(user, ["Monstera A", "Monstera B", "Monstera C"]);
    const a = within(sheet).getByLabelText("Monstera A share");
    await user.clear(a);
    await user.type(a, "2");
    expect(
      within(sheet)
        .getAllByTestId("share-amount")
        .map((e) => plain(e.textContent)),
    ).toEqual(["27,00 zł", "13,50 zł", "13,50 zł"]);
    expect(plain(within(sheet).getByTestId("split-hint").textContent)).toBe(
      "Ratio 2 : 1 : 1. Percent has to make 100 %, amounts have to make 54,00 zł.",
    );
    await user.click(within(sheet).getByRole("button", { name: P.done }));
    expect(screen.getByText(/For Monstera A, B, C · 2 : 1 : 1/)).toBeInTheDocument();
    await user.type(screen.getByLabelText(P.shop), "Garden centre");
    await user.click(screen.getByRole("button", { name: P.save }));
    await waitFor(() => expect(posted(calls)).toBeDefined());
    const body = posted(calls);
    expect(body.shop).toBe("Garden centre");
    expect(body.lines).toEqual([
      {
        what: "Pots ×3",
        amount_minor: 5400,
        quantity: 1,
        link: null,
        split: {
          mode: "ratio",
          targets: [
            { type: "plant", id: ids.a, typed: 2 },
            { type: "plant", id: ids.b, typed: 1 },
            { type: "plant", id: ids.c, typed: 1 },
          ],
        },
      },
    ]);
    await waitFor(() => expect(router.state.location.search).toBe(""));
  });

  it("percent that doesn't make 100 turns the hint into the error and disables Save (wide)", async () => {
    setWide(true);
    const user = userEvent.setup();
    setup("/costs?purchase=new");
    const dlg = await screen.findByRole("dialog", { name: P.add });
    // A new purchase starts on one blank line, its What box focused.
    expect(within(dlg).getByLabelText(P.what)).toHaveFocus();
    expect(within(dlg).queryByText(P.unfinished)).toBeNull();
    await user.type(within(dlg).getByLabelText(P.what), "Lamp share");
    await user.type(within(dlg).getByLabelText(P.amount), "100");
    await user.click(within(dlg).getByRole("button", { name: P.for.targets }));
    await user.click(within(dlg).getByRole("button", { name: P.splitsShort.percent }));
    await pickTargets(user, ["Monstera A", "Monstera B"]);
    await user.type(within(dlg).getByLabelText("Monstera A share"), "50");
    await user.type(within(dlg).getByLabelText("Monstera B share"), "30");
    const hint = within(dlg).getByTestId("split-hint");
    expect(hint).toHaveTextContent("The percentages must add up to 100");
    expect(hint).toHaveAttribute("role", "alert");
    expect(within(dlg).getByRole("button", { name: P.save })).toBeDisabled();
    const b = within(dlg).getByLabelText("Monstera B share");
    await user.clear(b);
    await user.type(b, "50");
    expect(plain(hint.textContent)).toBe("Ratio 1 : 1. Percent has to make 100 %, amounts have to make 100,00 zł.");
    expect(within(dlg).getByRole("button", { name: P.save })).toBeEnabled();
    setWide(false);
  });

  it("a percent with more than 4 decimal places can't be saved (wide)", async () => {
    setWide(true);
    const user = userEvent.setup();
    setup("/costs?purchase=new");
    const dlg = await screen.findByRole("dialog", { name: P.add });
    await user.type(within(dlg).getByLabelText(P.what), "Lamp share");
    await user.type(within(dlg).getByLabelText(P.amount), "100");
    await user.click(within(dlg).getByRole("button", { name: P.for.targets }));
    await user.click(within(dlg).getByRole("button", { name: P.splitsShort.percent }));
    await pickTargets(user, ["Monstera A", "Monstera B"]);
    await user.type(within(dlg).getByLabelText("Monstera A share"), "50,00001");
    await user.type(within(dlg).getByLabelText("Monstera B share"), "49,99999");
    expect(within(dlg).getByRole("button", { name: P.save })).toBeDisabled();
    const a = within(dlg).getByLabelText("Monstera A share");
    const b = within(dlg).getByLabelText("Monstera B share");
    await user.clear(a);
    await user.type(a, "50,0001");
    await user.clear(b);
    await user.type(b, "49,9999");
    expect(within(dlg).getByRole("button", { name: P.save })).toBeEnabled();
    setWide(false);
  });

  it("a shelf line posts the product link and how many", async () => {
    const user = userEvent.setup();
    const { calls } = setup("/costs?purchase=new");
    const sheet = await addLine(user, "Soil 20 l", "59,98");
    await user.click(within(sheet).getByRole("button", { name: P.for.shelf }));
    await user.click(await within(sheet).findByRole("button", { name: "Soil" }));
    const qty = within(sheet).getByLabelText(P.howMany);
    await user.clear(qty);
    await user.type(qty, "2");
    await user.click(within(sheet).getByRole("button", { name: P.done }));
    expect(screen.getByText("Shelf: Soil · 2 bags")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: P.save }));
    await waitFor(() => expect(posted(calls)).toBeDefined());
    expect(posted(calls).lines).toEqual([
      { what: "Soil 20 l", amount_minor: 5998, quantity: 2, link: { type: "product", id: ids.soil }, split: null },
    ]);
  });

  it("one total-only line is enough, and the total row sums the lines", async () => {
    const user = userEvent.setup();
    const { calls } = setup("/costs?purchase=new");
    expect(await screen.findByRole("button", { name: P.save })).toBeDisabled();
    // The phone opens a new purchase on its blank line, What focused.
    expect(within(await screen.findByRole("dialog", { name: P.line })).getByLabelText(P.what)).toHaveFocus();
    let sheet = await addLine(user, "Pots", "54,00");
    await user.click(within(sheet).getByRole("button", { name: P.done }));
    sheet = await addLine(user, "Soil", "29,99");
    await user.click(within(sheet).getByRole("button", { name: P.done }));
    expect(plain(screen.getByTestId("purchase-total").textContent)).toContain("83,99 zł");
    // Remove the second one again: the first is a general line on its own.
    await user.click(screen.getByRole("button", { name: /Soil/ }));
    await user.click(
      within(await screen.findByRole("dialog", { name: P.line })).getByRole("button", { name: P.removeLine }),
    );
    expect(plain(screen.getByTestId("purchase-total").textContent)).toContain("54,00 zł");
    await user.click(screen.getByRole("button", { name: P.save }));
    await waitFor(() => expect(posted(calls)).toBeDefined());
    expect(posted(calls).lines).toEqual([{ what: "Pots", amount_minor: 5400, quantity: 1, link: null, split: null }]);
  });

  it("editing a purchase PATCHes its lines with their ids", async () => {
    const user = userEvent.setup();
    const { calls } = setup("/costs?purchase=p1");
    expect(await screen.findByRole("dialog", { name: P.one })).toBeInTheDocument();
    expect(await screen.findByText(/For Monstera A, B · 2 : 1/)).toBeInTheDocument();
    expect(plain(screen.getByTestId("purchase-total").textContent)).toContain("83,99 zł");
    await user.click(screen.getByRole("button", { name: /Soil 20 l/ }));
    const sheet = await screen.findByRole("dialog", { name: P.line });
    const amount = within(sheet).getByLabelText(P.amount);
    expect(amount).toHaveValue("29,99");
    await user.clear(amount);
    await user.type(amount, "31,00");
    await user.click(within(sheet).getByRole("button", { name: P.done }));
    await user.click(screen.getByRole("button", { name: P.save }));
    await waitFor(() => expect(posted(calls, "PATCH", "/api/purchases/p1")).toBeDefined());
    const body = posted(calls, "PATCH", "/api/purchases/p1");
    expect(body.lines).toEqual([
      {
        id: ids.line1,
        what: "Pots ×3",
        amount_minor: 5400,
        quantity: 1,
        link: null,
        split: {
          mode: "ratio",
          targets: [
            { type: "plant", id: ids.a, typed: 2 },
            { type: "plant", id: ids.b, typed: 1 },
          ],
        },
      },
      { id: ids.line2, what: "Soil 20 l", amount_minor: 3100, quantity: 1, link: null, split: null },
    ]);
    expect(body.bought_on).toBe("2026-11-14");
    expect(body.shop).toBe("Garden centre");
  });

  it("shows the server's 409 and keeps what was typed", async () => {
    const user = userEvent.setup();
    setup("/costs?purchase=p1", {
      "PATCH /api/purchases/p1": () =>
        httpError(409, "Bottles from this line are already open; change their price on the product page first"),
    });
    await user.click(await screen.findByRole("button", { name: P.save }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Bottles from this line are already open; change their price on the product page first",
    );
    expect(screen.getByRole("dialog", { name: P.one })).toBeInTheDocument();
  });

  it("a receipt chosen for a new purchase uploads with owner_type purchase after it's saved", async () => {
    const user = userEvent.setup();
    const { calls } = setup("/costs?purchase=new");
    await screen.findByRole("dialog", { name: P.add });
    await user.upload(screen.getByLabelText(P.addReceipt), new File(["x"], "receipt.jpg", { type: "image/jpeg" }));
    expect(screen.getByRole("img", { name: P.receipt })).toHaveAttribute("src", "blob:receipt");
    expect(calls.some((c) => c.path === "/api/photos")).toBe(false);
    const sheet = await addLine(user, "Everything", "186,40");
    await user.click(within(sheet).getByRole("button", { name: P.done }));
    await user.click(screen.getByRole("button", { name: P.save }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/api/photos")).toBe(true));
    const order = calls.filter((c) => c.method === "POST").map((c) => c.path);
    expect(order).toEqual(["/api/purchases", "/api/photos"]);
    const form = vi.mocked(fetch).mock.calls.find(([u]) => String(u).endsWith("/api/photos"))?.[1]?.body as FormData;
    expect(form.get("owner_type")).toBe("purchase");
    expect(form.get("owner_id")).toBe("p-new");
  });

  it("a receipt over 25 MB is refused with the photo limit, not sent", async () => {
    const user = userEvent.setup();
    const { calls } = setup("/costs?purchase=p1");
    await screen.findByText(/Soil 20 l/);
    const big = new File(["x"], "receipt.jpg", { type: "image/jpeg" });
    Object.defineProperty(big, "size", { value: 26 * 1024 * 1024 });
    await user.upload(screen.getByLabelText(P.addReceipt), big);
    expect(await screen.findByRole("alert")).toHaveTextContent("Photos can be at most 25 MB");
    expect(calls.some((c) => c.path === "/api/photos")).toBe(false);
  });

  it("a receipt the server can't read shows its message", async () => {
    const user = userEvent.setup();
    setup("/costs?purchase=p1", {
      "POST /api/photos": httpError(400, "That file isn't a photo we can read", "invalid_input"),
    });
    await screen.findByText(/Soil 20 l/);
    await user.upload(screen.getByLabelText(P.addReceipt), new File(["x"], "receipt.jpg", { type: "image/jpeg" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That file isn't a photo we can read");
  });

  it("a receipt on an existing purchase uploads straight away", async () => {
    const user = userEvent.setup();
    const { calls } = setup("/costs?purchase=p1");
    await screen.findByText(/Soil 20 l/);
    await user.upload(screen.getByLabelText(P.addReceipt), new File(["x"], "receipt.jpg", { type: "image/jpeg" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/api/photos")).toBe(true));
    const form = vi.mocked(fetch).mock.calls.find(([u]) => String(u).endsWith("/api/photos"))?.[1]?.body as FormData;
    expect(form.get("owner_type")).toBe("purchase");
    expect(form.get("owner_id")).toBe("p1");
  });

  it("a split's rows say each target's room, with Remove line and Done in the footer", async () => {
    const user = userEvent.setup();
    setup("/costs?purchase=p1");
    await user.click(await screen.findByRole("button", { name: /Pots ×3/ }));
    const sheet = await screen.findByRole("dialog", { name: P.line });
    expect(within(sheet).getByText("Living room")).toBeInTheDocument();
    expect(within(sheet).getByText("Bedroom")).toBeInTheDocument();
    const foot = sheet.querySelector(".sheet-foot")!;
    expect(within(foot as HTMLElement).getByRole("button", { name: P.removeLine })).toBeInTheDocument();
    expect(within(foot as HTMLElement).getByRole("button", { name: P.done })).toBeInTheDocument();
  });

  it("a receipt opens full size and can be removed (asks once)", async () => {
    const user = userEvent.setup();
    const { calls } = setup("/costs?purchase=p1", {
      "GET /api/purchases/p1": { ...VIEW, receipts: [{ id: "ph1" }] },
      "DELETE /api/photos/ph1": undefined,
    });
    await user.click(await screen.findByRole("button", { name: P.openReceipt }));
    const sheet = await screen.findByRole("dialog", { name: P.receipt });
    expect(sheet).not.toHaveClass("dialog-wide");
    expect(within(sheet).getByRole("img", { name: P.receipt })).toHaveAttribute("src", "/api/photos/ph1/full");
    await user.click(within(sheet).getByRole("button", { name: P.removeReceipt }));
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    expect(within(sheet).getByText(P.removeReceiptAsk)).toBeInTheDocument();
    await user.click(within(sheet).getByRole("button", { name: P.removeReceipt }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE" && c.path === "/api/photos/ph1")).toBe(true));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: P.receipt })).toBeNull());
  });

  it("at >= 1200 px, opens the receipt in the side pane with sheet-foot confirm and toggles receipt-side", async () => {
    const user = userEvent.setup();
    setMedia({ "(min-width: 900px)": true, "(min-width: 1200px)": true });
    try {
      const { calls } = setup("/costs?purchase=p1", {
        "GET /api/purchases/p1": { ...VIEW, receipts: [{ id: "ph1" }] },
        "DELETE /api/photos/ph1": undefined,
      });
      await user.click(await screen.findByRole("button", { name: P.openReceipt }));
      const pane = await screen.findByRole("complementary", { name: P.receipt });
      expect(document.body).toHaveClass("receipt-side");
      expect(pane.querySelector(".receipt-pane-body img.receipt-full")).toHaveAttribute("src", "/api/photos/ph1/full");
      expect(pane.querySelector(".sheet-foot")).toBeNull();
      await user.click(within(pane).getByRole("button", { name: P.removeReceipt }));
      expect(calls.some((c) => c.method === "DELETE")).toBe(false);
      expect(within(pane).getByText(P.removeReceiptAsk)).toBeInTheDocument();
      // The red button stands in the foot, not where the first tap was.
      const foot = pane.querySelector(".sheet-foot") as HTMLElement;
      await user.click(within(foot).getByRole("button", { name: P.removeReceipt }));
      await waitFor(() => expect(calls.some((c) => c.method === "DELETE" && c.path === "/api/photos/ph1")).toBe(true));
      await waitFor(() => expect(screen.queryByRole("complementary", { name: P.receipt })).toBeNull());
      expect(document.body).not.toHaveClass("receipt-side");
    } finally {
      setMedia({ "(min-width: 900px)": false, "(min-width: 1200px)": false });
    }
  });

  it("deleting a purchase asks once", async () => {
    const user = userEvent.setup();
    const { calls, router } = setup("/costs?purchase=p1");
    await screen.findByText(/Soil 20 l/);
    await user.click(screen.getByRole("button", { name: P.delete }));
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    expect(screen.getByText(P.deleteAsk)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: P.deleteConfirm }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE" && c.path === "/api/purchases/p1")).toBe(true));
    await waitFor(() => expect(router.state.location.search).toBe(""));
  });

  it("a shelf line loaded from a purchase takes its word from the product's unit (ml → bottles)", async () => {
    setup("/costs?purchase=p1", {
      "GET /api/purchases/p1": {
        ...VIEW,
        lines: [
          {
            id: ids.line2,
            what: "Feed",
            amount_minor: 4000,
            quantity: 2,
            link: { type: "product", id: ids.feed, name: "Grow feed" },
            split: null,
            kind: "shelf",
          },
        ],
      },
    });
    expect(await screen.findByText("Shelf: Grow feed · 2 bottles")).toBeInTheDocument();
  });

  it("wide: tags drop the 'For', and a line that can't be saved yet is marked", async () => {
    setWide(true);
    const user = userEvent.setup();
    setup("/costs?purchase=p1");
    // The loading dialog is replaced once the purchase is in: find the dialog after that.
    expect(await screen.findByText("Monstera A, B · 2 : 1")).toBeInTheDocument();
    const dlg = screen.getByRole("dialog", { name: P.one });
    expect(within(dlg).queryByText(/^For Monstera/)).toBeNull();
    expect(within(dlg).queryByText(P.unfinished)).toBeNull();
    await user.click(within(dlg).getByRole("button", { name: P.addLine }));
    // Not flagged while it's the one being typed into; flagged once the grower moves on.
    expect(within(dlg).queryByText(P.unfinished)).toBeNull();
    expect(within(dlg).getByRole("button", { name: P.save })).toBeDisabled();
    await user.click(within(dlg).getByRole("button", { name: "Pots ×3" }));
    expect(within(dlg).getByText(P.unfinished)).toBeInTheDocument();
    setWide(false);
  });

  it("shows that a receipt is uploading on an existing purchase", async () => {
    const user = userEvent.setup();
    let release: (v: unknown) => void = () => {};
    const { calls } = setup("/costs?purchase=p1", { "POST /api/photos": () => new Promise((r) => (release = r)) });
    await screen.findByText(/Soil 20 l/);
    await user.upload(screen.getByLabelText(P.addReceipt), new File(["x"], "receipt.jpg", { type: "image/jpeg" }));
    expect(await screen.findByText(P.receiptUploading)).toBeInTheDocument();
    // The upload checks the outbox before it sends: release only once the POST has reached the mock.
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/api/photos")).toBe(true));
    release({ id: "ph1" });
    await waitFor(() => expect(screen.queryByText(P.receiptUploading)).toBeNull());
  });

  it("a receipt that fails after the create retries with a PATCH, never a second purchase", async () => {
    const user = userEvent.setup();
    let photoTries = 0;
    const { calls, router } = setup("/costs?purchase=new", {
      "POST /api/photos": () => (++photoTries === 1 ? httpError(500, "Disk full", "internal") : { id: "ph1" }),
      "PATCH /api/purchases/p-new": VIEW,
    });
    await screen.findByRole("dialog", { name: P.add });
    await user.upload(screen.getByLabelText(P.addReceipt), new File(["x"], "receipt.jpg", { type: "image/jpeg" }));
    const sheet = await addLine(user, "Everything", "186,40");
    await user.click(within(sheet).getByRole("button", { name: P.done }));
    await user.click(screen.getByRole("button", { name: P.save }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: P.add })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: P.save }));
    await waitFor(() => expect(router.state.location.search).toBe(""));
    const writes = calls.filter((c) => c.method !== "GET").map((c) => `${c.method} ${c.path}`);
    expect(writes).toEqual([
      "POST /api/purchases",
      "POST /api/photos",
      "PATCH /api/purchases/p-new",
      "POST /api/photos",
    ]);
  });
});

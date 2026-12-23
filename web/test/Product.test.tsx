import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Product } from "../src/pages/Product";
import { strings } from "../src/strings";
import { PRODUCT_ID, product } from "./fixtures";
import { setWide } from "./media";
import { httpError, mockApi, renderAt } from "./render";

const S = strings.gear;
afterEach(() => {
  setWide(false);
});

const use = (over: Record<string, unknown> = {}) => ({
  id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  product_id: PRODUCT_ID,
  product_name: "Part A",
  amount: 40,
  unit: "ml",
  time: "2026-11-24T10:00:00Z",
  target: { type: "system", id: "s1", name: "DWC tote A" },
  context: "care",
  log: { type: "maintenance", id: "m1", kind: "reservoir_change" },
  ...over,
});
const detail = (over: Record<string, unknown> = {}) =>
  product({
    containers: [
      { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", size: 5, opened_on: "2026-11-12" },
      { id: "c-old", size: 5, opened_on: "2026-08-02" },
    ],
    recent_uses: [use()],
    dose_by_stage: { vegetative: 3, flowering: 4 },
    notes: "Shake before use.",
    ...over,
  });
const page = (routes: Record<string, unknown> = {}) => {
  const calls = mockApi({ [`GET /api/products/${PRODUCT_ID}`]: detail(), "GET /api/locations": [], ...routes });
  renderAt(<Product />, { path: "/products/:id", url: `/products/${PRODUCT_ID}` });
  return calls;
};

describe("Product page", () => {
  it("says how much is left, the dose, the uses and the notes", async () => {
    page();
    expect(await screen.findByText("About 60% left")).toBeInTheDocument();
    expect(screen.getByText("4 ml per litre")).toBeInTheDocument();
    expect(screen.getByText("Vegetative 3 ml/L · Flowering 4 ml/L")).toBeInTheDocument();
    expect(screen.getByText("DWC tote A")).toBeInTheDocument();
    expect(screen.getByText("40 ml")).toBeInTheDocument();
    expect(screen.getByText("Shake before use.")).toBeInTheDocument();
  });

  it("opening a new one posts the size and the day to /containers", async () => {
    const calls = page({ [`POST /api/products/${PRODUCT_ID}/containers`]: product() });
    await userEvent.click(await screen.findByRole("button", { name: S.product.openedNew }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByLabelText(S.product.containerSize)).toHaveValue("5");
    await userEvent.click(within(dialog).getByRole("button", { name: S.product.save }));
    await vi.waitFor(() => expect(calls.find((c) => c.method === "POST")).toBeDefined());
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.path).toBe(`/api/products/${PRODUCT_ID}/containers`);
    expect(post.body).toEqual({ size: 5, opened_on: expect.stringMatching(/^\d{4}-\d\d-\d\d$/) });
  });

  it("finishing it moves it off the shelf, and it can come back", async () => {
    let archived: string | null = null;
    const calls = page({
      [`GET /api/products/${PRODUCT_ID}`]: () => detail({ archived_at: archived }),
      [`POST /api/products/${PRODUCT_ID}/archive`]: () => {
        archived = "2026-11-26T10:00:00Z";
        return product({ archived_at: archived });
      },
      [`POST /api/products/${PRODUCT_ID}/restore`]: () => {
        archived = null;
        return product();
      },
    });
    await screen.findByText("About 60% left");
    await userEvent.click(screen.getByRole("button", { name: S.product.menu }));
    await userEvent.click(screen.getByRole("button", { name: S.product.finish }));
    await vi.waitFor(() => expect(calls.some((c) => c.path.endsWith("/archive"))).toBe(true));
    expect(await screen.findByText(S.product.finishedNote)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: S.product.menu }));
    await userEvent.click(screen.getByRole("button", { name: S.product.restore }));
    await vi.waitFor(() => expect(calls.some((c) => c.path.endsWith("/restore"))).toBe(true));
  });

  it("edit sends only what changed", async () => {
    const calls = page({ [`PATCH /api/products/${PRODUCT_ID}`]: product() });
    await screen.findByText("About 60% left");
    await userEvent.click(screen.getByRole("button", { name: S.product.menu }));
    await userEvent.click(screen.getByRole("button", { name: S.product.menuEdit }));
    const dialog = screen.getByRole("dialog");
    const name = within(dialog).getByLabelText(S.form.name);
    await userEvent.clear(name);
    await userEvent.type(name, "Part A+");
    await userEvent.click(within(dialog).getByRole("button", { name: S.form.save }));
    await vi.waitFor(() => expect(calls.find((c) => c.method === "PATCH")).toBeDefined());
    expect(calls.find((c) => c.method === "PATCH")!.body).toEqual({ name: "Part A+" });
  });

  it("a stage dose is a field per stage you add", async () => {
    const calls = page({
      [`GET /api/products/${PRODUCT_ID}`]: detail({ dose_by_stage: {} }),
      [`PATCH /api/products/${PRODUCT_ID}`]: product(),
    });
    await screen.findByText("About 60% left");
    await userEvent.click(screen.getByRole("button", { name: S.product.menu }));
    await userEvent.click(screen.getByRole("button", { name: S.product.menuEdit }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByLabelText(S.form.perLitre("ml"))).toHaveValue("4");
    await userEvent.click(within(dialog).getByRole("button", { name: S.form.stageDose }));
    await userEvent.selectOptions(within(dialog).getByLabelText(S.form.addStage), "flowering");
    await userEvent.type(within(dialog).getByLabelText(S.form.stageLabel("Flowering", "ml")), "5");
    await userEvent.click(within(dialog).getByRole("button", { name: S.form.save }));
    await vi.waitFor(() => expect(calls.find((c) => c.method === "PATCH")).toBeDefined());
    expect(calls.find((c) => c.method === "PATCH")!.body).toEqual({ dose_by_stage: { flowering: 5 } });
  });

  it("switching to pieces clears the doses", async () => {
    const calls = page({ [`PATCH /api/products/${PRODUCT_ID}`]: product() });
    await screen.findByText("About 60% left");
    await userEvent.click(screen.getByRole("button", { name: S.product.menu }));
    await userEvent.click(screen.getByRole("button", { name: S.product.menuEdit }));
    const dialog = screen.getByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: S.units.pcs }));
    await userEvent.click(within(dialog).getByRole("button", { name: S.form.save }));
    await vi.waitFor(() => expect(calls.find((c) => c.method === "PATCH")).toBeDefined());
    expect(calls.find((c) => c.method === "PATCH")!.body).toEqual({ unit: "pcs", dose_per_l: null, dose_by_stage: {} });
  });

  it("a recent use can be removed: it asks once, then deletes that use and refreshes the shelf", async () => {
    let gone = false;
    const calls = page({
      [`GET /api/products/${PRODUCT_ID}`]: () => detail({ recent_uses: gone ? [] : [use()] }),
      [`DELETE /api/uses/${use().id}`]: () => {
        gone = true;
        return { deleted: true };
      },
    });
    await userEvent.click(await screen.findByRole("button", { name: S.product.removeUse("40 ml", "DWC tote A") }));
    const dialog = screen.getByRole("dialog", { name: S.product.removeUseTitle });
    expect(within(dialog).getByText(S.product.removeUseAsk("40 ml", "DWC tote A"))).toBeInTheDocument();
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    await userEvent.click(within(dialog).getByRole("button", { name: S.product.removeUseConfirm }));
    expect(await screen.findByText(S.product.noUses)).toBeInTheDocument();
    expect(calls.filter((c) => c.method === "DELETE").map((c) => c.path)).toEqual([`/api/uses/${use().id}`]);
  });

  it("a product with no container shows no amount left and no bar", async () => {
    page({ [`GET /api/products/${PRODUCT_ID}`]: detail({ container: null, containers: [], left_pct: null }) });
    expect(await screen.findByText("DWC tote A")).toBeInTheDocument();
    expect(screen.queryByText(/% left/)).toBeNull();
    expect(document.querySelector(".gear-bar-big")).toBeNull();
  });

  it("delete is offered only when nothing was used", async () => {
    page();
    await screen.findByText("About 60% left");
    await userEvent.click(screen.getByRole("button", { name: S.product.menu }));
    expect(screen.queryByRole("button", { name: S.product.delete })).toBeNull();
  });

  it("an unused product can be deleted, and a refusal shows the server's words", async () => {
    page({
      [`GET /api/products/${PRODUCT_ID}`]: detail({ recent_uses: [] }),
      [`DELETE /api/products/${PRODUCT_ID}`]: httpError(409, "This product has been used; archive it instead"),
    });
    await screen.findByText("About 60% left");
    await userEvent.click(screen.getByRole("button", { name: S.product.menu }));
    await userEvent.click(screen.getByRole("button", { name: S.product.delete }));
    await userEvent.click(screen.getByRole("button", { name: S.product.deleteConfirm }));
    expect(await screen.findByText("This product has been used; archive it instead")).toBeInTheDocument();
  });

  it("wide: Edit and Finished are buttons, bottles are listed", async () => {
    setWide(true);
    page();
    await screen.findByText("About 60% left");
    expect(screen.getByRole("button", { name: S.product.menuEdit })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: S.product.finish })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: S.product.menu })).toBeNull();
    expect(screen.getByText(S.product.bottles)).toBeInTheDocument();
    expect(screen.getByText(S.product.openOne)).toBeInTheDocument();
    const row = document.querySelector(".product-row");
    expect(row).not.toBeNull();
    expect(row?.children).toHaveLength(2);
  });

  it("wide pcs product without notes does not wrap Bottles alone in a 2-column row", async () => {
    setWide(true);
    page({
      [`GET /api/products/${PRODUCT_ID}`]: detail({
        unit: "pcs",
        dose_per_l: null,
        dose_by_stage: {},
        notes: null,
      }),
    });
    await screen.findByText(S.product.bottles);
    expect(screen.queryByText(S.product.dose)).toBeNull();
    expect(document.querySelector(".product-row")).toBeNull();
  });

  it("wide pcs product with notes pairs Bottles and Notes in the 2-column row", async () => {
    setWide(true);
    page({
      [`GET /api/products/${PRODUCT_ID}`]: detail({
        unit: "pcs",
        dose_per_l: null,
        dose_by_stage: {},
        notes: "Store dry.",
      }),
    });
    await screen.findByText("Store dry.");
    expect(screen.queryByText(S.product.dose)).toBeNull();
    const row = document.querySelector(".product-row");
    expect(row).not.toBeNull();
    expect(row?.children).toHaveLength(2);
  });

  it("phone: bottles are folded under the card", async () => {
    page();
    await screen.findByText("About 60% left");
    expect(screen.queryByText(S.product.openOne)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: S.product.bottles }));
    expect(screen.getByText(S.product.openOne)).toBeInTheDocument();
  });
});

describe("product photos", () => {
  const photo = {
    id: "p1",
    owner_type: "product",
    owner_id: PRODUCT_ID,
    thumb_url: "/api/photos/p1/thumb",
    full_url: "/api/photos/p1/full",
    caption: "Label",
    taken_at: "2026-11-24T10:00:00Z",
    moved_from: null,
  };
  const region = () => screen.queryByRole("region", { name: strings.photos.title });

  it("shows no strip before the first photo", async () => {
    const calls = page({ "GET /api/photos": [] });
    await screen.findByText("About 60% left");
    await vi.waitFor(() => expect(calls.some((c) => c.path.startsWith("/api/photos"))).toBe(true));
    expect(region()).toBeNull();
  });

  it.each([false, true])("shows the product's photos (wide: %s)", async (wide) => {
    setWide(wide);
    page({ "GET /api/photos": [photo] });
    const section = await screen.findByRole("region", { name: strings.photos.title });
    expect(within(section).getByRole("button", { name: "Label" })).toBeInTheDocument();
    expect(within(section).queryByRole("link")).toBeNull();
  });

  it("Add photo in the menu uploads it for this product", async () => {
    page({ "GET /api/photos": [], "POST /api/photos": { id: "new" } });
    await screen.findByText("About 60% left");
    await userEvent.click(screen.getByRole("button", { name: S.product.menu }));
    await userEvent.click(screen.getByRole("button", { name: S.upkeep.addPhoto }));
    const sheet = await screen.findByRole("dialog", { name: strings.photo.title });
    await userEvent.upload(
      within(sheet).getByLabelText(strings.photo.choose),
      new File(["x"], "label.jpg", { type: "image/jpeg" }),
    );
    await userEvent.click(within(sheet).getByRole("button", { name: strings.photo.upload }));
    const posted = () =>
      vi.mocked(fetch).mock.calls.find(([u, init]) => String(u).endsWith("/api/photos") && init?.method === "POST");
    await vi.waitFor(() => expect(posted()).toBeDefined());
    const form = posted()![1]!.body as FormData;
    expect(form.get("owner_type")).toBe("product");
    expect(form.get("owner_id")).toBe(PRODUCT_ID);
  });

  it("deleting mentions photos when they couldn't be loaded", async () => {
    expect(S.product.deleteAsk("Part A")).toContain("Any photos of it go too.");
    expect(S.product.deleteAsk("Part A", 0)).not.toContain("photo");
  });

  it("deleting says the photos go too", async () => {
    page({ [`GET /api/products/${PRODUCT_ID}`]: detail({ recent_uses: [] }), "GET /api/photos": [photo] });
    await screen.findByRole("region", { name: strings.photos.title });
    await userEvent.click(screen.getByRole("button", { name: S.product.menu }));
    await userEvent.click(screen.getByRole("button", { name: S.product.delete }));
    expect(screen.getByText(S.product.deleteAsk("Part A", 1))).toBeInTheDocument();
  });
});

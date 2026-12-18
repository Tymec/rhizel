import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { TemplatesTab } from "../src/components/nodes/TemplateList";
import { strings } from "../src/strings";
import { OWN_TEMPLATE_ID, ownTemplate, templateList } from "./nodeFixtures";
import { mockApi, renderAt } from "./render";

const T = strings.nodes.templates;
const open = (creating = false) =>
  renderAt(<TemplatesTab creating={creating} onCreatingDone={() => {}} />, { path: "/", url: "/" });
const diff = {
  template: { ...ownTemplate, report_s: 3600 },
  nodes: [
    {
      node_id: "rz-pot-9f04e1",
      name: "Monstera pot node",
      edited: false,
      changes: [{ field: "report_s", from: "10800 s", to: "3600 s" }],
    },
    {
      node_id: "rz-pot-0e0e0e",
      name: "Fig pot node",
      edited: true,
      changes: [{ field: "report_s", from: "21600 s", to: "3600 s" }],
    },
  ],
};
const api = () =>
  mockApi({
    "GET /api/node-templates": templateList,
    "POST /api/node-templates": ownTemplate,
    [`PATCH /api/node-templates/${OWN_TEMPLATE_ID}`]: diff,
    [`DELETE /api/node-templates/${OWN_TEMPLATE_ID}`]: undefined,
    "POST /api/node-templates/apply": { nodes: [] },
  });

describe("Templates tab", () => {
  it("lists Yours above Built in with node counts", async () => {
    api();
    open();
    const yours = await screen.findByRole("region", { name: T.yours });
    expect(within(yours).getByText("Big terracotta")).toBeInTheDocument();
    expect(within(yours).getByText("Soil pot · 2 nodes")).toBeInTheDocument();
    const built = screen.getByRole("region", { name: T.builtIn });
    expect(yours.compareDocumentPosition(built) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(built).getAllByText("1 node")).toHaveLength(2);
    expect(within(built).getAllByText("No nodes")).toHaveLength(2);
  });

  it('a built-in shows Duplicate, which opens the editor pre-filled as "<name> copy"', async () => {
    const calls = api();
    open();
    await userEvent.click(await screen.findByRole("button", { name: `${T.duplicate} Hydroculture` }));
    expect(await screen.findByLabelText(T.name)).toHaveValue("Hydroculture copy");
    await userEvent.click(screen.getByRole("button", { name: T.save }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/api/node-templates")).toBe(true));
    const body = calls.find((c) => c.method === "POST")?.body as Record<string, unknown>;
    expect(body).toMatchObject({ name: "Hydroculture copy", pot_type: "hydroculture", button: "watered" });
  });

  it("ports offer only what fits the pot type", async () => {
    api();
    open();
    await userEvent.click(await screen.findByRole("button", { name: `${T.duplicate} Hydroculture` }));
    const a = await screen.findByLabelText(strings.nodes.pot.portA);
    const names = within(a)
      .getAllByRole("option")
      .map((o) => o.textContent);
    expect(names).toContain("Water level float");
    expect(names).not.toContain("Moisture probe");
    // Soil: the other way round.
    await userEvent.click(screen.getByRole("button", { name: strings.nodes.pot.potTypes.soil_pot }));
    const soil = within(screen.getByLabelText(strings.nodes.pot.portA))
      .getAllByRole("option")
      .map((o) => o.textContent);
    expect(soil).toContain("Moisture probe");
    expect(soil).not.toContain("Water level float");
  });

  it("saving a used template opens Update 2 nodes? with each node's changes and Edited since", async () => {
    const calls = api();
    open();
    await userEvent.click(await screen.findByText("Big terracotta"));
    await userEvent.click(await screen.findByRole("button", { name: "1 h" }));
    await userEvent.click(screen.getByRole("button", { name: T.save }));
    expect(await screen.findByText(T.update.title(2))).toBeInTheDocument();
    expect(screen.getByText(/Wake every 3 h → 1 h/)).toBeInTheDocument();
    expect(screen.getByText(/Edited since · Wake every 6 h → 1 h/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: T.update.submit(2) }));
    await waitFor(() => expect(calls.some((c) => c.path === "/api/node-templates/apply")).toBe(true));
    expect(calls.find((c) => c.path === "/api/node-templates/apply")?.body).toEqual({
      template: { id: OWN_TEMPLATE_ID },
      node_ids: ["rz-pot-9f04e1", "rz-pot-0e0e0e"],
    });
  });

  it("Not now changes nothing", async () => {
    const calls = api();
    open();
    await userEvent.click(await screen.findByText("Big terracotta"));
    await userEvent.click(await screen.findByRole("button", { name: "1 h" }));
    await userEvent.click(screen.getByRole("button", { name: T.save }));
    await userEvent.click(await screen.findByRole("button", { name: T.update.notNow }));
    expect(screen.queryByText(T.update.title(2))).toBeNull();
    expect(calls.some((c) => c.path === "/api/node-templates/apply")).toBe(false);
  });

  it("Delete asks first", async () => {
    const calls = api();
    open();
    await userEvent.click(await screen.findByText("Big terracotta"));
    await userEvent.click(await screen.findByRole("button", { name: T.delete }));
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    expect(screen.getByText(T.deleteAsk("Big terracotta"))).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: T.deleteConfirm }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE")).toBe(true));
  });
});

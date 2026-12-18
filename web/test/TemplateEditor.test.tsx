import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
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
      changes: [{ field: "report_s", from: "10800", to: "3600" }],
    },
    {
      node_id: "rz-pot-0e0e0e",
      name: "Fig pot node",
      edited: true,
      changes: [{ field: "report_s", from: "21600", to: "3600" }],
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

  it("the Update sheet puts ports and triggers into words and toasts when applied", async () => {
    mockApi({
      "GET /api/node-templates": templateList,
      [`PATCH /api/node-templates/${OWN_TEMPLATE_ID}`]: {
        template: ownTemplate,
        nodes: [
          {
            node_id: "rz-pot-9f04e1",
            name: null,
            edited: false,
            changes: [
              { field: "ports", from: "moisture,soil_temp", to: "moisture,none" },
              { field: "trigger", from: "now", to: "after_days:2" },
            ],
          },
        ],
      },
      "POST /api/node-templates/apply": { nodes: [] },
    });
    open();
    await userEvent.click(await screen.findByText("Big terracotta"));
    await userEvent.click(await screen.findByRole("button", { name: "1 h" }));
    await userEvent.click(screen.getByRole("button", { name: T.save }));
    expect(await screen.findByText(/Port B: Soil temperature → Nothing plugged in/)).toBeInTheDocument();
    expect(screen.getByText(/Water when dry: at once → after 2 days/)).toBeInTheDocument();
    // No node id where the name is missing.
    expect(screen.queryByText("rz-pot-9f04e1")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: T.update.submit(1) }));
    expect(await screen.findByText(T.update.done(1))).toBeInTheDocument();
  });

  it("custom quiet hours are saved with the template", async () => {
    const calls = api();
    open();
    await userEvent.click(await screen.findByRole("button", { name: `${T.duplicate} Hydroculture` }));
    const P = strings.nodes.pot;
    const group = await screen.findByRole("group", { name: P.quietHours });
    expect(within(group).getByRole("button", { name: P.quietGlobal })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(within(group).getByRole("button", { name: P.quietCustom }));
    expect(screen.getByLabelText(P.quietFrom)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: T.save }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "POST" && c.path === "/api/node-templates")?.body).toMatchObject({
        light: { quiet_mode: "custom", quiet_from: "22:00", quiet_to: "07:00" },
      }),
    );
  });

  it("saving a template toasts", async () => {
    api();
    open();
    await userEvent.click(await screen.findByRole("button", { name: `${T.duplicate} Hydroculture` }));
    await userEvent.click(await screen.findByRole("button", { name: T.save }));
    expect(await screen.findByText(strings.nodes.pot.saved("Big terracotta"))).toBeInTheDocument();
  });

  it("deleting a template says what happens to nodes and toasts", async () => {
    api();
    open();
    await userEvent.click(await screen.findByText("Big terracotta"));
    await userEvent.click(await screen.findByRole("button", { name: T.delete }));
    expect(screen.getByText(T.deleteBody(2))).toHaveTextContent(
      "2 nodes keep their settings. They just stop pointing to this template.",
    );
    await userEvent.click(screen.getByRole("button", { name: T.deleteConfirm }));
    expect(await screen.findByText(T.deleted("Big terracotta"))).toBeInTheDocument();
  });

  it("a port can't pick the kind the other port already uses", async () => {
    api();
    open();
    await userEvent.click(await screen.findByText("Big terracotta"));
    const a = await screen.findByLabelText(strings.nodes.pot.portA);
    const option = (select: HTMLElement, name: string) =>
      within(select)
        .getAllByRole("option")
        .find((o) => o.textContent === name) as HTMLOptionElement;
    // Port B carries soil temperature, so A can't; "nothing plugged in" is always allowed.
    expect(option(a, "Soil temperature").disabled).toBe(true);
    expect(option(a, "Nothing plugged in").disabled).toBe(false);
    expect(option(a, "Moisture probe").disabled).toBe(false);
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

  it("typing own wake minutes sets the interval but neither saves the template nor closes the editor", async () => {
    const calls = api();
    open();
    await userEvent.click(await screen.findByText("Big terracotta"));
    await userEvent.click(await screen.findByRole("button", { name: strings.nodes.custom }));
    await userEvent.type(screen.getByLabelText(strings.nodes.minutes), "90{Enter}");
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);
    expect(screen.getByLabelText(T.name)).toBeInTheDocument();
    // The Set button works the same way, and the last interval goes out with the template's own save.
    await userEvent.click(await screen.findByRole("button", { name: strings.nodes.wakeLabel(5400) }));
    const minutes = screen.getByLabelText(strings.nodes.minutes);
    await userEvent.clear(minutes);
    await userEvent.type(minutes, "120");
    await userEvent.click(screen.getByRole("button", { name: strings.nodes.setMinutes }));
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: T.save }));
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
    expect(calls.find((c) => c.method === "PATCH")?.body).toMatchObject({ report_s: 7200 });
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

  it("Other… is the only chip that looks chosen while its box is open, and stays after a custom value", async () => {
    api();
    open();
    await userEvent.click(await screen.findByText("Big terracotta"));
    const wake = await screen.findByRole("group", { name: strings.nodes.wakeEvery });
    expect(within(wake).getByRole("button", { name: "1 h" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(within(wake).getByRole("button", { name: strings.nodes.custom }));
    expect(within(wake).getByRole("button", { name: "1 h" })).toHaveAttribute("aria-pressed", "false");
    expect(within(wake).getByRole("button", { name: strings.nodes.custom })).toHaveAttribute("aria-pressed", "true");
    await userEvent.type(screen.getByLabelText(strings.nodes.minutes), "90");
    await userEvent.click(screen.getByRole("button", { name: strings.nodes.setMinutes }));
    // The own value is a chip, and Other… is still there for another one.
    expect(within(wake).getByRole("button", { name: "90 min" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(within(wake).getByRole("button", { name: strings.nodes.custom }));
    const minutes = screen.getByLabelText(strings.nodes.minutes);
    await userEvent.clear(minutes);
    await userEvent.type(minutes, "120");
    await userEvent.click(screen.getByRole("button", { name: strings.nodes.setMinutes }));
    expect(within(wake).getByRole("button", { name: "2 h" })).toHaveAttribute("aria-pressed", "true");
    expect(within(wake).getByRole("button", { name: strings.nodes.custom })).toBeInTheDocument();
  });

  it("the delete ask scrolls into view where the button was", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    api();
    open();
    await userEvent.click(await screen.findByText("Big terracotta"));
    await userEvent.click(await screen.findByRole("button", { name: T.delete }));
    expect(scroll).toHaveBeenCalled();
  });

  it("the rest days name the pot's own action: watering on soil, topping up on water", async () => {
    api();
    open(true);
    await userEvent.click(await screen.findByRole("button", { name: strings.nodes.pot.triggerAfter }));
    expect(screen.getByText("Days to wait before watering")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: strings.nodes.pot.potTypes.hydroculture }));
    expect(screen.getByText("Days to wait before topping up")).toBeInTheDocument();
  });

  it("the Update sheet's checkbox is a small tick box, not a full-width input", async () => {
    api();
    open();
    await userEvent.click(await screen.findByText("Big terracotta"));
    await userEvent.click(await screen.findByRole("button", { name: "3 h" }));
    await userEvent.click(screen.getByRole("button", { name: T.save }));
    const box = (await screen.findAllByRole("checkbox"))[0] as HTMLElement;
    expect(box.parentElement).toHaveClass("select-row");
  });
});

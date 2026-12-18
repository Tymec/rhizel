import type { NodeView, SystemView } from "@rhizel/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AdoptSheet } from "../src/components/nodes/AdoptSheet";
import { strings } from "../src/strings";
import { OWN_TEMPLATE_ID, potView, templateList, waiting } from "./nodeFixtures";
import { httpError, mockApi, renderAt } from "./render";

const A = strings.nodes.adopt;
const soilId = "44444444-4444-4444-8444-444444444444";
const hydroId = "55555555-5555-4555-8555-555555555555";
const dwcId = "33333333-3333-4333-8333-333333333333";
const system = (id: string, name: string, type: string): Partial<SystemView> => ({
  id,
  name,
  type: type as SystemView["type"],
  status: "active",
  is_test: false,
  reservoir: null,
  location_id: "l1",
});
const systems = [
  system(soilId, "Monstera", "soil_pot"),
  system(hydroId, "Basil jar", "hydroculture"),
  system(dwcId, "Pepper bucket", "dwc"),
];
const ent = (id: string, cls: string, extra = {}) => ({
  ...potView.entities[0]!,
  id,
  class: cls,
  bound: false,
  ...extra,
});
const battery: NodeView = {
  ...potView,
  ...waiting,
  power: "battery",
  report_s: 10_800,
  entities: [ent("soil_moisture", "moisture"), ent("soil_temp", "temperature"), ent("level_pot", "water_level")],
  config: null,
  bad: { count: 0, last: null },
  events: [],
};
const usb: NodeView = { ...battery, power: "usb", entities: [ent("ph", "ph")] };

const api = (extra: Record<string, unknown> = {}) =>
  mockApi({
    "GET /api/systems": systems,
    "GET /api/racks": [],
    "GET /api/node-templates": templateList,
    "GET /api/notify": { push_ready: true, targets: [], push: { public_key: "", devices: [] } },
    [`POST /api/nodes/${waiting.id}/adopt`]: battery,
    ...extra,
  });
const open = (node: NodeView) => renderAt(<AdoptSheet node={node} onClose={vi.fn()} />, { path: "/", url: "/" });
const nameIt = async (sheet: HTMLElement) =>
  userEvent.type(within(sheet).getByRole("textbox", { name: /Node name/ }), "Fern node");
const pickPot = async (sheet: HTMLElement, id: string) =>
  userEvent.selectOptions(await within(sheet).findByLabelText(A.wherePot), id);

describe("setup step 1: node template", () => {
  it("lists only templates of the chosen pot's type", async () => {
    api();
    open(battery);
    const sheet = await screen.findByRole("dialog");
    await pickPot(sheet, soilId);
    expect(await within(sheet).findByRole("radio", { name: /Soil pot/ })).toBeInTheDocument();
    expect(within(sheet).getByRole("radio", { name: /Big terracotta/ })).toBeInTheDocument();
    expect(within(sheet).getByRole("radio", { name: new RegExp(A.customTemplate) })).toBeInTheDocument();
    expect(within(sheet).queryByRole("radio", { name: /Hydroculture/ })).not.toBeInTheDocument();
    expect(within(sheet).queryByRole("button", { name: /Kratky/ })).not.toBeInTheDocument();
  });

  it("changing the pot refreshes the list and clears a mismatched pick", async () => {
    api();
    open(battery);
    const sheet = await screen.findByRole("dialog");
    await nameIt(sheet);
    await pickPot(sheet, soilId);
    await userEvent.click(await within(sheet).findByRole("radio", { name: /Big terracotta/ }));
    expect(within(sheet).getByRole("button", { name: A.next })).toBeEnabled();
    await pickPot(sheet, hydroId);
    expect(within(sheet).queryByRole("radio", { name: /Big terracotta/ })).not.toBeInTheDocument();
    expect(await within(sheet).findByRole("radio", { name: /Hydroculture/ })).toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: A.next })).toBeDisabled();
  });

  it("step 2 is pre-filled from the ports and the template is sent", async () => {
    const calls = api();
    open(battery);
    const sheet = await screen.findByRole("dialog");
    await nameIt(sheet);
    await pickPot(sheet, soilId);
    await userEvent.click(await within(sheet).findByRole("radio", { name: /Big terracotta/ }));
    await userEvent.click(within(sheet).getByRole("button", { name: A.next }));
    expect(within(sheet).getByText(A.filledFrom("Big terracotta"))).toBeInTheDocument();
    expect(within(sheet).getByText(A.needsCalibrating)).toBeInTheDocument();
    expect(within(sheet).getByLabelText(strings.nodes.bindings.targetFor("Soil moisture"))).toHaveValue(
      `system:${soilId}`,
    );
    expect(within(sheet).getByLabelText(strings.nodes.bindings.targetFor("Soil temperature"))).toHaveValue(
      `system:${soilId}`,
    );
    expect(within(sheet).getByLabelText(strings.nodes.bindings.targetFor("Water level float"))).toHaveValue("");
    await userEvent.click(within(sheet).getByRole("button", { name: A.finishSetup }));
    await waitFor(() => expect(calls.find((c) => c.path.endsWith("/adopt"))?.body).toBeDefined());
    expect(calls.find((c) => c.path.endsWith("/adopt"))?.body).toEqual({
      name: "Fern node",
      rack_id: null,
      template: { id: OWN_TEMPLATE_ID },
      bindings: [
        { entity_id: "soil_moisture", target_type: "system", target_id: soilId, role: "soil_moisture" },
        { entity_id: "soil_temp", target_type: "system", target_id: soilId, role: "soil_temp" },
      ],
    });
  });

  it("the trigger step tells a sleeping battery node it answers when it next wakes", async () => {
    api();
    open({ ...battery, entities: [ent("level_pot", "water_level", { kind: "binary_sensor", value: false })] });
    const sheet = await screen.findByRole("dialog");
    await nameIt(sheet);
    await pickPot(sheet, hydroId);
    await userEvent.click(await within(sheet).findByRole("radio", { name: /Hydroculture/ }));
    await userEvent.click(within(sheet).getByRole("button", { name: A.next }));
    await userEvent.selectOptions(
      within(sheet).getByLabelText(strings.nodes.bindings.targetFor("Water level float")),
      `system:${hydroId}`,
    );
    await userEvent.click(within(sheet).getByRole("button", { name: A.saveAndCheck }));
    expect(await within(sheet).findByText(A.waitingChange)).toBeInTheDocument();
    expect(within(sheet).getByText(A.sleepingNode)).toBeInTheDocument();
  });

  it("a built-in is sent by its key", async () => {
    const calls = api();
    open(battery);
    const sheet = await screen.findByRole("dialog");
    await nameIt(sheet);
    await pickPot(sheet, soilId);
    await userEvent.click(await within(sheet).findByRole("radio", { name: /Soil pot/ }));
    await userEvent.click(within(sheet).getByRole("button", { name: A.next }));
    await userEvent.click(within(sheet).getByRole("button", { name: A.finishSetup }));
    await waitFor(() => expect(calls.some((c) => c.path.endsWith("/adopt"))).toBe(true));
    expect(calls.find((c) => c.path.endsWith("/adopt"))?.body).toMatchObject({ template: { builtin: "soil_pot" } });
  });

  it("Custom with Save as template sends both", async () => {
    const calls = api({
      "POST /api/node-templates": { ...templateList[4]!, id: "66666666-6666-4666-8666-666666666666" },
    });
    open(battery);
    const sheet = await screen.findByRole("dialog");
    await nameIt(sheet);
    await pickPot(sheet, soilId);
    await userEvent.click(await within(sheet).findByRole("radio", { name: new RegExp(A.customTemplate) }));
    await userEvent.click(within(sheet).getByRole("button", { name: "1 h" }));
    await userEvent.click(within(sheet).getByRole("button", { name: strings.nodes.pot.buttons(true).fed }));
    await userEvent.click(within(sheet).getByRole("switch", { name: A.saveAsTemplate }));
    expect(within(sheet).getByRole("button", { name: A.next })).toBeDisabled();
    await userEvent.type(within(sheet).getByRole("textbox", { name: A.templateName }), "Windowsill soil pot");
    await userEvent.click(within(sheet).getByRole("button", { name: A.next }));
    await userEvent.click(within(sheet).getByRole("button", { name: A.finishSetup }));
    await waitFor(() => expect(calls.some((c) => c.path.endsWith("/adopt"))).toBe(true));
    expect(calls.find((c) => c.method === "POST" && c.path === "/api/node-templates")?.body).toMatchObject({
      name: "Windowsill soil pot",
      pot_type: "soil_pot",
      button: "fed",
      report_s: 3600,
      ports: { a: "moisture", b: "none" },
    });
    const adopt = calls.find((c) => c.path.endsWith("/adopt"))?.body as Record<string, unknown>;
    expect(adopt.template).toEqual({ id: "66666666-6666-4666-8666-666666666666" });
    expect(adopt.pot).toBeUndefined();
  });

  it("a retry after a failed adopt sends the template as it is now, not as first saved", async () => {
    const tplId = "66666666-6666-4666-8666-666666666666";
    let adopts = 0;
    const calls = api({
      "POST /api/node-templates": { ...templateList[4]!, id: tplId },
      [`PATCH /api/node-templates/${tplId}`]: { template: { ...templateList[4]!, id: tplId }, nodes: [] },
      [`POST /api/nodes/${waiting.id}/adopt`]: () => (++adopts === 1 ? httpError(409, "Busy") : battery),
    });
    open(battery);
    const sheet = await screen.findByRole("dialog");
    await nameIt(sheet);
    await pickPot(sheet, soilId);
    await userEvent.click(await within(sheet).findByRole("radio", { name: new RegExp(A.customTemplate) }));
    await userEvent.click(within(sheet).getByRole("switch", { name: A.saveAsTemplate }));
    await userEvent.type(within(sheet).getByRole("textbox", { name: A.templateName }), "Windowsill");
    await userEvent.click(within(sheet).getByRole("button", { name: A.next }));
    await userEvent.click(within(sheet).getByRole("button", { name: A.finishSetup }));
    await waitFor(() => expect(adopts).toBe(1));
    await userEvent.click(await within(sheet).findByRole("button", { name: A.back }));
    await userEvent.click(within(sheet).getByRole("button", { name: "1 h" }));
    await userEvent.click(within(sheet).getByRole("button", { name: A.next }));
    await userEvent.click(within(sheet).getByRole("button", { name: A.finishSetup }));
    await waitFor(() => expect(adopts).toBe(2));
    const patch = calls.find((c) => c.method === "PATCH" && c.path === `/api/node-templates/${tplId}`);
    expect(patch?.body).toMatchObject({ report_s: 3600, name: "Windowsill" });
    expect(calls.filter((c) => c.method === "POST" && c.path === "/api/node-templates")).toHaveLength(1);
    const last = calls.filter((c) => c.path.endsWith("/adopt")).at(-1)?.body as Record<string, unknown>;
    expect(last.template).toEqual({ id: tplId });
  });

  it("Custom without saving sends this node's own settings", async () => {
    const calls = api();
    open(battery);
    const sheet = await screen.findByRole("dialog");
    await nameIt(sheet);
    await pickPot(sheet, soilId);
    await userEvent.click(await within(sheet).findByRole("radio", { name: new RegExp(A.customTemplate) }));
    await userEvent.click(within(sheet).getByRole("button", { name: A.next }));
    await userEvent.click(within(sheet).getByRole("button", { name: A.finishSetup }));
    await waitFor(() => expect(calls.some((c) => c.path.endsWith("/adopt"))).toBe(true));
    const adopt = calls.find((c) => c.path.endsWith("/adopt"))?.body as Record<string, unknown>;
    expect(adopt.pot).toMatchObject({ ports: { a: "moisture", b: "none" }, button: "watered", report_s: 10_800 });
    expect(adopt.template).toBeUndefined();
    expect(calls.some((c) => c.method === "POST" && c.path === "/api/node-templates")).toBe(false);
  });

  it("announces the picked template as selected and keeps the subtitle short", async () => {
    api();
    open(battery);
    const sheet = await screen.findByRole("dialog");
    await pickPot(sheet, soilId);
    const group = await within(sheet).findByRole("radiogroup", { name: A.template });
    const row = within(group).getByRole("radio", { name: /Big terracotta/ });
    expect(row).toHaveAttribute("aria-checked", "false");
    await userEvent.click(row);
    expect(row).toHaveAttribute("aria-checked", "true");
    expect(within(group).getByRole("radio", { name: /Soil pot/ })).toHaveAttribute("aria-checked", "false");
    expect(row).toHaveTextContent(/Yours · [a-z ]+ \+ [a-z ]+ · every 1 h/);
    expect(row).not.toHaveTextContent("Button:");
  });

  it("says so when there is no pot to attach to yet", async () => {
    api({ "GET /api/systems": [] });
    open(battery);
    const sheet = await screen.findByRole("dialog");
    expect(await within(sheet).findByText(A.noPots)).toBeInTheDocument();
    expect(within(sheet).queryByLabelText(A.wherePot)).not.toBeInTheDocument();
  });

  it("non-battery nodes see no template block", async () => {
    api();
    open(usb);
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByRole("textbox", { name: /Node name/ })).toBeInTheDocument();
    expect(within(sheet).queryByText(A.template)).not.toBeInTheDocument();
    expect(within(sheet).queryByLabelText(A.wherePot)).not.toBeInTheDocument();
  });
});

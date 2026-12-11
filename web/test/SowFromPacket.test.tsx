import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { BatchEditForm } from "../src/pages/BatchEdit";
import { Propagation } from "../src/pages/Propagation";
import { strings } from "../src/strings";
import { batch, PACKET_ID, packet, ROOM, species, VESSEL_ID, vessel } from "./fixtures";
import { mockApi, renderAt } from "./render";

const P2 = "99999999-9999-4999-8999-000000000002";
const NEW = "99999999-9999-4999-8999-000000000009";

function setup(extra: Record<string, unknown> = {}) {
  return mockApi({
    "GET /api/locations": [ROOM],
    "GET /api/areas": [],
    "GET /api/vessels": [vessel({ active_batches: 0 })],
    "GET /api/seed-batches": [],
    "GET /api/plants": [],
    "GET /api/species": species,
    "GET /api/packets": [
      packet(),
      packet({ id: P2, cultivar: "Red amaranth", count_kind: "approx", count: 50, hint: "sow_soon" }),
    ],
    "POST /api/seed-batches": (b: unknown) => batch(b as Record<string, unknown>),
    ...extra,
  });
}
async function openForm() {
  renderAt(<Propagation />, { path: "/propagation", url: "/propagation" });
  await screen.findByRole("region", { name: "Cube tray" });
  await userEvent.click(screen.getByRole("button", { name: strings.propagation.addVessel }));
  await userEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", { name: strings.propagation.addBatchItem }),
  );
  return screen.findByRole("dialog", { name: strings.propagation.newBatchTitle });
}

describe("sowing from a packet", () => {
  it("lists the packets and sows from the chosen one", async () => {
    const calls = setup();
    const dialog = await openForm();
    const habanada = await within(dialog).findByRole("radio", { name: /Habanada/ });
    expect(within(dialog).getByRole("radio", { name: /Red amaranth/ })).toBeInTheDocument();
    expect(within(dialog).queryByRole("combobox", { name: strings.batch.species })).toBeNull();
    await userEvent.click(habanada);
    const n = within(dialog).getByLabelText(strings.batch.sownCount);
    await userEvent.clear(n);
    await userEvent.type(n, "6");
    expect(within(dialog).getByText(strings.batch.upTo(8))).toBeInTheDocument();
    expect(within(dialog).getByText(strings.batch.fromPacketNote(2))).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: strings.batch.sowN(6) }));
    await vi.waitFor(() => {
      const body = calls.find((c) => c.method === "POST")?.body as Record<string, unknown>;
      expect(body).toMatchObject({ vessel_id: VESSEL_ID, packet_id: PACKET_ID, sown_count: 6 });
      expect(body).not.toHaveProperty("species_id");
    });
  });

  it("won't sow more than an exact packet has", async () => {
    setup();
    const dialog = await openForm();
    await userEvent.click(await within(dialog).findByRole("radio", { name: /Habanada/ }));
    const n = within(dialog).getByLabelText(strings.batch.sownCount);
    await userEvent.clear(n);
    await userEvent.type(n, "9");
    expect(within(dialog).getByRole("button", { name: strings.batch.sowN(9) })).toBeDisabled();
  });

  it("adds a new packet on the way and sows from it", async () => {
    const calls = setup({
      "POST /api/packets": (b: unknown) =>
        packet({ ...(b as Record<string, unknown>), id: NEW, count_kind: "unknown", count: null }),
    });
    const dialog = await openForm();
    await userEvent.click(await within(dialog).findByRole("radio", { name: strings.batch.newPacket }));
    expect(within(dialog).getByRole("button", { name: strings.packets.saveCompact })).toBeDisabled();
    await userEvent.selectOptions(within(dialog).getByLabelText(strings.packets.fields.species), "capsicum-chinense");
    await userEvent.type(within(dialog).getByLabelText(strings.packets.fields.cultivar), "Shop pepper");
    await userEvent.click(within(dialog).getByRole("button", { name: strings.packets.saveCompact }));
    await vi.waitFor(() =>
      expect(calls.find((c) => c.path === "/api/packets" && c.method === "POST")?.body).toMatchObject({
        cultivar: "Shop pepper",
        count_kind: "unknown",
      }),
    );
    await userEvent.click(await within(dialog).findByRole("button", { name: strings.batch.sowN(10) }));
    await vi.waitFor(() =>
      expect(calls.find((c) => c.path === "/api/seed-batches" && c.method === "POST")?.body).toMatchObject({
        packet_id: NEW,
      }),
    );
  });
});

describe("editing a batch's packet", () => {
  const edit = (b: Record<string, unknown>) =>
    renderAt(<BatchEditForm b={batch(b) as never} onDone={() => {}} />, { path: "/", url: "/" });

  it("links a batch sown before packets", async () => {
    const calls = setup({ "PATCH /api/seed-batches/88888888-8888-4888-8888-888888888888": (b: unknown) => b });
    edit({ species_id: "capsicum-chinense", packet_id: null, seed_source: "Shop" });
    const link = await screen.findByLabelText(strings.batch.linkPacket);
    expect(screen.getByLabelText(strings.batch.seedSource)).toBeInTheDocument();
    await vi.waitFor(() => expect(within(link).getAllByRole("option").length).toBeGreaterThan(1));
    await userEvent.selectOptions(link, PACKET_ID);
    await userEvent.click(screen.getByRole("button", { name: strings.actions.save }));
    await vi.waitFor(() =>
      expect(calls.find((c) => c.method === "PATCH")?.body).toMatchObject({ packet_id: PACKET_ID }),
    );
  });

  it("hides the source and the link for a batch sown from a packet, whatever it took", async () => {
    setup();
    // Sown from an "about" packet: took no seeds, still not unlinkable.
    edit({ packet_id: PACKET_ID, packet_taken: 0, packet: { id: PACKET_ID, name: "Habanada" } });
    await screen.findByLabelText(strings.batch.sownCount);
    expect(screen.queryByLabelText(strings.batch.seedSource)).toBeNull();
    expect(screen.queryByLabelText(strings.batch.linkPacket)).toBeNull();
  });
});

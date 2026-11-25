import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Packet } from "../src/pages/Packet";
import { strings } from "../src/strings";
import { batch, PACKET_ID, packet, species } from "./fixtures";
import { mockApi, renderAt } from "./render";

const S = strings.packets;
const full = (over: Record<string, unknown> = {}) => ({
  ...packet({ count: 8, used: 16, batches: 3, counted_batches: 2, germination_rate: 8 / 13 }),
  batch_list: [
    batch({ id: "b1", packet_id: PACKET_ID, packet_taken: 8, sown_count: 8 }),
    batch({ id: "b2", packet_id: PACKET_ID, packet_taken: 0, packet_linked_later: true, sown_count: 5 }),
    // Sown while the packet was "about", then counted: took nothing but wasn't linked later.
    batch({ id: "b3", packet_id: PACKET_ID, packet_taken: 0, sown_count: 3, counts: [] }),
  ],
  ...over,
});
function setup(view: Record<string, unknown> = full(), extra: Record<string, unknown> = {}) {
  return mockApi({
    [`GET /api/packets/${PACKET_ID}`]: view,
    "GET /api/species": species,
    "GET /api/vessels": [],
    ...extra,
  });
}
const open = () => renderAt(<Packet />, { path: "/packets/:id", url: `/packets/${PACKET_ID}` });

describe("Packet page", () => {
  it("shows what is left, how well it came up and its batches", async () => {
    setup();
    open();
    expect(await screen.findByRole("heading", { name: "Habanada" })).toBeInTheDocument();
    expect(screen.getByText("8 left")).toBeInTheDocument();
    expect(screen.getByText("62%")).toBeInTheDocument();
    expect(screen.getByText(S.cameUp(2))).toBeInTheDocument();
    const list = screen.getByRole("region", { name: S.sownFrom });
    expect(within(list).getAllByRole("link")).toHaveLength(3);
    expect(within(list).getAllByText(S.linkedLater, { exact: false })).toHaveLength(1);
  });

  it("marks it used up", async () => {
    const calls = setup(full(), {
      [`POST /api/packets/${PACKET_ID}/use-up`]: packet({ used_up: true, used_up_at: "2026-11-25T10:00:00Z" }),
    });
    open();
    await userEvent.click(await screen.findByRole("button", { name: S.useUp }));
    await vi.waitFor(() => expect(calls.some((c) => c.path.endsWith("/use-up"))).toBe(true));
  });

  it("offers back in use only when marked", async () => {
    setup(full({ used_up: true, used_up_at: "2026-11-25T10:00:00Z" }));
    open();
    expect(await screen.findByRole("button", { name: S.restore })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: S.useUp })).toBeNull();
  });

  it("hides delete while batches exist, offers it otherwise", async () => {
    setup();
    open();
    await screen.findByRole("heading", { name: "Habanada" });
    expect(screen.queryByRole("button", { name: S.delete })).toBeNull();
  });

  it("deletes an unused packet after asking", async () => {
    const calls = setup(full({ batches: 0, used: 0, batch_list: [], germination_rate: null }), {
      [`DELETE /api/packets/${PACKET_ID}`]: { deleted: true },
    });
    open();
    await userEvent.click(await screen.findByRole("button", { name: S.delete }));
    expect(screen.getByText(S.deleteAsk("Habanada"))).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: S.deleteConfirm }));
    await vi.waitFor(() => expect(calls.some((c) => c.method === "DELETE")).toBe(true));
  });

  it("edits the count kind", async () => {
    const calls = setup(full(), {
      [`PATCH /api/packets/${PACKET_ID}`]: (b: unknown) => packet(b as Record<string, unknown>),
    });
    open();
    await userEvent.click(await screen.findByRole("button", { name: S.edit }));
    const dialog = screen.getByRole("dialog");
    await userEvent.click(within(dialog).getByRole("radio", { name: S.kinds.approx }));
    await userEvent.clear(within(dialog).getByLabelText(S.fields.countApprox));
    await userEvent.type(within(dialog).getByLabelText(S.fields.countApprox), "300");
    await userEvent.click(within(dialog).getByRole("button", { name: S.save }));
    await vi.waitFor(() =>
      expect(calls.find((c) => c.method === "PATCH")?.body).toMatchObject({ count_kind: "approx", count: 300 }),
    );
  });
});

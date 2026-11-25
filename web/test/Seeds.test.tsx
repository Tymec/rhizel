import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { packetCountText } from "../src/components/PacketParts";
import { Propagation } from "../src/pages/Propagation";
import { strings } from "../src/strings";
import { packet, ROOM, species } from "./fixtures";
import { mockApi, renderAt } from "./render";

const S = strings.packets;
const P2 = "99999999-9999-4999-8999-000000000002";
const P3 = "99999999-9999-4999-8999-000000000003";

function setup(extra: Record<string, unknown> = {}) {
  return mockApi({
    "GET /api/locations": [ROOM],
    "GET /api/vessels": [],
    "GET /api/seed-batches": [],
    "GET /api/plants": [],
    "GET /api/species": species,
    "GET /api/packets": (_b: unknown, url: URL) =>
      url.searchParams.get("include_used_up")
        ? [
            packet({ id: P2, cultivar: "Lemon Drop", hint: "sow_soon", count: 7 }),
            packet(),
            packet({ id: P3, cultivar: "Old Reaper", used_up: true, used_up_at: "2026-01-01T00:00:00Z" }),
          ]
        : [packet({ id: P2, cultivar: "Lemon Drop", hint: "sow_soon", count: 7 }), packet()],
    ...extra,
  });
}
const seeds = () => renderAt(<Propagation />, { path: "/propagation", url: "/propagation?tab=seeds" });

describe("packetCountText", () => {
  it("says what is left or used", () => {
    expect(packetCountText(packet({ count: 5 }) as never)).toBe("5 left");
    expect(packetCountText(packet({ count_kind: "approx", count: 320, used: 45 }) as never)).toBe(
      "about 320 · 45 used",
    );
    expect(packetCountText(packet({ count_kind: "approx", count: 320, used: 0 }) as never)).toBe("about 320");
    expect(packetCountText(packet({ count_kind: "unknown", count: null, used: 45 }) as never)).toBe("45 used");
    expect(packetCountText(packet({ count_kind: "unknown", count: null, used: 0 }) as never)).toBe("Not sown from yet");
    expect(packetCountText(packet({ count: 0, used_up: true }) as never)).toBe("Used up");
  });
});

describe("Seeds tab", () => {
  it("switches from vessels to packets", async () => {
    setup();
    renderAt(<Propagation />, { path: "/propagation", url: "/propagation" });
    await userEvent.click(await screen.findByRole("button", { name: S.tabs.seeds }));
    expect(await screen.findByText("Habanada")).toBeInTheDocument();
  });

  it("shows counts and the sow soon hint", async () => {
    setup();
    seeds();
    const row = (await screen.findByText("Lemon Drop")).closest("a")!;
    expect(within(row).getByText(S.sowSoon)).toHaveClass("badge-ok");
    expect(within(row).getByText("7 left")).toBeInTheDocument();
    expect(row).toHaveAttribute("href", `/packets/${P2}`);
  });

  it("reveals used-up packets on request", async () => {
    setup();
    seeds();
    await screen.findByText("Habanada");
    expect(screen.queryByText("Old Reaper")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: S.showUsedUp(1) }));
    expect(await screen.findByText("Old Reaper")).toBeInTheDocument();
  });

  it("says when there are no packets, used up shown or not", async () => {
    setup({ "GET /api/packets": [] });
    seeds();
    expect(await screen.findByText(S.none)).toBeInTheDocument();
    // Nothing used up either: no toggle to press.
    expect(screen.queryByRole("button", { name: S.showUsedUp(0) })).toBeNull();
  });

  it("adds a packet from the header", async () => {
    const calls = setup({ "POST /api/packets": (b: unknown) => packet(b as Record<string, unknown>) });
    seeds();
    await screen.findByText("Habanada");
    await userEvent.click(screen.getByRole("button", { name: S.addPacket }));
    const dialog = screen.getByRole("dialog");
    await userEvent.type(within(dialog).getByLabelText(S.fields.cultivar), "Starfish");
    await userEvent.clear(within(dialog).getByLabelText(S.fields.countExact));
    await userEvent.type(within(dialog).getByLabelText(S.fields.countExact), "5");
    // No species is picked for you: a wrong one can't be changed once something is sown.
    expect(within(dialog).getByRole("button", { name: S.save })).toBeDisabled();
    await userEvent.selectOptions(within(dialog).getByLabelText(S.fields.species), "capsicum-chinense");
    await userEvent.click(within(dialog).getByRole("button", { name: S.save }));
    await vi.waitFor(() =>
      expect(calls.find((c) => c.method === "POST")?.body).toMatchObject({
        species_id: "capsicum-chinense",
        cultivar: "Starfish",
        count_kind: "exact",
        count: 5,
      }),
    );
  });
});

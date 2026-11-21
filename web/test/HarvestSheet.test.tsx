import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HarvestSheet } from "../src/components/HarvestSheet";
import { strings } from "../src/strings";
import { mockApi, renderAt } from "./render";

afterEach(() => vi.unstubAllGlobals());

const pid = "33333333-3333-4333-8333-333333333333";
const openSheet = () =>
  renderAt(<HarvestSheet open plantId={pid} plantName="Habanero 1" onClose={() => {}} />, { path: "/", url: "/" });

describe("HarvestSheet", () => {
  it("weigh each needs a fruit", async () => {
    mockApi({});
    openSheet();
    await userEvent.click(screen.getByRole("button", { name: strings.harvest.weighEach }));
    expect(screen.getByRole("button", { name: strings.harvest.saveFruits(0, 0) })).toBeDisabled();
  });

  it("weigh each sends fruits_g and announces a new record", async () => {
    const user = userEvent.setup();
    const calls = mockApi({ [`POST /api/plants/${pid}/harvests`]: { id: "h1", record: true } });
    openSheet();
    await user.click(screen.getByRole("button", { name: strings.harvest.weighEach }));
    await user.click(screen.getByRole("button", { name: "+10" })); // 20 → 30
    await user.click(screen.getByRole("button", { name: strings.harvest.addFruit }));
    await user.click(screen.getByRole("button", { name: "+10" })); // 30 → 40
    await user.click(screen.getByRole("button", { name: `More ${strings.harvest.thisFruit}` })); // 41
    await user.click(screen.getByRole("button", { name: strings.harvest.addFruit }));
    fireEvent.click(screen.getByRole("button", { name: strings.harvest.saveFruits(2, 71) }));
    await waitFor(() => expect(calls.find((c) => c.method === "POST")?.body).toEqual({ fruits_g: [30, 41] }));
    expect(await screen.findByText(strings.harvest.newRecord(41))).toBeInTheDocument();
  });
});

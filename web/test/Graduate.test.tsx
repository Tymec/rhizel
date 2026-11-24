import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Batch } from "../src/pages/Batch";
import { Graduate } from "../src/pages/Graduate";
import { strings } from "../src/strings";
import { BATCH_ID, batch, ROOM, species, system, VESSEL_ID, vessel } from "./fixtures";
import { mockApi, renderAt } from "./render";

afterEach(() => vi.unstubAllGlobals());

const base = {
  [`GET /api/seed-batches/${BATCH_ID}`]: batch(),
  [`GET /api/vessels/${VESSEL_ID}`]: vessel(),
  "GET /api/species": species,
  "GET /api/locations": [ROOM],
  "GET /api/systems": [system()],
  "GET /api/vessels": [vessel()],
  "GET /api/plants": [],
};
const openWizard = (extra: Record<string, unknown> = {}) => {
  const calls = mockApi({ ...base, ...extra });
  renderAt(<Graduate />, { path: "/batches/:id/graduate", url: `/batches/${BATCH_ID}/graduate` });
  return calls;
};
const more = (label: string) => screen.getByRole("button", { name: `More ${label}` });

describe("Graduate", () => {
  it("caps the wizard at the remaining seedlings", async () => {
    const user = userEvent.setup();
    openWizard();
    await screen.findByRole("heading", { name: strings.graduate.step(1) });
    await user.click(more(strings.graduate.howMany)); // 1 → 2
    await user.click(more(strings.graduate.howMany)); // 3
    await user.click(screen.getByRole("button", { name: strings.graduate.next }));
    await user.click(screen.getByRole("button", { name: strings.graduate.next }));
    await user.click(more(strings.graduate.givenAway));
    await user.click(more(strings.graduate.givenAway));
    expect(screen.getByText(strings.graduate.onlyLeft(4))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: strings.graduate.submit })).toBeDisabled();
  });

  it("sends names, targets and the rest", async () => {
    const user = userEvent.setup();
    const calls = openWizard({ [`POST /api/seed-batches/${BATCH_ID}/graduate`]: { plants: [] } });
    await screen.findByRole("heading", { name: strings.graduate.step(1) });
    await user.click(more(strings.graduate.howMany)); // 2 plants
    const second = screen.getByLabelText(strings.graduate.nameOf(2));
    await user.clear(second);
    await user.type(second, "Hab 9");
    await user.click(screen.getByRole("button", { name: strings.graduate.next }));
    await user.click(screen.getByRole("button", { name: strings.graduate.next }));
    await user.click(more(strings.graduate.composted));
    await user.click(screen.getByLabelText(strings.graduate.done));
    await user.click(screen.getByRole("button", { name: strings.graduate.submit }));
    await waitFor(() => expect(calls.find((c) => c.method === "POST")).toBeDefined());
    expect(calls.find((c) => c.method === "POST")!.body).toEqual({
      plants: [
        { name: "Habanero 1", target: { type: "vessel", id: VESSEL_ID } },
        { name: "Hab 9", target: { type: "vessel", id: VESSEL_ID } },
      ],
      given_away: 0,
      composted: 1,
      done: true,
    });
  });
});

describe("Graduate picker", () => {
  it("graduate marks spots picked for earlier seedlings", async () => {
    const user = userEvent.setup();
    openWizard();
    await screen.findByRole("heading", { name: strings.graduate.step(1) });
    await user.click(more(strings.graduate.howMany)); // 2 plants
    await user.click(screen.getByRole("button", { name: strings.graduate.next }));
    const first = screen.getByRole("group", { name: strings.graduate.whereOf("Habanero 1") });
    await user.click(await within(first).findByRole("radio", { name: /DWC tote A/ }));
    await user.click(within(first).getByRole("radio", { name: "Row 1 · spot 1, free" }));
    const second = screen.getByRole("group", { name: strings.graduate.whereOf("Habanero 2") });
    await user.click(within(second).getByRole("radio", { name: /DWC tote A/ }));
    expect(within(second).getByRole("radio", { name: "Row 1 · spot 1, taken by Habanero 1" })).toBeDisabled();
  });
});

describe("Batch", () => {
  it("logs a count with the stepper", async () => {
    const user = userEvent.setup();
    const calls = mockApi({ ...base, [`POST /api/seed-batches/${BATCH_ID}/counts`]: batch() });
    renderAt(<Batch />, { path: "/batches/:id", url: `/batches/${BATCH_ID}` });
    await user.click(await screen.findByRole("button", { name: strings.batch.logCount }));
    await user.click(more(strings.batch.sprouted)); // 6 → 7
    await user.click(more(strings.batch.alive)); // 6 → 7
    await user.click(screen.getByRole("button", { name: strings.batch.saveCount }));
    await waitFor(() => expect(calls.find((c) => c.method === "POST")?.body).toEqual({ sprouted: 7, alive: 7 }));
  });
});

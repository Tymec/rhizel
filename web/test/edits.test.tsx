import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Batch } from "../src/pages/Batch";
import { Plant } from "../src/pages/Plant";
import { strings } from "../src/strings";
import { BATCH_ID, batch, plant, ROOM, SYS_ID, species, system, VESSEL_ID, vessel } from "./fixtures";
import { mockApi, renderAt } from "./render";

// Correcting what was entered: a health issue, a seed batch.
afterEach(() => vi.unstubAllGlobals());

describe("edit a health issue", () => {
  it("changes the severity from the issue card", async () => {
    const p = plant();
    const issue = {
      id: "77777777-7777-4777-8777-777777777777",
      kind: "damage",
      name: "Leaf drop",
      severity: "low",
      started_at: "2026-11-24T10:00:00.000Z",
      resolved_at: null,
      note: null,
      treatments: [],
    };
    const calls = mockApi({
      [`GET /api/plants/${p.id}`]: p,
      "GET /api/species": species,
      [`GET /api/species/${p.species.id}`]: species[0],
      [`GET /api/systems/${SYS_ID}`]: system(),
      "GET /api/systems": [system()],
      "GET /api/locations": [ROOM],
      "GET /api/vessels": [vessel()],
      "GET /api/plants": [p],
      [`GET /api/plants/${p.id}/timeline`]: [],
      [`GET /api/plants/${p.id}/harvests`]: { harvests: [], stats: { harvests: 0, total_weight_g: 0, per_week: [] } },
      [`GET /api/plants/${p.id}/health-issues`]: [issue],
      "GET /api/care/status": [],
      "GET /api/settings": { timezone: "UTC" },
      [`PATCH /api/plants/${p.id}/health-issues/${issue.id}`]: { ...issue, severity: "medium" },
    });
    renderAt(<Plant />, { path: "/plants/:id", url: `/plants/${p.id}` });
    await userEvent.click(await screen.findByRole("button", { name: strings.issueEdit.edit }));
    await userEvent.click(await screen.findByRole("button", { name: strings.severities.medium }));
    await userEvent.click(screen.getByRole("button", { name: strings.actions.save }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ severity: "medium" }));
  });
});

describe("edit a seed batch", () => {
  it("corrects the sown count and source", async () => {
    const calls = mockApi({
      [`GET /api/seed-batches/${BATCH_ID}`]: batch(),
      [`GET /api/vessels/${VESSEL_ID}`]: vessel(),
      "GET /api/species": species,
      "GET /api/settings": { timezone: "UTC" },
      [`PATCH /api/seed-batches/${BATCH_ID}`]: batch({ sown_count: 40 }),
    });
    renderAt(<Batch />, { path: "/batches/:id", url: `/batches/${BATCH_ID}` });
    await userEvent.click(await screen.findByRole("button", { name: strings.batch.edit }));
    const count = await screen.findByLabelText(strings.batch.sownCount);
    await userEvent.clear(count);
    await userEvent.type(count, "40");
    await userEvent.type(screen.getByLabelText(strings.batch.seedSource), "From a fruit");
    await userEvent.click(screen.getByRole("button", { name: strings.actions.save }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "PATCH")?.body).toMatchObject({
        sown_count: 40,
        seed_source: "From a fruit",
      }),
    );
  });
});

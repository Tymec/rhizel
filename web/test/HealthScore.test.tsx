import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Plant } from "../src/pages/Plant";
import { strings } from "../src/strings";
import { plant, ROOM, SYS_ID, species, system, vessel } from "./fixtures";
import { mockApi, renderAt } from "./render";

const S = strings.looks;
const P = plant();
const pid = P.id;
const URL = `/api/plants/${pid}/health-scores`;
const score = (i: number, n: number, time: string) => ({
  id: `health_score:s${i}`,
  time,
  kind: "health_score",
  data: { score: n },
});
const scores = [score(1, 4, "2026-03-02T12:00:00Z"), score(2, 2, "2026-01-05T12:00:00Z")];

function api(timeline: unknown[] = scores, p = P, extra: Record<string, unknown> = {}) {
  return mockApi({
    [`GET /api/plants/${pid}`]: p,
    "GET /api/species": species,
    [`GET /api/species/${p.species.id}`]: species[0],
    [`GET /api/systems/${SYS_ID}`]: system(),
    "GET /api/systems": [system()],
    "GET /api/locations": [ROOM],
    "GET /api/areas": [],
    "GET /api/affects": [],
    "GET /api/vessels": [vessel()],
    "GET /api/plants": [p],
    "GET /api/care/status": [],
    // The device's own zone: these tests work out "yesterday" with local dates.
    "GET /api/settings": { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone },
    [`GET /api/plants/${pid}/timeline`]: timeline,
    [`GET /api/plants/${pid}/harvests`]: { harvests: [], stats: { harvests: 0, total_weight_g: 0 } },
    [`GET /api/plants/${pid}/health-issues`]: [],
    [`POST ${URL}`]: { id: "s9" },
    [`PATCH ${URL}/s1`]: { id: "s1", time: "2026-03-02T12:00:00Z", score: 5 },
    [`DELETE ${URL}/s9`]: undefined,
    ...extra,
  });
}
const open = () => renderAt(<Plant />, { path: "/plants/:id", url: `/plants/${pid}` });

afterEach(() => vi.unstubAllGlobals());

const openAbout = async () => {
  await userEvent.click(await screen.findByText(strings.plantFocus.aboutPlant));
};

describe("How it looks", () => {
  it("logs a score from the More care tile, with Undo", async () => {
    const calls = api();
    open();
    await userEvent.click(await screen.findByRole("button", { name: strings.plantFocus.moreCare }));
    const tile = await screen.findByRole("button", { name: /How it looks.*4\/5/ });
    await userEvent.click(tile);
    const dialog = await screen.findByRole("dialog", { name: S.title });
    const save = within(dialog).getByRole("button", { name: strings.actions.save });
    expect(save).toBeDisabled();
    const group = within(dialog).getByRole("group", { name: S.question });
    expect(group).toHaveAccessibleDescription(/1 dying.*3 getting by.*5 thriving/);
    expect(within(group).getByRole("button", { name: "1, dying" })).toBeInTheDocument();
    await userEvent.click(within(group).getByRole("button", { name: "5, thriving" }));
    await userEvent.click(save);
    await waitFor(() => expect(calls.find((c) => c.method === "POST" && c.path === URL)?.body).toEqual({ score: 5 }));
    await userEvent.click(await screen.findByRole("button", { name: strings.actions.undo }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE" && c.path === `${URL}/s9`)).toBe(true));
  });

  it("shows the newest score in About this plant and opens the form from it", async () => {
    api();
    open();
    await openAbout();
    const row = await screen.findByRole("button", { name: /4\/5.*How it looks.*Change/ });
    await userEvent.click(row);
    expect(await screen.findByRole("dialog", { name: S.title })).toBeInTheDocument();
  });

  it("offers to log when there is no score yet", async () => {
    api([]);
    open();
    await openAbout();
    expect(await screen.findByRole("button", { name: /Not logged yet.*How it looks.*Log/ })).toBeInTheDocument();
  });

  it("an ended plant shows the score with nothing to press", async () => {
    api(scores, plant({ status: "dead", ended_at: "2026-04-01T00:00:00Z" }));
    open();
    await openAbout();
    expect(await screen.findByText(/^4\/5 · /)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /How it looks/ })).not.toBeInTheDocument();
  });

  it("edits a score from History, sending only what changed", async () => {
    const calls = api();
    open();
    await userEvent.click(await screen.findByRole("button", { name: /Health 4\/5/ }));
    const dialog = await screen.findByRole("dialog", { name: "Health 4/5" });
    expect(within(dialog).getByText(`${P.name} · 2 Mar 2026`)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "4" })).toHaveAttribute("aria-pressed", "true");
    expect(within(dialog).getByRole("button", { name: strings.history.delete })).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "5, thriving" }));
    await userEvent.click(within(dialog).getByRole("button", { name: strings.actions.save }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ score: 5 }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  const pickYesterday = async (dialog: HTMLElement) => {
    await userEvent.click(within(dialog).getByRole("button", { name: S.when }));
    await userEvent.click(await screen.findByRole("button", { name: strings.dates.yesterday }));
    await userEvent.click(screen.getByRole("button", { name: strings.actions.done }));
  };
  const patchBody = (calls: ReturnType<typeof api>) => calls.find((c) => c.method === "PATCH")?.body as object;

  it("a score for an earlier day keeps the time of day, so two on one day stay in order", async () => {
    const calls = api();
    open();
    await openAbout();
    await userEvent.click(await screen.findByRole("button", { name: /How it looks.*Change/ }));
    const dialog = await screen.findByRole("dialog", { name: S.title });
    await userEvent.click(within(dialog).getByRole("button", { name: "2" }));
    await pickYesterday(dialog);
    const before = new Date();
    before.setDate(before.getDate() - 1);
    await userEvent.click(within(dialog).getByRole("button", { name: strings.actions.save }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === URL)).toBe(true));
    const body = calls.find((c) => c.method === "POST" && c.path === URL)!.body as { score: number; at: string };
    expect(body.score).toBe(2);
    const late = Date.parse(body.at) - before.getTime();
    expect(late).toBeGreaterThanOrEqual(0);
    expect(late).toBeLessThan(60_000);
  });

  it("moves a score to another day without touching its score or time of day", async () => {
    const at = new Date();
    at.setDate(at.getDate() - 5);
    at.setHours(9, 30, 0, 0);
    const calls = api([score(1, 4, at.toISOString())]);
    open();
    await userEvent.click(await screen.findByRole("button", { name: /Health 4\/5/ }));
    const dialog = await screen.findByRole("dialog", { name: "Health 4/5" });
    await pickYesterday(dialog);
    await userEvent.click(within(dialog).getByRole("button", { name: strings.actions.save }));
    await waitFor(() => expect(patchBody(calls)).toBeDefined());
    const want = new Date(at);
    want.setDate(want.getDate() + 4);
    expect(patchBody(calls)).toEqual({ at: want.toISOString() });
  });
});

import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { Today } from "../src/pages/Today";
import { strings } from "../src/strings";
import {
  plant,
  ROOM,
  SYS_ID,
  safetyFixture,
  settingsFixture,
  species,
  system,
  vessel,
  welcomeFixture,
} from "./fixtures";
import { httpError, mockApi, renderAt } from "./render";

afterEach(() => localStorage.clear());

const W = strings.welcome;
const FIRST = {
  id: plant().id,
  name: "Basil",
  where: "Basil pot · Kitchen",
  scope: { type: "system" as const, id: SYS_ID },
};

function setup(welcome: unknown, extra: Record<string, unknown> = {}) {
  const calls = mockApi({
    "GET /api/tasks": [],
    "GET /api/settings": settingsFixture({ timezone: "UTC" }),
    "GET /api/safety": safetyFixture(),
    "GET /api/alerts": [],
    "GET /api/welcome": welcome,
    "GET /api/care/status": [{ scope: { type: "system", id: SYS_ID, name: "Basil pot" }, kinds: [] }],
    "GET /api/species": species,
    "GET /api/locations": [ROOM],
    "GET /api/systems": [system()],
    "GET /api/vessels": [vessel()],
    "GET /api/plants": [],
    ...extra,
  });
  renderAt(<Today />, { path: "/", url: "/" });
  return calls;
}

describe("Welcome card", () => {
  it("an empty install says Welcome and step 1 opens the short form", async () => {
    setup(welcomeFixture());
    expect(await screen.findByRole("heading", { name: W.title })).toBeInTheDocument();
    expect(screen.queryByText(strings.today.allDone)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: W.addPlant }));
    expect(await screen.findByRole("dialog")).toHaveTextContent(strings.shortAdd.what);
  });

  it("with a plant and no care, step 2 logs on the plant's pot", async () => {
    const calls = setup(welcomeFixture({ first_plant: FIRST }), {
      "POST /api/maintenance": { id: "m1", time: new Date().toISOString() },
    });
    // The pot Add plant made is only named after the plant: the line names the plant and the room.
    expect(await screen.findByText(W.plantDone("Basil", "Kitchen"))).toBeInTheDocument();
    expect(screen.getByText(W.careAsk("Basil"))).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: W.watered }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "POST" && c.path === "/api/maintenance")?.body).toMatchObject({
        scope_type: "system",
        scope_id: SYS_ID,
        kind: "water",
      }),
    );
  });

  it("a pot with a name of its own stays in step 1's line", async () => {
    setup(welcomeFixture({ first_plant: { ...FIRST, where: "Blue vase · Kitchen" } }));
    expect(await screen.findByText(W.plantDone("Basil", "Blue vase · Kitchen"))).toBeInTheDocument();
  });

  it("with care logged, step 3 is current", async () => {
    setup(welcomeFixture({ first_plant: FIRST, care_logged: true }));
    expect(await screen.findByRole("link", { name: W.turnOn })).toHaveAttribute("href", "/settings/notifications");
    expect(screen.queryByRole("button", { name: W.watered })).toBeNull();
  });

  it("the side doors lead on", async () => {
    setup(welcomeFixture());
    expect(await screen.findByRole("link", { name: W.sideDoors.many })).toHaveAttribute("href", "/plants/import");
    expect(screen.getByRole("link", { name: W.sideDoors.backup })).toHaveAttribute("href", "/settings/data");
    await waitFor(() =>
      expect(screen.getByRole("link", { name: W.sideDoors.water })).toHaveAttribute("href", "/systems/new"),
    );
  });

  it("with a plant in, the backup door is gone: a backup only comes back to an empty install", async () => {
    setup(welcomeFixture({ first_plant: FIRST }));
    expect(await screen.findByRole("link", { name: W.sideDoors.many })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: W.sideDoors.backup })).toBeNull();
  });

  it("a ticked step 2 says it was logged, not what to tap", async () => {
    setup(welcomeFixture({ first_plant: FIRST, care_logged: true }));
    expect(await screen.findByText(W.steps.care.done)).toBeInTheDocument();
    expect(screen.queryByText(W.steps.care.sub)).toBeNull();
  });

  it("the guide's backup door stands in for the restore line of an empty install", async () => {
    const calls = setup(welcomeFixture(), { "GET /api/backups": { empty: true, files: [], last: null } });
    expect(await screen.findByRole("link", { name: W.sideDoors.backup })).toBeInTheDocument();
    // Not even while the guide loads: the line would flash and go.
    expect(calls.some((c) => c.path === "/api/backups")).toBe(false);
    expect(screen.queryByText(strings.data.restoringHint)).toBeNull();
  });

  it("Hide this guide posts and the card goes", async () => {
    let hidden = false;
    const calls = setup(welcomeFixture(), {
      "GET /api/welcome": () => welcomeFixture({ show: !hidden }),
      "POST /api/welcome/hide": () => {
        hidden = true;
      },
    });
    await userEvent.click(await screen.findByRole("button", { name: W.hide }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/api/welcome/hide")).toBe(true));
    await waitFor(() => expect(screen.queryByRole("button", { name: W.addPlant })).toBeNull());
  });

  it("under the guide, tasks that are only coming up show without an All done card", async () => {
    const soon = {
      id: "rule:w",
      kind: "water",
      text: null,
      scope: { type: "system", id: SYS_ID, name: "Basil pot", room: "Kitchen" },
      due: new Date(Date.now() + 3 * 86_400_000).toLocaleDateString("sv", { timeZone: "UTC" }),
      state: "soon",
      late_days: 0,
      hint: null,
      litres: null,
      source: "rule",
      settling: null,
    };
    setup(welcomeFixture({ first_plant: FIRST }), { "GET /api/tasks": [soon] });
    expect(await screen.findByRole("region", { name: strings.today.comingUp })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: strings.today.todo })).toBeNull();
    expect(screen.queryByText(strings.today.allDone)).toBeNull();
  });

  it("show: false is the plain Today", async () => {
    setup(welcomeFixture({ show: false, first_plant: FIRST, care_logged: true, reminders_on: true }));
    expect(await screen.findByText(strings.today.allDone)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: W.hide })).toBeNull();
    expect(screen.getByRole("heading", { name: strings.pages.today })).toBeInTheDocument();
  });

  it("the emergency banner still renders above the card", async () => {
    setup(welcomeFixture(), {
      "GET /api/safety": safetyFixture({ in_use: true, water_nodes: true, badge: "danger", emergency: true }),
    });
    await screen.findByRole("button", { name: W.addPlant });
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });
});

describe("hiding the guide when the save fails", () => {
  it("the card stays and a toast says why", async () => {
    setup(welcomeFixture(), { "POST /api/welcome/hide": httpError(500, "boom", "internal") });
    await userEvent.click(await screen.findByRole("button", { name: W.hide }));
    expect(await screen.findByText(strings.errors.internal)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: W.hide })).toBeInTheDocument();
  });
});

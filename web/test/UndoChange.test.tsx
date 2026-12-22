import { type ActivityEntry, UNDO_MESSAGES, type UndoPreview } from "@rhizel/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Activity } from "../src/pages/Activity";
import { strings } from "../src/strings";
import { ROOM, SYS_ID } from "./fixtures";
import { httpError, mockApi, renderAt } from "./render";

const T = strings.activity.undo;
const GROUP = "99999999-9999-4999-8999-999999999999";
const PLANT = "11111111-1111-4111-8111-111111111111";

const entry = (over: Partial<ActivityEntry>): ActivityEntry => ({
  id: crypto.randomUUID(),
  time: "2026-11-24T08:40:00Z",
  actor: { type: "user", id: null, label: "You" },
  action: "plant.move",
  target: { type: "plant", id: PLANT, label: "Basil" },
  entry: null,
  place_id: ROOM.id,
  data: {},
  reason: null,
  group_id: null,
  undo: { can: true, together: 1 },
  undone: null,
  undoes: null,
  ...over,
});
const added = (label: string, over: Partial<ActivityEntry> = {}) =>
  entry({
    action: "plant.create",
    group_id: GROUP,
    target: { type: "plant", id: crypto.randomUUID(), label },
    ...over,
  });
const undoneBy = (entry_id: string, partly = false): ActivityEntry["undone"] => ({
  entry_id,
  time: "2026-11-24T09:00:00Z",
  actor: { type: "user", label: "You" },
  ...(partly && { partly }),
});

const preview = (over: Partial<UndoPreview> = {}): UndoPreview => ({
  entry_id: "x",
  all: false,
  can: 1,
  parts: [
    {
      entry_id: "x",
      action: "plant.move",
      target: { type: "plant", id: PLANT, label: "Basil" },
      can: true,
      changes: [],
      stays: [],
      blocked: null,
    },
  ],
  changes: [{ text: "Basil goes back to Window pot" }],
  stays: [{ text: "1 note written since", detail: "It stays on Basil." }],
  refusal: null,
  check: "first",
  ...over,
});
const blockedPart = (label: string, why: string) => ({
  entry_id: crypto.randomUUID(),
  action: "plant.create" as const,
  target: { type: "plant", id: PLANT, label },
  can: false,
  changes: [],
  stays: [],
  blocked: { why, next: "End it instead.", open: { type: "plant", id: PLANT, label } },
});

function serve(entries: ActivityEntry[], extra: Record<string, unknown> = {}) {
  const groups: Record<string, Record<string, number>> = {};
  for (const e of entries) {
    if (!e.group_id) continue;
    groups[e.group_id] ??= {};
    groups[e.group_id]![e.action] = (groups[e.group_id]![e.action] ?? 0) + 1;
  }
  const one = Object.fromEntries(entries.map((e) => [`GET /api/activity/${e.id}`, e]));
  return mockApi({
    "GET /api/settings": { timezone: "Europe/Warsaw" },
    "GET /api/locations": [ROOM],
    "GET /api/activity": (_b: unknown, url: URL) => ({
      entries: url.searchParams.get("group_id") ? entries.filter((e) => e.group_id === GROUP) : entries,
      next: null,
      groups,
    }),
    ...one,
    ...extra,
  });
}

async function open(name: RegExp) {
  const user = userEvent.setup();
  renderAt(<Activity />, { path: "/activity", url: "/activity" });
  await user.click(await screen.findByRole("button", { name }));
  return { user, details: await screen.findByRole("dialog") };
}
const sheet = (title: string) => screen.findByRole("dialog", { name: title });

describe("Undo a change", () => {
  it("checks, then undoes, and says so", async () => {
    const move = entry({});
    const calls = serve([move], {
      [`GET /api/activity/${move.id}/undo`]: preview(),
      [`POST /api/activity/${move.id}/undo`]: { entries: [{ id: "u", undoes: move.id }] },
    });
    const { user, details } = await open(/Basil/);
    await user.click(within(details).getByRole("button", { name: T.one }));
    const check = await sheet(T.title);
    expect(await within(check).findByText("Basil goes back to Window pot")).toBeInTheDocument();
    expect(within(check).getByText("It stays on Basil.")).toBeInTheDocument();
    expect(within(check).queryByText(T.blocked)).not.toBeInTheDocument();
    await user.click(within(check).getByRole("button", { name: T.confirm }));
    expect(await screen.findByText(T.done(1))).toBeInTheDocument();
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ all: false, check: "first" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: T.title })).not.toBeInTheDocument());
    // The keyboard stays in the details, whatever happens to the button that opened the check.
    await waitFor(() => expect(details.querySelector(".activity-entry")).toHaveFocus());
    // The log is asked for again.
    expect(calls.filter((c) => c.path === "/api/activity").length).toBeGreaterThan(1);
  });

  it("names what can't go back and undoes the rest", async () => {
    const move = entry({ group_id: GROUP, undo: { can: true, together: 2 } });
    const other = entry({ action: "plant.stage", group_id: GROUP, undo: { can: true, together: 2 } });
    serve([move, other], {
      [`GET /api/activity/${move.id}/undo`]: preview({
        all: true,
        parts: [...preview().parts, blockedPart("Mint", "Mint has a harvest.")],
      }),
    });
    const { user, details } = await open(/Moved .*Basil/);
    await user.click(within(details).getByRole("button", { name: T.all(2) }));
    const check = await sheet(T.titleAll(2));
    // Several changes go back, so the check names who made them and when, not one of them.
    expect(within(check).getByText(/^You · .*09:40$/)).toBeInTheDocument();
    expect(within(check).getByText(T.part("plant.create", "Mint"))).toBeInTheDocument();
    expect(within(check).getByText("Mint has a harvest.")).toBeInTheDocument();
    expect(within(check).getByText("End it instead.")).toBeInTheDocument();
    expect(within(check).getByRole("link", { name: strings.activity.open("Mint") })).toHaveAttribute(
      "href",
      `/plants/${PLANT}`,
    );
    expect(within(check).getByRole("button", { name: T.confirmSome(1) })).toBeEnabled();
  });

  it("offers no confirm when nothing can go back", async () => {
    const move = entry({});
    serve([move], {
      [`GET /api/activity/${move.id}/undo`]: preview({
        can: 0,
        parts: [blockedPart("Basil", "Basil has ended.")],
        changes: [],
        stays: [],
        refusal: { why: "Basil has ended.", next: "Bring it back first.", open: null },
      }),
    });
    const { user, details } = await open(/Basil/);
    await user.click(within(details).getByRole("button", { name: T.one }));
    const check = await sheet(T.refused);
    expect(within(check).getAllByText("Basil has ended.")).toHaveLength(1);
    expect(within(check).getByText("Bring it back first.")).toBeInTheDocument();
    expect(within(check).queryByRole("button", { name: T.confirm })).not.toBeInTheDocument();
    expect(within(check).getByRole("button", { name: strings.actions.close })).toBeInTheDocument();
  });

  it("shows why it was refused and checks again when things changed", async () => {
    const move = entry({});
    let asked = 0;
    const calls = serve([move], {
      [`GET /api/activity/${move.id}/undo`]: () =>
        asked++ === 0 ? preview() : preview({ check: "second", changes: [{ text: "Basil goes back to the tote" }] }),
      [`POST /api/activity/${move.id}/undo`]: httpError(409, UNDO_MESSAGES.moved),
    });
    const { user, details } = await open(/Basil/);
    await user.click(within(details).getByRole("button", { name: T.one }));
    const check = await sheet(T.title);
    await within(check).findByText("Basil goes back to Window pot");
    await user.click(within(check).getByRole("button", { name: T.confirm }));
    expect(await within(check).findByRole("alert")).toHaveTextContent(UNDO_MESSAGES.moved);
    expect(await within(check).findByText("Basil goes back to the tote")).toBeInTheDocument();
    await waitFor(() => expect(within(check).getByRole("button", { name: T.confirm })).toBeEnabled());
    await user.click(within(check).getByRole("button", { name: T.confirm }));
    await waitFor(() =>
      expect(calls.filter((c) => c.method === "POST").at(-1)?.body).toMatchObject({ check: "second" }),
    );
  });

  it("marks an undone entry in words and links the two", async () => {
    const undo = entry({
      action: "change.undo",
      time: "2026-11-24T09:00:00Z",
      data: { action: "plant.move" },
      undo: { can: false, why: UNDO_MESSAGES.isUndo },
    });
    const move = entry({ undone: undoneBy(undo.id), undo: { can: false, why: UNDO_MESSAGES.already } });
    undo.undoes = { id: move.id, action: "plant.move" };
    serve([undo, move]);
    renderAt(<Activity />, { path: "/activity", url: "/activity" });
    const user = userEvent.setup();
    const row = await screen.findByRole("button", { name: new RegExp(`Moved.*${T.badge}`) });
    await user.click(row);
    const details = await screen.findByRole("dialog");
    expect(within(details).getByText(/^Undone .* by You$/)).toBeInTheDocument();
    expect(within(details).queryByText(UNDO_MESSAGES.already)).not.toBeInTheDocument();
    expect(within(details).queryByRole("button", { name: T.one })).not.toBeInTheDocument();
    // There: the undo, which points back.
    await user.click(await within(details).findByRole("button", { name: /Basil/ }));
    expect(await within(details).findByText(T.undoes)).toBeInTheDocument();
    expect(within(details).getByText(UNDO_MESSAGES.isUndo)).toBeInTheDocument();
  });

  it("says what to do instead when it is too old", async () => {
    serve([entry({ undo: { can: false, why: UNDO_MESSAGES.tooOld } })]);
    const { details } = await open(/Basil/);
    expect(
      within(details).getByText(`${UNDO_MESSAGES.tooOld} ${UNDO_MESSAGES.instead("plant.move")}`),
    ).toBeInTheDocument();
  });

  it("shows nothing for a change with no undo", async () => {
    serve([entry({ action: "reading.add", data: { ph: 6 }, undo: null })]);
    const { details } = await open(/Reading/);
    expect(within(details).queryByRole("button", { name: /Undo/ })).not.toBeInTheDocument();
    expect(within(details).queryByText(/undo/i)).not.toBeInTheDocument();
  });

  it("undoes a plant added with a new pot from the pot's row", async () => {
    const pot = entry({
      action: "system.create",
      group_id: GROUP,
      target: { type: "system", id: SYS_ID, label: "Window pot" },
      undo: null,
    });
    const plant = added("Basil");
    const calls = serve([pot, plant], { [`GET /api/activity/${plant.id}/undo`]: preview() });
    const { user, details } = await open(/Window pot/);
    await user.click(await within(details).findByRole("button", { name: T.one }));
    expect(await within(await sheet(T.title)).findByText("Basil goes back to Window pot")).toBeInTheDocument();
    expect(calls.some((c) => c.path === `/api/activity/${plant.id}/undo`)).toBe(true);
  });

  it("takes an import back as a whole and marks it partly undone", async () => {
    const plants = [
      added("Basil", { undone: undoneBy("u"), undo: { can: false, why: UNDO_MESSAGES.already } }),
      added("Mint", { undo: { can: true, together: 2 } }),
      added("Sage", { undo: { can: true, together: 2 } }),
    ];
    const calls = serve(plants, {
      [`GET /api/activity/${plants[1]!.id}/undo`]: preview({ all: true }),
    });
    const { user, details } = await open(new RegExp(`${strings.activity.plants(3)}.*${T.partly}`));
    await user.click(await within(details).findByRole("button", { name: T.all(2) }));
    await sheet(T.title);
    expect(calls.some((c) => c.path === `/api/activity/${plants[1]!.id}/undo`)).toBe(true);
  });

  it("offers a graduation as one change", async () => {
    const grad = entry({
      action: "batch.graduate",
      group_id: GROUP,
      target: { type: "batch", id: PLANT, label: "Chilli" },
      undo: { can: true, together: 2 },
    });
    const back = added("Chilli 1", { undone: undoneBy("u"), undo: { can: false, why: UNDO_MESSAGES.already } });
    serve([grad, back, added("Chilli 2")], {
      [`GET /api/activity/${grad.id}/undo`]: preview({ can: 2, parts: [...preview().parts, ...preview().parts] }),
    });
    const { user, details } = await open(/Chilli/);
    expect(within(details).getByRole("button", { name: T.one })).toBeInTheDocument();
    expect(within(details).queryByRole("button", { name: T.all(2) })).not.toBeInTheDocument();
    // A seedling already put back says so in the list of what was done together.
    expect(
      await within(details).findByRole("button", { name: new RegExp(`Chilli 1.*${T.badge}`) }),
    ).toBeInTheDocument();
    // "Undo this" stays one change in the check, however many entries it takes back.
    await user.click(within(details).getByRole("button", { name: T.one }));
    expect(await within(await sheet(T.title)).findByRole("button", { name: T.confirm })).toBeEnabled();
  });
});

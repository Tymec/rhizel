import type { CameraStorageView, TimelapseSummary } from "@rhizel/shared";
import { estimateTimelapse } from "@rhizel/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sizeText } from "../src/components/bytes";
import { Equipment } from "../src/pages/Equipment";
import { CameraStorage } from "../src/pages/settings/CameraStorage";
import { strings } from "../src/strings";
import { EQUIPMENT_ID, equipment, ROOM, settingsFixture } from "./fixtures";
import { httpError, mockApi, renderAt } from "./render";

const C = strings.cameras;
const S = C.options;
const M = C.storage;
const BASE = `/api/equipment/${EQUIPMENT_ID}`;
const GB = 1024 ** 3;

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => "blob:1");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => vi.unstubAllGlobals());

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const options = {
  show_every_s: 5,
  save_pictures: true,
  timelapse: false,
  timelapse_every_min: 60,
  keep_days: 90,
  then_daily: true,
  in_backups: false,
  timelapse_link: null as string | null,
};
const summary = (over: Partial<TimelapseSummary> = {}): TimelapseSummary => ({
  on: true,
  count: 100,
  bytes: 100 * 200_000,
  stopped: null,
  first_at: daysAgo(4),
  last_at: daysAgo(0),
  lights: [],
  hours: [{ from: "08:00", to: "20:00" }],
  next_at: null,
  ...over,
});
const storage = (over: Partial<CameraStorageView> = {}): CameraStorageView => ({
  limit_bytes: GB,
  at_limit: "stop",
  used_bytes: 20_000_000,
  pictures: 100,
  cameras: [{ equipment_id: EQUIPMENT_ID, name: "Shelf camera", active: true, pictures: 100, bytes: 20_000_000 }],
  disk: { free_bytes: 41 * GB, total_bytes: 64 * GB },
  disk_floor_bytes: 2 * GB,
  state: null,
  ...over,
});
const gear = equipment({
  kind: "camera",
  name: "Shelf camera",
  watts: null,
  hours_per_day: null,
  camera: { ...options, state: "ok", error: null, last_picture_at: null },
});

/** The camera's page over a camera that keeps what is PATCHed. */
function show(start: Partial<typeof options> = {}, routes: Record<string, unknown> = {}) {
  let now = { ...options, ...start };
  const detail = () => ({
    ...now,
    state: "unreachable",
    error: null,
    last_picture_at: null,
    url: "http://camera.test/capture",
    login_kind: "none",
    sees: [{ type: "vessel", id: "v1", name: "Basil tray" }],
  });
  const calls = mockApi({
    "GET /api/locations": [ROOM],
    "GET /api/equipment": [gear],
    "GET /api/settings": settingsFixture(),
    [`GET ${BASE}`]: { ...gear, month_cost_minor: null, month_kwh: null, readings: [] },
    [`GET ${BASE}/photos`]: [],
    [`GET ${BASE}/camera`]: detail,
    [`GET ${BASE}/camera/live`]: { state: "unreachable", error: null, message: null, frame: null, retry_at: null },
    [`GET ${BASE}/camera/timelapse`]: () => summary({ on: now.timelapse }),
    "GET /api/cameras/storage": storage(),
    [`PATCH ${BASE}/camera`]: (body: Partial<typeof options>) => {
      now = { ...now, ...body };
      return detail();
    },
    ...routes,
  });
  renderAt(<Equipment />, { path: "/equipment/:id", url: `/equipment/${EQUIPMENT_ID}` });
  return calls;
}
const card = () => screen.findByRole("region", { name: S.title });
const patches = (calls: ReturnType<typeof mockApi>) => calls.filter((c) => c.method === "PATCH").map((c) => c.body);
const choice = (group: string) => within(screen.getByRole("group", { name: group }));

describe("A camera's options", () => {
  it("takes a custom number only within its limits", async () => {
    const calls = show();
    await card();
    await userEvent.click(choice(S.show).getByRole("button", { name: S.custom }));
    const field = screen.getByLabelText(`${S.show}, ${S.seconds}`);
    expect(screen.getByText(S.range(S.showLimits))).toBeInTheDocument();
    for (const wrong of ["1", "3601", "2.5"]) {
      await userEvent.clear(field);
      await userEvent.type(field, `${wrong}{Enter}`);
      expect(screen.getByRole("alert")).toHaveTextContent(S.outOfRange(S.showLimits));
    }
    expect(patches(calls)).toEqual([]);
    await userEvent.clear(field);
    await userEvent.type(field, "45{Enter}");
    await waitFor(() => expect(patches(calls)).toEqual([{ show_every_s: 45 }]));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(choice(S.show).getByRole("button", { name: S.custom })).toHaveAttribute("aria-pressed", "true");
  });

  it("offers no Save this picture when saving is off", async () => {
    show({ save_pictures: false });
    await card();
    expect(screen.queryByRole("button", { name: C.savePicture })).toBeNull();
    expect(screen.queryByRole("button", { name: C.save })).toBeNull();
    expect(screen.getByText(S.saveLine(false))).toBeInTheDocument();
  });

  it("estimates again as the choice changes", async () => {
    show({ timelapse: true });
    const at = (keep_days: number) =>
      sizeText(estimateTimelapse({ ...options, keep_days, light_hours: 12, picture_bytes: 200_000 }).bytes);
    expect(await screen.findByText(S.estimate(at(90), 90))).toBeInTheDocument();
    await userEvent.click(choice(S.keep).getByRole("button", { name: S.keepChoices[0]!.label }));
    expect(await screen.findByText(S.estimate(at(30), 30))).toBeInTheDocument();
  });

  it("asks before keeping pictures for less deletes some there are", async () => {
    const calls = show({ timelapse: true }, { [`GET ${BASE}/camera/timelapse`]: summary({ first_at: daysAgo(100) }) });
    await card();
    await screen.findByText(S.holds(100, sizeText(20_000_000)), { exact: false });
    await userEvent.click(choice(S.keep).getByRole("button", { name: S.keepChoices[0]!.label }));
    expect(screen.getByText(S.askKeep.daily(30))).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: strings.actions.cancel }));
    expect(screen.queryByText(S.askKeep.daily(30))).toBeNull();
    await userEvent.click(screen.getByRole("switch", { name: S.daily }));
    expect(screen.getByText(S.askKeep.none(90))).toBeInTheDocument();
    expect(patches(calls)).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: M.delete }));
    await waitFor(() => expect(patches(calls)).toEqual([{ then_daily: false }]));
  });

  it("puts a control back when the change isn't saved", async () => {
    show({}, { [`PATCH ${BASE}/camera`]: () => httpError(500, "No room to write") });
    await card();
    const toggle = screen.getByRole("switch", { name: S.save });
    await userEvent.click(toggle);
    expect(await screen.findByRole("alert")).toHaveTextContent("No room to write");
    expect(toggle).toBeChecked();
    await userEvent.click(choice(S.show).getByRole("button", { name: "30 s" }));
    await waitFor(() =>
      expect(choice(S.show).getByRole("button", { name: "5 s" })).toHaveAttribute("aria-pressed", "true"),
    );
  });

  it("adds, opens and removes the link to its own timelapse", async () => {
    const calls = show();
    const region = await card();
    await userEvent.click(within(region).getByRole("button", { name: S.addLink }));
    const sheet = within(screen.getByRole("dialog"));
    await userEvent.type(sheet.getByLabelText(S.linkLabel), "camera.test/watch");
    await userEvent.click(sheet.getByRole("button", { name: strings.actions.save }));
    expect(sheet.getByRole("alert")).toBeInTheDocument();
    expect(patches(calls)).toEqual([]);
    await userEvent.clear(sheet.getByLabelText(S.linkLabel));
    await userEvent.type(sheet.getByLabelText(S.linkLabel), "http://camera.test/watch");
    await userEvent.click(sheet.getByRole("button", { name: strings.actions.save }));
    const open = await within(region).findByRole("link", { name: S.openName });
    expect(open).toHaveAttribute("href", "http://camera.test/watch");
    expect(open).toHaveAttribute("target", "_blank");
    expect(open).toHaveAttribute("rel", "noopener noreferrer");
    await userEvent.click(within(region).getByRole("button", { name: S.changeLink }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: S.removeLink }));
    await waitFor(() => expect(within(region).queryByRole("link", { name: S.openName })).toBeNull());
    expect(patches(calls)).toEqual([{ timelapse_link: "http://camera.test/watch" }, { timelapse_link: null }]);
  });
});

describe("Full camera storage", () => {
  const since = "2026-12-24T13:00:00Z";
  const full = storage({ state: { reason: "limit", since, stopped: true } });
  const space = {
    pictures: 100,
    bytes: 20_000_000,
    frees: {
      keep_daily: { pictures: 90, bytes: 18_000_000 },
      older_than_30: { pictures: 0, bytes: 0 },
      all: { pictures: 100, bytes: 20_000_000 },
    },
  };
  const routes = {
    "GET /api/cameras/storage": full,
    [`GET ${BASE}/camera/timelapse`]: summary({ stopped: { reason: "limit", since, stopped: true } }),
    [`GET ${BASE}/camera/space`]: space,
  };

  it("says since when, and that nothing was deleted", async () => {
    show({ timelapse: true }, routes);
    expect(await screen.findByText(M.stoppedSince(since))).toBeInTheDocument();
    expect(screen.getByText(M.full)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: M.changeLimit })).toHaveAttribute("href", "/settings/data#camera-storage");
    expect(screen.getByText(S.stopped)).toBeInTheDocument();
  });

  it("asks before freeing space, then says what was freed", async () => {
    const calls = show(
      { timelapse: true },
      { ...routes, [`POST ${BASE}/camera/space`]: { pictures: 90, bytes: 18_000_000 } },
    );
    await userEvent.click(await screen.findByRole("button", { name: M.freeUp }));
    const sheet = within(screen.getByRole("dialog"));
    expect(await sheet.findByText(M.frees(sizeText(18_000_000)))).toBeInTheDocument();
    expect(sheet.getByText(M.nothing)).toBeInTheDocument();
    await userEvent.click(sheet.getByRole("button", { name: new RegExp(M.space.keep_daily.title) }));
    expect(sheet.getByText(M.space.keep_daily.ask)).toBeInTheDocument();
    expect(calls.filter((c) => c.method === "POST")).toEqual([]);
    await userEvent.click(sheet.getByRole("button", { name: M.delete }));
    expect(await sheet.findByText(M.freed(90, sizeText(18_000_000)))).toBeInTheDocument();
    expect(calls.find((c) => c.method === "POST")!.body).toEqual({ action: "keep_daily" });
  });

  it("says why when a backup is running", async () => {
    const busy = "A backup is running. Try again in a minute.";
    show({ timelapse: true }, { ...routes, [`POST ${BASE}/camera/space`]: () => httpError(409, busy) });
    await userEvent.click(await screen.findByRole("button", { name: M.freeUp }));
    const sheet = within(screen.getByRole("dialog"));
    await userEvent.click(await sheet.findByRole("button", { name: new RegExp(M.space.all.title) }));
    await userEvent.click(sheet.getByRole("button", { name: M.delete }));
    expect(await sheet.findByText(busy)).toBeInTheDocument();
  });
});

describe("Settings: camera storage", () => {
  const show = (cameras: unknown[], routes: Record<string, unknown> = {}) => {
    let settings = settingsFixture();
    const calls = mockApi({
      "GET /api/equipment": cameras,
      "GET /api/settings": () => settings,
      "GET /api/cameras/storage": storage(),
      "PATCH /api/settings": (body: object) => {
        settings = { ...settings, ...body };
        return settings;
      },
      ...routes,
    });
    renderAt(<CameraStorage />, { path: "/settings/data", url: "/settings/data" });
    return calls;
  };

  it("isn't there without a camera", async () => {
    const calls = show([]);
    await waitFor(() => expect(calls.some((c) => c.path === "/api/equipment")).toBe(true));
    expect(screen.queryByText(M.title)).toBeNull();
  });

  it("changes what happens at the limit and the limit itself", async () => {
    const calls = show([gear]);
    const warn = await screen.findByRole("radio", { name: new RegExp(M.actions.warn.title) });
    expect(screen.getByRole("radio", { name: new RegExp(M.actions.stop.title) })).toBeChecked();
    await userEvent.click(warn);
    await waitFor(() => expect(warn).toBeChecked());
    await userEvent.click(choice(M.limit).getByRole("button", { name: S.custom }));
    const field = screen.getByLabelText(`${M.limit}, ${M.limitUnit}`);
    await userEvent.clear(field);
    await userEvent.type(field, "0.05{Enter}");
    expect(screen.getByRole("alert")).toHaveTextContent(S.outOfRangeSize(M.limitLimits));
    await userEvent.clear(field);
    await userEvent.type(field, "1.5{Enter}");
    await waitFor(() => expect(patches(calls)).toEqual([{ camera_storage_full: "warn" }, { camera_storage_mb: 1536 }]));
  });

  it("asks before deleting the oldest pictures over the limit", async () => {
    const calls = show([gear], { "GET /api/cameras/storage": storage({ used_bytes: 3 * GB }) });
    const oldest = await screen.findByRole("radio", { name: new RegExp(M.actions.delete_oldest.title) });
    await userEvent.click(oldest);
    expect(screen.getByText(M.askOldest("2 GB"))).toBeInTheDocument();
    expect(patches(calls)).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: M.delete }));
    await waitFor(() => expect(patches(calls)).toEqual([{ camera_storage_full: "delete_oldest" }]));
    await waitFor(() => expect(oldest).toBeChecked());
    // A lower limit deletes more; one with room for everything needs no question.
    await userEvent.click(choice(M.limit).getByRole("button", { name: /^500/ }));
    expect(screen.getByText(M.askOldest(sizeText(3 * GB - 500 * 1024 ** 2)))).toBeInTheDocument();
    await userEvent.click(choice(M.limit).getByRole("button", { name: /^5\sGB/ }));
    await waitFor(() => expect(patches(calls)).toHaveLength(2));
    expect(screen.queryByRole("button", { name: M.delete })).toBeNull();
  });
});

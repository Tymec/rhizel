import type { TimelapsePicture, TimelapseSummary } from "@rhizel/shared";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CameraSheet } from "../src/components/cameras/CameraSheet";
import { STEP_MS } from "../src/components/cameras/useFlipbook";
import { reportReachable, reportUnreachable } from "../src/offline/online";
import { isKept } from "../src/offline/persist";
import { Equipment } from "../src/pages/Equipment";
import { Gallery } from "../src/pages/Gallery";
import { Timelapse } from "../src/pages/Timelapse";
import { strings } from "../src/strings";
import { EQUIPMENT_ID, equipment, photos, ROOM, settingsFixture, VESSEL_ID } from "./fixtures";
import { httpError, mockApi, renderAt } from "./render";

const C = strings.cameras;
const S = C.timelapse;
const BASE = `/api/equipment/${EQUIPMENT_ID}`;
const PICTURES = `${BASE}/camera/timelapse/pictures`;

/** Images fetched ahead: whether they arrive at once, and each one made. */
let arrive = true;
let images: FakeImage[] = [];
class FakeImage extends EventTarget {
  complete = false;
  url = "";
  constructor() {
    super();
    images.push(this);
  }
  set src(url: string) {
    this.url = url;
    this.complete = arrive;
  }
}
const setHidden = (hidden: boolean) => {
  Object.defineProperty(document, "visibilityState", { configurable: true, value: hidden ? "hidden" : "visible" });
  act(() => void document.dispatchEvent(new Event("visibilitychange")));
};

beforeEach(() => {
  arrive = true;
  images = [];
  vi.stubGlobal("Image", FakeImage);
});
afterEach(() => {
  setHidden(false);
  vi.useRealTimers();
});

const picture = (day: number, hour = 12): TimelapsePicture => {
  const at = new Date(2025, 11, day, hour).toISOString();
  return { id: `p${day}-${hour}`, hour_at: at, taken_at: at, width: 800, height: 600, url: `/still/p${day}-${hour}` };
};
const DAYS = [picture(9), picture(10), picture(11)];
const HOURS = [picture(9, 9), picture(9), picture(10, 9), picture(10), picture(10, 19), picture(11)];
const summary = (over: Partial<TimelapseSummary> = {}): TimelapseSummary => ({
  on: true,
  count: HOURS.length,
  bytes: HOURS.length * 200_000,
  stopped: null,
  first_at: HOURS[0]!.taken_at,
  last_at: HOURS.at(-1)!.taken_at,
  lights: [{ id: "l1", name: "Shelf light", on_at: "06:00", off_at: "22:00" }],
  hours: [{ from: "06:00", to: "22:00" }],
  next_at: new Date(Date.now() + 3_600_000).toISOString(),
  ...over,
});
const camera = (over: Record<string, unknown> = {}) =>
  equipment({
    kind: "camera",
    name: "Shelf camera",
    watts: null,
    hours_per_day: null,
    camera: { state: "ok", error: null, last_picture_at: null },
    ...over,
  });
const page = (over: Record<string, unknown> = {}) => ({
  ...camera(over),
  month_cost_minor: null,
  month_kwh: null,
  readings: [],
});
const detail = (over: Record<string, unknown> = {}) => ({
  state: "ok",
  error: null,
  last_picture_at: null,
  url: "http://192.168.1.40/capture",
  login_kind: "none",
  timelapse: true,
  sees: [{ type: "vessel", id: VESSEL_ID, name: "Basil tray" }],
  ...over,
});
const list = (pictures: TimelapsePicture[], next: string | null = null) => ({ pictures, total: pictures.length, next });
/** Day mode and hour mode are one path; the query says which. */
function withModes(routes: Record<string, unknown>) {
  const calls = mockApi(routes);
  const real = globalThis.fetch;
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const url = new URL(input, "http://localhost");
    if (url.pathname !== PICTURES) return real(input, init);
    asked.push(url.search);
    const handler = routes[`GET ${PICTURES}`];
    const body = await (typeof handler === "function" ? handler(undefined, url) : handler);
    if (body !== undefined) return new Response(JSON.stringify(body), { status: 200 });
    return new Response(JSON.stringify(list(url.searchParams.get("mode") === "hour" ? HOURS : DAYS)), { status: 200 });
  });
  return { calls, asked };
}
function open(routes: Record<string, unknown> = {}, over: Record<string, unknown> = {}) {
  const api = withModes({
    [`GET ${BASE}`]: page(over),
    [`GET ${BASE}/camera`]: detail(),
    [`GET ${BASE}/camera/timelapse`]: summary(),
    ...routes,
  });
  renderAt(<Timelapse />, { path: "/equipment/:id/timelapse", url: `/equipment/${EQUIPMENT_ID}/timelapse` });
  return api;
}
const slider = () => screen.getByRole("slider", { name: S.slider });
const value = () => slider().getAttribute("aria-valuetext");
const button = (name: string) => screen.getByRole("button", { name });
const step = () => act(() => vi.advanceTimersByTimeAsync(STEP_MS + 10));
const at = (p: TimelapsePicture) => S.time(p.taken_at);

describe("The timelapse page", () => {
  it("starts on the newest picture, with the date and time as the slider's value", async () => {
    open();
    expect(await screen.findByAltText(S.alt("Shelf camera", DAYS[2]!.taken_at))).toHaveAttribute(
      "src",
      "/still/p11-12",
    );
    expect(value()).toBe(at(DAYS[2]!));
    expect(screen.getByText(S.sub("Shelf camera", HOURS[0]!.taken_at, HOURS.at(-1)!.taken_at, 6))).toBeInTheDocument();
    fireEvent.change(slider(), { target: { value: "0" } });
    expect(value()).toBe(at(DAYS[0]!));
    expect(screen.getByText(/Shelf light is on \(06:00 to 22:00\)/)).toBeInTheDocument();
  });

  it("plays from the start to the end and stops", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    open();
    await screen.findByRole("slider", { name: S.slider });
    fireEvent.click(button(S.play));
    expect(value()).toBe(at(DAYS[0]!));
    await step();
    expect(value()).toBe(at(DAYS[1]!));
    await step();
    expect(value()).toBe(at(DAYS[2]!));
    await step();
    expect(button(S.play)).toBeInTheDocument();
  });

  it("waits for the next picture to arrive, and lets go of the fetches when it is left", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    arrive = false;
    open();
    await screen.findByRole("slider", { name: S.slider });
    fireEvent.click(button(S.play));
    await step();
    expect(value()).toBe(at(DAYS[0]!));
    expect(images.map((i) => i.url)).toEqual(["/still/p10-12", "/still/p11-12"]);
    act(() => void images[0]!.dispatchEvent(new Event("load")));
    await step();
    expect(value()).toBe(at(DAYS[1]!));
    fireEvent.click(button(S.pause));
    expect(images.map((i) => i.url)).toEqual(["", ""]);
  });

  it("stops when the tab is hidden", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    open();
    await screen.findByRole("slider", { name: S.slider });
    fireEvent.click(button(S.play));
    setHidden(true);
    await step();
    expect(value()).toBe(at(DAYS[0]!));
    setHidden(false);
    expect(button(S.play)).toBeInTheDocument();
  });

  it("keeps the nearest moment when the mode changes", async () => {
    open();
    await screen.findByRole("slider", { name: S.slider });
    fireEvent.change(slider(), { target: { value: "1" } });
    await userEvent.click(button(S.hour));
    await waitFor(() => expect(slider()).toHaveAttribute("max", "5"));
    expect(value()).toBe(at(HOURS[3]!));
    fireEvent.change(slider(), { target: { value: "4" } });
    await userEvent.click(button(S.day));
    await waitFor(() => expect(slider()).toHaveAttribute("max", "2"));
    // 19:00 on the 10th is nearer that day's noon than the next one.
    expect(value()).toBe(at(DAYS[1]!));
  });

  it("lists every page without being asked", async () => {
    const { asked } = open({
      [`GET ${PICTURES}`]: (_: unknown, url: URL) =>
        url.searchParams.get("after") ? list([picture(11)]) : list([picture(9), picture(10)], "2025-12-10T11:00:00Z"),
    });
    await waitFor(() => expect(slider()).toHaveAttribute("max", "2"));
    expect(value()).toBe(at(DAYS[2]!));
    expect(asked).toHaveLength(2);
    expect(asked[1]).toContain("after=2025-12-10T11");
  });

  it("keeps the picture on screen until the longer list has reached it", async () => {
    let send: (v: unknown) => void = () => {};
    open({
      [`GET ${PICTURES}`]: (_: unknown, url: URL) => {
        if (url.searchParams.get("mode") === "day") return list(DAYS);
        if (!url.searchParams.get("after")) return list(HOURS.slice(0, 3), HOURS[2]!.hour_at);
        return new Promise((resolve) => {
          send = resolve;
        });
      },
    });
    await screen.findByRole("slider", { name: S.slider });
    expect(value()).toBe(at(DAYS[2]!));
    await userEvent.click(button(S.hour));
    await waitFor(() => expect(button(S.play)).toBeDisabled());
    expect(button(C.savePicture)).toBeDisabled();
    expect(value()).toBe(at(DAYS[2]!));
    await act(async () => send(list(HOURS.slice(3))));
    await waitFor(() => expect(slider()).toHaveAttribute("max", "5"));
    expect(value()).toBe(at(HOURS[5]!));
    expect(button(S.play)).toBeEnabled();
    expect(button(C.savePicture)).toBeEnabled();
  });

  it("says when the first picture comes while there is none", async () => {
    const next = new Date(Date.now() + 3_600_000).toISOString();
    const { asked } = open({
      [`GET ${BASE}/camera/timelapse`]: summary({ count: 0, first_at: null, last_at: null, next_at: next }),
    });
    expect(await screen.findByText(S.empty)).toBeInTheDocument();
    expect(screen.getByText(S.first(next))).toBeInTheDocument();
    expect(screen.queryByRole("slider")).toBeNull();
    expect(asked).toHaveLength(0);
  });

  it("says so offline and stops", async () => {
    open();
    await screen.findByRole("slider", { name: S.slider });
    act(() => reportUnreachable());
    expect(screen.getByText(C.offline)).toBeInTheDocument();
    expect(button(S.play)).toBeDisabled();
    expect(button(C.savePicture)).toBeDisabled();
    act(() => reportReachable());
  });

  it("says when it can't be loaded, or a picture can't", async () => {
    open({ [`GET ${BASE}/camera/timelapse`]: httpError(500, "boom", "internal") });
    expect(await screen.findByRole("alert")).toHaveTextContent(strings.errors.loadInternal);
    expect(button(S.retry)).toBeInTheDocument();
  });

  it("says when one picture doesn't come", async () => {
    open();
    fireEvent.error(await screen.findByAltText(S.alt("Shelf camera", DAYS[2]!.taken_at)));
    expect(screen.getByRole("alert")).toHaveTextContent(S.broken);
    expect(button(C.savePicture)).toBeDisabled();
  });

  it("saves the picture on screen, with Undo", async () => {
    const { calls } = open({ [`POST ${PICTURES}/p10-12/save`]: photos(1)[0] });
    await screen.findByRole("slider", { name: S.slider });
    fireEvent.change(slider(), { target: { value: "1" } });
    await userEvent.click(button(C.savePicture));
    const sheet = screen.getByRole("dialog", { name: C.savePicture });
    await userEvent.click(within(sheet).getByRole("button", { name: C.save }));
    expect(await screen.findByText(C.saved)).toBeInTheDocument();
    expect(calls.find((c) => c.method === "POST")).toMatchObject({
      path: `${PICTURES}/p10-12/save`,
      body: { target: { type: "vessel", id: VESSEL_ID } },
    });
    expect(button(strings.actions.undo)).toBeInTheDocument();
  });

  it("keeps nothing of a timelapse on the phone", () => {
    expect(isKept(["camera", EQUIPMENT_ID, "timelapse", "pictures", "day"])).toBe(false);
    expect(isKept(["camera", "timelapses"])).toBe(false);
  });
});

describe("The camera page's timelapse", () => {
  const show = (routes: Record<string, unknown>, over: Record<string, unknown> = {}) => {
    const calls = mockApi({
      "GET /api/locations": [ROOM],
      "GET /api/equipment": [],
      "GET /api/settings": settingsFixture(),
      [`GET ${BASE}`]: page(over),
      [`GET ${BASE}/photos`]: [],
      [`GET ${BASE}/camera/live`]: { state: "unreachable", error: null, message: null, frame: null, retry_at: null },
      ...routes,
    });
    renderAt(<Equipment />, { path: "/equipment/:id", url: `/equipment/${EQUIPMENT_ID}` });
    return calls;
  };

  it("switches off and on, keeping the pictures", async () => {
    let on = true;
    const calls = show({
      [`GET ${BASE}/camera`]: () => detail({ timelapse: on, state: "unreachable" }),
      [`GET ${BASE}/camera/timelapse`]: () => summary({ on }),
      [`PATCH ${BASE}/camera`]: (body: { timelapse: boolean }) => {
        on = body.timelapse;
        return detail({ timelapse: on });
      },
    });
    const card = await screen.findByRole("region", { name: S.title });
    const toggle = await within(card).findByRole("switch", { name: S.keep });
    expect(toggle).toBeChecked();
    expect(await within(card).findByText(`${S.line} · ${S.since(6, HOURS[0]!.taken_at)}`)).toBeInTheDocument();
    await userEvent.click(toggle);
    expect(await within(card).findByText(S.kept(6))).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: S.watch })).toHaveAttribute(
      "href",
      `/equipment/${EQUIPMENT_ID}/timelapse`,
    );
    await userEvent.click(within(card).getByRole("switch", { name: S.keep }));
    await waitFor(() => expect(within(card).queryByText(S.kept(6))).toBeNull());
    expect(calls.filter((c) => c.method === "PATCH").map((c) => c.body)).toEqual([
      { timelapse: false },
      { timelapse: true },
    ]);
  });

  it("leads to the pictures of a retired camera", async () => {
    show(
      { [`GET ${BASE}/camera`]: detail(), [`GET ${BASE}/camera/timelapse`]: summary({ next_at: null }) },
      { status: "retired" },
    );
    const card = await screen.findByRole("region", { name: S.title });
    expect(await within(card).findByText(S.unused(6))).toBeInTheDocument();
    expect(within(card).queryByRole("switch")).toBeNull();
    expect(within(card).getByRole("link", { name: S.watch })).toBeInTheDocument();
  });

  it("says how many pictures a delete takes", async () => {
    show({
      [`GET ${BASE}`]: {
        ...page(),
        recent_log: [],
        photos: [],
        delete_counts: { rules: 0, open_tasks: 0, logs: 0, readings: 0, photos: 0, stills: 212 },
      },
      [`GET ${BASE}/camera`]: detail(),
      [`GET ${BASE}/camera/timelapse`]: summary(),
    });
    await userEvent.click(await screen.findByRole("button", { name: strings.actions.edit }));
    await userEvent.click(await screen.findByRole("button", { name: strings.gear.equipment.delete }));
    expect(screen.getByText(/Its 212 timelapse pictures go too\./)).toBeInTheDocument();
  });
});

describe("Adding a camera with a timelapse", () => {
  it.each([false, true])("sends the switch (%s)", async (keep) => {
    const calls = mockApi({ "GET /api/locations": [ROOM], "POST /api/cameras": camera() });
    URL.createObjectURL = vi.fn(() => "blob:1");
    URL.revokeObjectURL = vi.fn();
    const json = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) =>
      input === "/api/cameras/test" ? new Response("jpeg", { status: 200 }) : json(input, init),
    );
    renderAt(<CameraSheet open locationId={ROOM.id} roomName={ROOM.name} onClose={() => {}} />, {
      path: "/",
      url: "/",
    });
    await userEvent.type(screen.getByLabelText(C.name), "Shelf camera");
    await userEvent.type(screen.getByLabelText(C.address), "http://192.168.1.40/capture");
    await userEvent.click(button(C.test));
    const toggle = await screen.findByRole("switch", { name: S.keep });
    expect(toggle).not.toBeChecked();
    if (keep) await userEvent.click(toggle);
    await userEvent.click(button(C.save));
    await waitFor(() => expect(calls.find((c) => c.path === "/api/cameras")).toBeDefined());
    expect(calls.find((c) => c.path === "/api/cameras")!.body).toMatchObject({ connection: { timelapse: keep } });
  });
});

describe("The Gallery's timelapses", () => {
  const gallery = (timelapses: unknown[]) => {
    mockApi({
      "GET /api/settings": settingsFixture(),
      "GET /api/gallery": { photos: [], total: 0, months: {}, next: null, filter_owner: null },
      "GET /api/cameras/timelapses": { timelapses },
    });
    renderAt(<Gallery />, { path: "/gallery", url: "/gallery" });
  };

  it("lists each camera with pictures", async () => {
    gallery([
      {
        equipment_id: EQUIPMENT_ID,
        name: "Shelf camera",
        active: true,
        on: true,
        count: 212,
        first_at: HOURS[0]!.taken_at,
        last_at: HOURS[0]!.taken_at,
        latest: HOURS[0],
      },
    ]);
    const section = await screen.findByRole("region", { name: S.many });
    expect(within(section).getByRole("link", { name: /Shelf camera/ })).toHaveAttribute(
      "href",
      `/equipment/${EQUIPMENT_ID}/timelapse`,
    );
  });

  it("has no row when there are none", async () => {
    gallery([]);
    expect(await screen.findByText(strings.gallery.noneAtAll)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: S.many })).toBeNull();
  });
});

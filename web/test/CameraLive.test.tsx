import { CAMERA_ERROR_MESSAGES, CAMERA_MESSAGES, type EquipmentView } from "@rhizel/shared";
import { onlineManager } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CameraCard } from "../src/components/cameras/CameraCard";
import { CameraSheet, ConnectSheet } from "../src/components/cameras/CameraSheet";
import { VideoParser } from "../src/components/cameras/video";
import { reportReachable, reportUnreachable } from "../src/offline/online";
import { Equipment } from "../src/pages/Equipment";
import { strings } from "../src/strings";
import { EQUIPMENT_ID, equipment, ROOM, settingsFixture, VESSEL_ID } from "./fixtures";
import { mockApi, renderAt } from "./render";

const S = strings.cameras;
const BASE = `/api/equipment/${EQUIPMENT_ID}`;
const URL_A = "http://192.168.1.40/capture";
const LIVE = "http://192.168.1.40:81/stream";
const NAME = "Shelf camera";

const setHidden = (hidden: boolean) => {
  Object.defineProperty(document, "visibilityState", { configurable: true, value: hidden ? "hidden" : "visible" });
  act(() => void document.dispatchEvent(new Event("visibilitychange")));
};

const bytes = (text: string) => new TextEncoder().encode(text);
const part = (jpeg: string) => `Content-Type: image/jpeg\r\nContent-Length: ${jpeg.length}\r\n\r\n${jpeg}\r\n--b\r\n`;

/** One request for the video: a test sends its pictures, ends it, and sees whether it was let go. */
class Video {
  aborted = false;
  private out!: ReadableStreamDefaultController<Uint8Array>;
  readonly body = new ReadableStream<Uint8Array>({
    start: (c) => {
      this.out = c;
    },
  });
  constructor(signal: AbortSignal) {
    signal.addEventListener("abort", () => {
      if (this.aborted) return;
      this.aborted = true;
      try {
        this.out.error(new DOMException("Aborted", "AbortError"));
      } catch {
        // already ended
      }
    });
    this.out.enqueue(bytes("--b\r\n"));
  }
  frame = (jpeg = "jpeg") => act(async () => this.out.enqueue(bytes(part(jpeg))));
  end = () => act(async () => this.out.close());
  breakOff = () => act(async () => this.out.error(new TypeError("network error")));
}

let videos: Video[] = [];
/** What the next request for a video gets instead of one. */
let refuse: (() => Response | Promise<Response>) | null = null;
const failed = (reason: string, issues = {}) =>
  new Response(JSON.stringify({ error: { code: "camera_failed", message: "no", issues: { reason, ...issues } } }), {
    status: 422,
    headers: { "content-type": "application/json" },
  });

const info = {
  state: "ok",
  error: null,
  last_picture_at: "2026-12-20T14:02:00Z",
  show_every_s: 5,
  save_pictures: true,
  timelapse: false,
  timelapse_every_min: 60,
  keep_days: 90,
  then_daily: true,
  in_backups: false,
};
const camera = () =>
  equipment({ kind: "camera", name: NAME, watts: null, hours_per_day: null, camera: info }) as unknown as EquipmentView;
const live = (id = "f1", over = {}) => ({
  state: "ok",
  error: null,
  message: null,
  frame: { id, at: "2026-12-20T14:02:05Z", current: true, url: `${BASE}/camera/frame/${id}` },
  retry_at: null,
  ...over,
});
const detail = (over = {}) => ({
  ...info,
  url: URL_A,
  live_url: LIVE,
  login_kind: "none",
  timelapse_link: null,
  sees: [{ type: "vessel", id: VESSEL_ID, name: "Basil tray" }],
  ...over,
});

const jpeg = () => new Response("jpeg", { status: 200, headers: { "content-type": "image/jpeg" } });
let test: (path: string) => Response = jpeg;

function api(routes: Record<string, unknown> = {}) {
  const calls = mockApi({
    [`GET ${BASE}/camera`]: detail(),
    [`GET ${BASE}/camera/live`]: live(),
    [`GET ${BASE}/camera/timelapse`]: { on: false, count: 0 },
    ...routes,
  });
  const json = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
    if (input.includes("/frame/")) return jpeg();
    if (input.startsWith("/api/cameras/test")) {
      calls.push({ method: "POST", path: input, body: JSON.parse(init.body as string) });
      return test(input);
    }
    if (input.endsWith("/camera/stream")) {
      if (refuse) return refuse();
      const video = new Video(init.signal!);
      videos.push(video);
      return new Response(video.body, { status: 200 });
    }
    return json(input, init);
  });
  return calls;
}

let n = 0;
beforeEach(() => {
  videos = [];
  refuse = null;
  test = jpeg;
  n = 0;
  URL.createObjectURL = vi.fn(() => `blob:${++n}`);
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  setHidden(false);
  act(() => reportReachable());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const tap = (name: string) => act(async () => void fireEvent.click(button(name)));
const paths = (calls: ReturnType<typeof api>, path: string) => calls.filter((c) => c.path === path);
const tick = (ms = 5000) => act(() => vi.advanceTimersByTimeAsync(ms));
const src = () => screen.getAllByAltText(S.pictureAlt(NAME)).map((i) => i.getAttribute("src"));

function open(routes?: Record<string, unknown>, bare = true) {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const calls = api(routes);
  const page = renderAt(<CameraCard camera={camera()} heading="Its picture" bare={bare} />, { path: "/", url: "/" });
  return { calls, page, polls: () => paths(calls, `${BASE}/camera/live`).length };
}
async function playing(routes?: Record<string, unknown>) {
  const o = open(routes);
  await screen.findByText(S.every(5));
  await tap(S.watchLive);
  await waitFor(() => expect(videos).toHaveLength(1));
  await videos[0]!.frame();
  expect(await screen.findByText(S.live)).toBeInTheDocument();
  return o;
}

describe("Watch live", () => {
  it("is there only on the page of a camera with a live address", async () => {
    const { page } = open({ [`GET ${BASE}/camera`]: detail({ live_url: null }) });
    await screen.findByText(S.cardNow);
    expect(screen.queryByRole("button", { name: S.watchLive })).toBeNull();
    // As before: no line under its picture either.
    expect(screen.queryByText(S.every(5))).toBeNull();
    page.unmount();

    open({}, false);
    await screen.findByText(S.cardNow);
    expect(screen.queryByRole("button", { name: S.watchLive })).toBeNull();
  });

  it("plays in the picture's place without asking for pictures, until Stop", async () => {
    const { polls } = await playing();
    const first = src();
    await videos[0]!.frame("other");
    await waitFor(() => expect(src()).not.toEqual(first));
    expect(screen.queryByText(S.cardNow)).toBeNull();
    const before = polls();
    await tick();
    await tick();
    expect(polls()).toBe(before);

    await tap(S.stopLive);
    expect(videos[0]!.aborted).toBe(true);
    await waitFor(() => expect(polls()).toBeGreaterThan(before));
    expect(await screen.findByText(S.cardNow)).toBeInTheDocument();
    expect(screen.queryByText(S.live)).toBeNull();
    expect(button(S.watchLive)).toBeInTheDocument();
    expect(videos).toHaveLength(1);
  });

  it("lets the camera go when the page is left", async () => {
    const { page } = await playing();
    page.unmount();
    expect(videos[0]!.aborted).toBe(true);
    // Every picture's memory is given back.
    await tick();
    expect(vi.mocked(URL.revokeObjectURL).mock.calls.length).toBe(n);
  });

  it("pauses while the page is hidden and goes on by itself", async () => {
    const { polls } = await playing();
    setHidden(true);
    expect(videos[0]!.aborted).toBe(true);
    const before = polls();
    await tick(60_000);
    expect(videos).toHaveLength(1);
    expect(polls()).toBe(before);
    setHidden(false);
    await waitFor(() => expect(videos).toHaveLength(2));
    // Not called live until it is.
    expect(screen.queryByText(S.live)).toBeNull();
    expect(screen.getByText(S.connecting)).toBeInTheDocument();
    await videos[1]!.frame();
    expect(await screen.findByText(S.live)).toBeInTheDocument();
  });

  it("lets go while the connection is being changed: some cameras serve only one viewer", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api({
      [`GET ${BASE}/camera/timelapse`]: { on: false, count: 0, bytes: 0, stopped: null, hours: [], lights: [] },
      [`GET /api/equipment/${EQUIPMENT_ID}`]: { ...camera(), month_cost_minor: null, month_kwh: null, readings: [] },
      "GET /api/locations": [ROOM],
      "GET /api/settings": settingsFixture(),
      "GET /api/racks": [],
      "GET /api/systems": [],
      "GET /api/vessels": [],
      "GET /api/plants": [],
      "GET /api/areas": [],
    });
    renderAt(<Equipment />, { path: "/equipment/:id", url: `/equipment/${EQUIPMENT_ID}` });
    await screen.findByRole("button", { name: S.watchLive });
    await tap(S.watchLive);
    await waitFor(() => expect(videos).toHaveLength(1));
    await videos[0]!.frame();
    await screen.findByText(S.live);

    await act(async () => void fireEvent.click(screen.getByText(S.liveRow)));
    expect(videos[0]!.aborted).toBe(true);
    await tick(20_000);
    expect(videos).toHaveLength(1);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(videos).toHaveLength(2));
  });

  it("goes on once Rhizel can be reached again", async () => {
    await playing();
    act(() => reportUnreachable());
    expect(videos[0]!.aborted).toBe(true);
    expect(screen.getByText(S.offline)).toBeInTheDocument();
    act(() => reportReachable());
    await waitFor(() => expect(videos).toHaveLength(2));
  });

  it("isn't the camera's fault when Rhizel can't be reached", async () => {
    open();
    await screen.findByText(S.every(5));
    refuse = () => Promise.reject(new TypeError("Failed to fetch"));
    await tap(S.watchLive);
    await waitFor(() => expect(onlineManager.isOnline()).toBe(false));
    expect(screen.queryByText(S.noLive)).toBeNull();
    refuse = null;
    act(() => reportReachable());
    await waitFor(() => expect(videos).toHaveLength(1));
  });

  it("says when there is none; pictures go on, and it is tried again only when asked", async () => {
    const { polls } = open();
    await screen.findByText(S.every(5));
    let asked = 0;
    refuse = () => {
      asked++;
      return failed("login_refused");
    };
    await tap(S.watchLive);
    expect(await screen.findByText(S.noLive)).toBeInTheDocument();
    expect(screen.getByText(S.noLive).parentElement).toHaveTextContent(`${S.noLive} ${S.stillWorks}`);
    const before = polls();
    await tick();
    expect(polls()).toBeGreaterThan(before);
    await tick(60_000);
    expect(asked).toBe(1);

    refuse = null;
    await tap(strings.actions.tryAgain);
    await waitFor(() => expect(videos).toHaveLength(1));
    await videos[0]!.frame();
    expect(await screen.findByText(S.live)).toBeInTheDocument();
  });

  it("says when too many are watching", async () => {
    open();
    await screen.findByText(S.every(5));
    refuse = () =>
      new Response(JSON.stringify({ error: { code: "busy", message: CAMERA_MESSAGES.liveFull } }), { status: 503 });
    await tap(S.watchLive);
    expect(await screen.findByText(`${CAMERA_MESSAGES.liveFull}.`)).toBeInTheDocument();
  });

  it("starts again by itself after a break, but not when it breaks at once", async () => {
    await playing();
    await tick(11_000);
    await videos[0]!.end();
    await tick(1100);
    await waitFor(() => expect(videos).toHaveLength(2));
    await videos[1]!.frame();
    await videos[1]!.end();
    expect(await screen.findByText(S.noLive)).toBeInTheDocument();
    await tick(10_000);
    expect(videos).toHaveLength(2);
  });

  it("goes on by itself after a restart behind a proxy", async () => {
    await playing();
    await tick(11_000);
    let asked = 0;
    refuse = () => {
      asked++;
      return new Response("<h1>Bad gateway</h1>", { status: 502 });
    };
    await videos[0]!.end();
    await tick(1100);
    await tick(5100);
    expect(asked).toBe(2);
    expect(screen.queryByText(S.noLive)).toBeNull();
    refuse = null;
    await tick(5100);
    await waitFor(() => expect(videos).toHaveLength(2));
    await videos[1]!.frame();
    expect(await screen.findByText(S.live)).toBeInTheDocument();
  });

  it("tries once more when the connection breaks early", async () => {
    await playing();
    await videos[0]!.breakOff();
    await tick(1100);
    await waitFor(() => expect(videos).toHaveLength(2));
    expect(screen.queryByText(S.noLive)).toBeNull();
    await videos[1]!.frame();
    await videos[1]!.breakOff();
    expect(await screen.findByText(S.noLive)).toBeInTheDocument();
  });

  it("doesn't call a frozen picture live", async () => {
    await playing();
    await tick(16_000);
    expect(videos[0]!.aborted).toBe(true);
    expect(screen.queryByText(S.live)).toBeNull();
  });

  it("plays in the large view over the same connection", async () => {
    await playing();
    await tap(S.open(NAME));
    const full = screen.getByRole("dialog", { name: NAME });
    expect(within(full).getByText(S.live)).toBeInTheDocument();
    const before = within(full).getByAltText(S.pictureAlt(NAME)).getAttribute("src");
    await videos[0]!.frame("next");
    await waitFor(() => expect(within(full).getByAltText(S.pictureAlt(NAME)).getAttribute("src")).not.toBe(before));
    expect(videos).toHaveLength(1);
    await act(async () => void fireEvent.click(within(full).getByRole("button", { name: strings.actions.close })));
    expect(videos[0]!.aborted).toBe(false);
    expect(screen.getByText(S.live)).toBeInTheDocument();
  });

  it("saves a picture taken at the tap, and says when there is none", async () => {
    let answer: unknown = live("f1", { state: "unreachable", message: "Can't reach it" });
    const { calls } = await playing({
      [`POST ${BASE}/camera/try`]: () => answer,
      [`POST ${BASE}/camera/save`]: {},
    });
    await tap(S.savePicture);
    expect(await screen.findByText("Can't reach it.")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
    // The video goes on whatever the picture address says.
    expect(screen.getByText(S.live)).toBeInTheDocument();

    answer = live("f9");
    await tap(S.savePicture);
    const sheet = await screen.findByRole("dialog", { name: S.savePicture });
    await act(async () => void fireEvent.click(within(sheet).getByRole("button", { name: S.save })));
    expect(paths(calls, `${BASE}/camera/save`)[0]!.body).toMatchObject({ frame: "f9" });
    expect(videos[0]!.aborted).toBe(false);
  });
});

describe("The video's parts", () => {
  it("are put together from any chunks", async () => {
    const all = bytes(`--b\r\n${part("one\r\n\r\n--b\r\n")}${part("two")}${part("x".repeat(3000))}`);
    for (const size of [1, 7, 100, all.length]) {
      const got: Blob[] = [];
      const parser = new VideoParser((b) => got.push(b));
      for (let i = 0; i < all.length; i += size) parser.push(all.slice(i, i + size));
      expect(got.map((b) => b.size)).toEqual([12, 3, 3000]);
    }
  });

  it.each([
    "<!doctype html>".repeat(100),
    "--b\r\nContent-Type: image/jpeg\r\n\r\nx",
    "--b\r\nContent-Length: 99999999\r\n\r\n",
  ])("are refused when they aren't a video's", (text) => {
    expect(() => new VideoParser(() => {}).push(bytes(text))).toThrow();
  });
});

describe("The live video address", () => {
  const field = () => screen.getByLabelText(S.liveAddress);
  const type = async (text: string) => {
    await userEvent.clear(field());
    if (text) await userEvent.type(field(), text);
  };
  const openSheet = (saved = {}, put: unknown = camera()) => {
    const calls = api({ [`PUT ${BASE}/camera`]: put });
    renderAt(
      <ConnectSheet
        open
        id={EQUIPMENT_ID}
        name={NAME}
        saved={{ url: URL_A, live_url: null, login_kind: "token", state: "ok", ...saved }}
        onClose={() => {}}
      />,
      { path: "/", url: "/" },
    );
    return calls;
  };
  const sent = (calls: ReturnType<typeof api>) => calls.find((c) => c.method === "PUT")?.body;

  it("is saved after a good test of its own, without testing the unchanged picture again", async () => {
    const calls = openSheet();
    expect(button(S.testLive)).toBeDisabled();
    await type(LIVE);
    expect(button(S.save)).toBeDisabled();
    await userEvent.click(button(S.testLive));
    expect(await screen.findByAltText(S.testLiveAlt)).toBeInTheDocument();
    expect(paths(calls, "/api/cameras/test-live")[0]!.body).toEqual({
      equipment_id: EQUIPMENT_ID,
      url: URL_A,
      login: { kind: "keep" },
      live_url: LIVE,
    });
    expect(button(S.save)).toBeEnabled();

    await type(`${LIVE}2`);
    expect(button(S.save)).toBeDisabled();
    expect(screen.getByText(S.testLiveAgain)).toBeInTheDocument();
    await userEvent.click(button(S.testLive));
    await waitFor(() => expect(button(S.save)).toBeEnabled());
    await userEvent.click(button(S.save));
    await waitFor(() => expect(sent(calls)).toEqual({ url: URL_A, login: { kind: "keep" }, live_url: `${LIVE}2` }));
  });

  it("is cleared without a test", async () => {
    const calls = openSheet({ live_url: LIVE });
    expect(button(S.save)).toBeDisabled();
    await type("");
    await userEvent.click(button(S.save));
    await waitFor(() => expect(sent(calls)).toMatchObject({ live_url: null }));
  });

  it("is left alone when only the picture address changes", async () => {
    const calls = openSheet({ live_url: LIVE });
    await userEvent.type(screen.getByLabelText(S.address), "?size=2");
    await userEvent.click(button(S.test));
    await waitFor(() => expect(button(S.save)).toBeEnabled());
    await userEvent.click(button(S.save));
    await waitFor(() => expect(sent(calls)).toEqual({ url: `${URL_A}?size=2`, login: { kind: "keep" } }));
  });

  it("says an RTSP address can't be played", async () => {
    openSheet();
    await type("rtsp://192.168.1.40:554/stream1");
    expect(screen.getByText(CAMERA_MESSAGES.rtspTitle)).toBeInTheDocument();
    expect(screen.getByText(CAMERA_MESSAGES.rtspText)).toBeInTheDocument();
    expect(button(S.testLive)).toBeDisabled();
    expect(button(S.save)).toBeDisabled();
  });

  it("says why its test failed", async () => {
    openSheet();
    test = () => failed("not_a_video");
    await type(LIVE);
    await userEvent.click(button(S.testLive));
    expect(await screen.findByRole("alert")).toHaveTextContent(CAMERA_ERROR_MESSAGES.not_a_video);
    expect(button(S.save)).toBeDisabled();
  });

  it("is named when a save fails because of it", async () => {
    openSheet({ live_url: LIVE });
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) =>
      init?.method === "PUT" ? failed("live_login_host", { live: true }) : real(input, init),
    );
    await userEvent.type(screen.getByLabelText(S.address), "?size=2");
    await userEvent.click(button(S.test));
    await waitFor(() => expect(button(S.save)).toBeEnabled());
    await userEvent.click(button(S.save));
    expect(await screen.findByRole("alert")).toHaveTextContent(S.aboutLive(CAMERA_ERROR_MESSAGES.live_login_host));
  });

  it("can be given when a camera is added", async () => {
    const calls = api({
      "GET /api/locations": [ROOM],
      "GET /api/systems": [],
      "GET /api/vessels": [],
      "GET /api/plants": [],
      "GET /api/areas": [],
      "GET /api/batches": [],
      "GET /api/racks": [],
      "POST /api/cameras": camera(),
    });
    renderAt(<CameraSheet open locationId={ROOM.id} roomName={ROOM.name} onClose={() => {}} />, {
      path: "/",
      url: "/",
    });
    await userEvent.type(screen.getByLabelText(S.name), NAME);
    await userEvent.type(screen.getByLabelText(S.address), URL_A);
    await userEvent.click(button(S.test));
    await waitFor(() => expect(button(S.save)).toBeEnabled());
    await type(LIVE);
    expect(button(S.save)).toBeDisabled();
    await userEvent.click(button(S.testLive));
    await waitFor(() => expect(button(S.save)).toBeEnabled());
    await userEvent.click(button(S.save));
    await waitFor(() =>
      expect(paths(calls, "/api/cameras")[0]?.body).toMatchObject({
        connection: { url: URL_A, login: { kind: "none" }, live_url: LIVE },
      }),
    );
  });
});

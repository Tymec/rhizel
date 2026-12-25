import { CAMERA_ERROR_MESSAGES, CAMERA_ERRORS, CAMERA_MESSAGES } from "@rhizel/shared";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useChangeEquipment } from "../src/api/gearQueries";
import { CameraCard } from "../src/components/cameras/CameraCard";
import { CameraSheet, ConnectSheet } from "../src/components/cameras/CameraSheet";
import { RoomCameras, ThingCameras } from "../src/components/cameras/ThingCameras";
import { EquipmentSheet } from "../src/components/gear/EquipmentSheet";
import { reportUnreachable } from "../src/offline/online";
import { Equipment } from "../src/pages/Equipment";
import { strings } from "../src/strings";
import { EQUIPMENT_ID, equipment, photos, ROOM, settingsFixture, VESSEL_ID } from "./fixtures";
import { setWide } from "./media";
import { mockApi, renderAt } from "./render";

const S = strings.cameras;
const BASE = `/api/equipment/${EQUIPMENT_ID}`;
const URL_A = "http://192.168.1.40/capture";

/** Whether the card is on screen, as the observer says. */
let observers: ((on: boolean) => void)[] = [];
let onScreen = true;
function scroll(on: boolean) {
  onScreen = on;
  act(() => {
    for (const tell of observers) tell(on);
  });
}
const setHidden = (hidden: boolean) => {
  Object.defineProperty(document, "visibilityState", { configurable: true, value: hidden ? "hidden" : "visible" });
  act(() => void document.dispatchEvent(new Event("visibilitychange")));
};

beforeEach(() => {
  observers = [];
  onScreen = true;
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(private cb: (e: { isIntersecting: boolean }[]) => void) {}
      observe() {
        const tell = (on: boolean) => this.cb([{ isIntersecting: on }]);
        observers.push(tell);
        tell(onScreen);
      }
      disconnect() {}
    },
  );
  let n = 0;
  URL.createObjectURL = vi.fn(() => `blob:${++n}`);
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  setWide(false);
  setHidden(false);
  vi.unstubAllGlobals();
});

type Answer = { status: number; body?: unknown };
const jpeg = () => new Response("jpeg", { status: 200, headers: { "content-type": "image/jpeg" } });
const failed = (reason: string): Answer => ({
  status: 422,
  body: { error: { code: "camera_failed", message: "no picture", issues: { reason } } },
});

/** mockApi, plus the picture endpoints, which answer bytes or an error with a reason. */
function api(routes: Record<string, unknown>, test: () => Answer | null = () => null) {
  const calls = mockApi(routes);
  const json = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
    const { pathname } = new URL(input, "http://localhost");
    if (pathname.includes("/frame/")) return jpeg();
    if (pathname === "/api/cameras/test") {
      calls.push({ method: "POST", path: pathname, body: JSON.parse(init.body as string) });
      const answer = test();
      if (!answer) return jpeg();
      return new Response(JSON.stringify(answer.body), {
        status: answer.status,
        headers: { "content-type": "application/json" },
      });
    }
    return json(input, init);
  });
  return calls;
}

const info = (state = "ok") => ({
  state,
  error: null,
  last_picture_at: "2026-12-20T14:02:00Z",
  show_every_s: 5,
  save_pictures: true,
  timelapse: false,
  timelapse_every_min: 60,
  keep_days: 90,
  then_daily: true,
  in_backups: false,
});
const camera = (over: Record<string, unknown> = {}) =>
  equipment({ kind: "camera", name: "Shelf camera", watts: null, hours_per_day: null, camera: info(), ...over });
const frame = (id = "f1") => ({ id, at: "2026-12-20T14:02:05Z", current: true, url: `${BASE}/camera/frame/${id}` });
const live = (over: Record<string, unknown> = {}) => ({
  state: "ok",
  error: null,
  message: null,
  frame: frame(),
  retry_at: null,
  ...over,
});
const seen = [{ type: "vessel", id: VESSEL_ID, name: "Basil tray" }];
const detail = (over: Record<string, unknown> = {}) => ({
  ...info(),
  url: URL_A,
  login_kind: "none",
  timelapse_link: null,
  live_url: null,
  sees: seen,
  ...over,
});
const room = {
  "GET /api/locations": [ROOM],
  "GET /api/systems": [],
  "GET /api/vessels": [],
  "GET /api/plants": [],
  "GET /api/areas": [],
  "GET /api/batches": [],
  "GET /api/racks": [],
};

const paths = (calls: ReturnType<typeof api>, path: string) => calls.filter((c) => c.path === path);
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const type = async (label: string, text: string) => {
  const field = screen.getByLabelText(label);
  await userEvent.clear(field);
  await userEvent.type(field, text);
};

describe("Adding a camera", () => {
  const open = (test?: () => Answer | null) => {
    const calls = api({ ...room, "POST /api/cameras": camera() }, test);
    renderAt(<CameraSheet open locationId={ROOM.id} roomName={ROOM.name} onClose={() => {}} />, {
      path: "/",
      url: "/",
    });
    return calls;
  };

  it("saves only after a good test of exactly this address and login", async () => {
    const calls = open();
    await type(S.name, "Shelf camera");
    await type(S.address, URL_A);
    expect(button(S.save)).toBeDisabled();
    await userEvent.click(button(S.test));
    expect(await screen.findByAltText(S.testAlt)).toBeInTheDocument();
    expect(button(S.save)).toBeEnabled();

    await type(S.address, `${URL_A}2`);
    expect(button(S.save)).toBeDisabled();
    expect(screen.getByText(S.testAgain)).toBeInTheDocument();
    await userEvent.click(button(S.test));
    await waitFor(() => expect(button(S.save)).toBeEnabled());

    await userEvent.click(button(S.loginToken));
    expect(button(S.save)).toBeDisabled();
    await type(S.token, "abc");
    await userEvent.click(button(S.test));
    await waitFor(() => expect(button(S.save)).toBeEnabled());
    await userEvent.click(button(S.save));
    await waitFor(() => expect(paths(calls, "/api/cameras")).toHaveLength(1));
    expect(paths(calls, "/api/cameras")[0]!.body).toMatchObject({
      location_id: ROOM.id,
      name: "Shelf camera",
      connection: { url: `${URL_A}2`, login: { kind: "token", token: "abc" } },
    });
  });

  it("opens from Add equipment when the kind is Camera", async () => {
    api(room);
    renderAt(<EquipmentSheet open locationId={ROOM.id} roomName={ROOM.name} onClose={() => {}} />, {
      path: "/",
      url: "/",
    });
    await userEvent.selectOptions(screen.getByLabelText(strings.gear.equipment.kind), "camera");
    expect(screen.getByRole("dialog", { name: S.addTitle })).toBeInTheDocument();
  });

  it.each(CAMERA_ERRORS)("says why there is no picture: %s", async (reason) => {
    open(() => failed(reason));
    await type(S.address, URL_A);
    await userEvent.click(button(S.test));
    expect(await screen.findByRole("alert")).toHaveTextContent(CAMERA_ERROR_MESSAGES[reason]);
    expect(button(S.save)).toBeDisabled();
  });

  it("suggests the IP address for a .local name that doesn't answer", async () => {
    open(() => failed("unreachable"));
    await type(S.address, "http://camera.local/capture");
    await userEvent.click(button(S.test));
    expect(await screen.findByRole("alert")).toHaveTextContent(S.localHint);
  });

  it.each([
    [S.loginPassword, S.username, "a:b", CAMERA_MESSAGES.badUsername],
    [S.loginToken, S.token, "a b", CAMERA_MESSAGES.badToken],
  ])("says why a typed login can't be tested: %s", async (kind, label, typed, message) => {
    open();
    await type(S.address, URL_A);
    await userEvent.click(button(kind));
    expect(screen.queryByText(message)).toBeNull();
    await type(label, typed);
    expect(screen.getByText(message)).toBeInTheDocument();
    expect(screen.getByLabelText(label)).toHaveAttribute("aria-invalid", "true");
    expect(button(S.test)).toBeDisabled();
  });

  it("shows example addresses", async () => {
    open();
    await userEvent.click(button(S.help));
    await userEvent.click(button(new RegExp(`^${S.esp32}`)));
    expect(screen.getByText("192.168.1.40").tagName).toBe("MARK");
  });
});

describe("Cameras found on the network", () => {
  const TENT = { name: "Tent camera", url: "http://192.168.1.60:1984/api/frame.jpeg?src=tent" };
  const open = (answer: unknown) => {
    const calls = api({ ...room, "GET /api/cameras/found": answer, "POST /api/cameras": camera() });
    renderAt(<CameraSheet open locationId={ROOM.id} roomName={ROOM.name} onClose={() => {}} />, {
      path: "/",
      url: "/",
    });
    return calls;
  };
  const answered = (calls: ReturnType<typeof api>) =>
    waitFor(() => expect(paths(calls, "/api/cameras/found")).toHaveLength(1));

  it("lists them, and Add fills in the name and address", async () => {
    const calls = open({ cameras: [TENT] });
    expect(await screen.findByText(S.foundTitle)).toBeInTheDocument();
    expect(screen.getByText("192.168.1.60")).toBeInTheDocument();
    expect(screen.getByText(S.typeIt)).toBeInTheDocument();
    await userEvent.click(button(S.foundAddName(TENT.name)));

    expect(screen.queryByText(S.foundTitle)).toBeNull();
    expect(screen.getByText(S.foundSub(TENT.name))).toBeInTheDocument();
    expect(screen.getByLabelText(S.name)).toHaveValue(TENT.name);
    expect(screen.getByLabelText(S.address)).toHaveValue(TENT.url);
    expect(screen.getByText(S.sentByCamera)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: S.help })).toBeNull();
    // Nothing is asked of the camera until Test picture.
    expect(paths(calls, "/api/cameras/test")).toHaveLength(0);
    await userEvent.click(button(S.test));
    await waitFor(() => expect(button(S.save)).toBeEnabled());
    expect(paths(calls, "/api/cameras/test")[0]!.body).toEqual({ url: TENT.url, login: { kind: "none" } });

    await type(S.address, "http://192.168.1.61/a.jpg");
    expect(screen.queryByText(S.sentByCamera)).toBeNull();
    expect(screen.queryByText(S.foundSub(TENT.name))).toBeNull();
  });

  it("keeps a name the grower typed before Add", async () => {
    open({ cameras: [TENT] });
    await screen.findByText(S.foundTitle);
    await type(S.name, "My cam");
    await userEvent.click(button(S.foundAddName(TENT.name)));
    expect(screen.getByLabelText(S.name)).toHaveValue("My cam");
    expect(screen.getByLabelText(S.address)).toHaveValue(TENT.url);
  });

  it.each([
    ["nothing was found", { cameras: [] }],
    ["the request fails", undefined],
  ])("is the form as before when %s", async (_name, answer) => {
    const calls = api(answer ? { ...room, "GET /api/cameras/found": answer } : room);
    renderAt(<CameraSheet open locationId={ROOM.id} roomName={ROOM.name} onClose={() => {}} />, {
      path: "/",
      url: "/",
    });
    await answered(calls);
    expect(screen.getByLabelText(S.name)).toBeInTheDocument();
    expect(screen.queryByText(S.foundTitle)).toBeNull();
    expect(screen.queryByText(S.typeIt)).toBeNull();
  });

  it("doesn't put a late list in above a form the grower has started on", async () => {
    let send: (v: unknown) => void = () => {};
    const calls = open(
      () =>
        new Promise((resolve) => {
          send = resolve;
        }),
    );
    await answered(calls);
    await type(S.name, "Shelf");
    await act(async () => send({ cameras: [TENT] }));
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(screen.queryByText(S.foundTitle)).toBeNull();
    expect(screen.getByLabelText(S.name)).toHaveValue("Shelf");
  });
});

describe("Changing a camera's connection", () => {
  it("keeps the saved login on the same address only", async () => {
    const calls = api({ [`PUT ${BASE}/camera`]: camera() });
    renderAt(
      <ConnectSheet
        open
        id={EQUIPMENT_ID}
        name="Shelf camera"
        saved={{ url: URL_A, live_url: null, login_kind: "token", state: "ok" }}
        onClose={() => {}}
      />,
      { path: "/", url: "/" },
    );
    expect(screen.getByText(S.loginKept)).toBeInTheDocument();
    expect(screen.queryByLabelText(S.token)).toBeNull();
    await type(S.address, "http://192.168.1.41/capture");
    expect(screen.getByLabelText(S.token)).toBeInTheDocument();
    await type(S.address, `${URL_A}?size=2`);
    expect(screen.queryByLabelText(S.token)).toBeNull();
    await userEvent.click(button(S.test));
    await waitFor(() => expect(button(S.save)).toBeEnabled());
    expect(paths(calls, "/api/cameras/test")[0]!.body).toMatchObject({
      equipment_id: EQUIPMENT_ID,
      login: { kind: "keep" },
    });
    await userEvent.click(button(S.replace));
    expect(screen.getByLabelText(S.token)).toHaveValue("");
    expect(button(S.save)).toBeDisabled();
  });
});

const card = (routes: Record<string, unknown> = {}, over: Record<string, unknown> = {}) => {
  const calls = api({ [`GET ${BASE}/camera`]: detail(), [`GET ${BASE}/camera/live`]: live(), ...routes });
  renderAt(<CameraCard camera={camera(over) as never} heading={S.one} target={{ type: "vessel", id: VESSEL_ID }} />, {
    path: "/",
    url: "/",
  });
  return calls;
};
/** Any equipment change, such as another choice of what it looks at. */
function Change() {
  const change = useChangeEquipment(async () => null);
  return (
    <button type="button" onClick={() => change.mutate(undefined)}>
      change
    </button>
  );
}
const tick = () => act(() => vi.advanceTimersByTimeAsync(5100));

describe("The camera card", () => {
  it("asks every 5 s only while on screen, shown and online", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const calls = card();
    const asked = () => paths(calls, `${BASE}/camera/live`).length;
    expect(await screen.findByAltText(S.pictureAlt("Shelf camera"))).toBeInTheDocument();
    let before = asked();
    await tick();
    expect(asked()).toBeGreaterThan(before);

    for (const [stop, start] of [
      [() => scroll(false), () => scroll(true)],
      [() => setHidden(true), () => setHidden(false)],
    ] as const) {
      stop();
      before = asked();
      await tick();
      await tick();
      expect(asked()).toBe(before);
      start();
      await tick();
      expect(asked()).toBeGreaterThan(before);
    }

    act(() => reportUnreachable());
    before = asked();
    await tick();
    expect(asked()).toBe(before);
    expect(screen.getByText(S.offline)).toBeInTheDocument();
  });

  it.each([
    ["waiting", S.waiting, null],
    ["unreachable", S.cantReach("Shelf camera"), S.tryNow],
    ["not_a_picture", S.notPicture("Shelf camera"), S.tryNow],
    ["login_refused", S.refused, S.enterLogin],
    ["login_missing", S.missing, S.enterLogin],
  ])("says so when it is %s", async (state, title, action) => {
    card({ [`GET ${BASE}/camera/live`]: live({ state, frame: state === "waiting" ? null : frame() }) });
    expect(await screen.findByText(title)).toBeInTheDocument();
    expect(screen.queryByText(S.every(5))).toBeNull();
    expect(screen.queryByRole("button", { name: S.open("Shelf camera") })).toBeNull();
    if (action) expect(button(action)).toBeInTheDocument();
    else expect(screen.queryByRole("button", { name: S.tryNow })).toBeNull();
  });

  it("says so when Rhizel gives no answer about it", async () => {
    // No such route: a 404, as any failed request.
    card({ [`GET ${BASE}/camera/live`]: undefined });
    expect(await screen.findByText(S.failed)).toBeInTheDocument();
    expect(screen.queryByText(S.waiting)).toBeNull();
    expect(screen.queryByText(S.every(5))).toBeNull();
  });

  it("offers the login when the camera starts asking for one", async () => {
    card({ [`GET ${BASE}/camera/live`]: live({ state: "not_a_picture", error: "login_needed" }) });
    expect(await screen.findByRole("button", { name: S.enterLogin })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: S.tryNow })).toBeNull();
  });

  it("reads what it sees again after an equipment change", async () => {
    const calls = api({ [`GET ${BASE}/camera`]: detail(), [`GET ${BASE}/camera/live`]: live() });
    renderAt(
      <>
        <CameraCard camera={camera() as never} />
        <Change />
      </>,
      { path: "/", url: "/" },
    );
    await screen.findByAltText(S.pictureAlt("Shelf camera"));
    const before = paths(calls, `${BASE}/camera`).length;
    await userEvent.click(button("change"));
    await waitFor(() => expect(paths(calls, `${BASE}/camera`).length).toBeGreaterThan(before));
  });

  it("says how often only while pictures come", async () => {
    card();
    expect(await screen.findByRole("button", { name: S.open("Shelf camera") })).toBeInTheDocument();
    expect(screen.getByText(S.every(5))).toBeInTheDocument();
    act(() => reportUnreachable());
    expect(screen.queryByText(S.every(5))).toBeNull();
    expect(screen.queryByRole("button", { name: S.open("Shelf camera") })).toBeNull();
  });

  it("shows when an older picture was taken instead of Now", async () => {
    const old = { ...frame(), current: false };
    card({ [`GET ${BASE}/camera/live`]: live({ frame: old }) });
    const open = await screen.findByRole("button", { name: S.open("Shelf camera") });
    expect(screen.getByText(S.cardThen(old.at))).toBeInTheDocument();
    expect(screen.getByText(S.checked(5))).toBeInTheDocument();
    expect(screen.queryByText(S.cardNow)).toBeNull();
    await userEvent.click(open);
    const full = screen.getByRole("dialog", { name: "Shelf camera" });
    expect(within(full).getByText(S.time(old.at))).toBeInTheDocument();
    expect(within(full).getByText(new RegExp(S.checked(5)))).toBeInTheDocument();
  });

  it("says in the full picture when Rhizel gives no answer", async () => {
    card();
    const open = await screen.findByRole("button", { name: S.open("Shelf camera") });
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) =>
      input.endsWith("/camera/live") ? new Response("{}", { status: 500 }) : real(input, init),
    );
    await userEvent.click(open);
    const full = screen.getByRole("dialog", { name: "Shelf camera" });
    expect(await within(full).findByText(S.failed)).toBeInTheDocument();
    expect(within(full).queryByText(new RegExp(S.every(5)))).toBeNull();
  });

  it("says in the full picture that it is trying again", async () => {
    card();
    const open = await screen.findByRole("button", { name: S.open("Shelf camera") });
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) =>
      input.endsWith("/camera/live")
        ? new Response(JSON.stringify(live({ state: "unreachable" })), { status: 200 })
        : real(input, init),
    );
    await userEvent.click(open);
    const full = screen.getByRole("dialog", { name: "Shelf camera" });
    expect(await within(full).findByText(new RegExp(S.retrying))).toBeInTheDocument();
    expect(within(full).queryByText(new RegExp(S.every(5)))).toBeNull();
  });

  it("saves the picture on screen at the tap, with Undo", async () => {
    const calls = card({ [`POST ${BASE}/camera/save`]: photos(1)[0] });
    await userEvent.click(await screen.findByRole("button", { name: S.savePicture }));
    const sheet = screen.getByRole("dialog", { name: S.savePicture });
    expect(within(sheet).getByRole("button", { name: "Basil tray" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(within(sheet).getByRole("button", { name: S.save }));
    expect(await screen.findByText(S.saved)).toBeInTheDocument();
    expect(paths(calls, `${BASE}/camera/save`)[0]!.body).toEqual({
      frame: "f1",
      target: { type: "vessel", id: VESSEL_ID },
    });
    expect(button(strings.actions.undo)).toBeInTheDocument();
  });

  /** The held picture is gone at save; `try` answers as given. */
  const goneThen = async (answer: () => Response) => {
    card();
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) =>
      input.endsWith("/camera/save")
        ? new Response(JSON.stringify({ error: { code: "picture_gone", message: "gone" } }), {
            status: 410,
            headers: { "content-type": "application/json" },
          })
        : input.endsWith("/camera/try")
          ? answer()
          : real(input, init),
    );
    await userEvent.click(await screen.findByRole("button", { name: S.savePicture }));
    const sheet = screen.getByRole("dialog", { name: S.savePicture });
    await userEvent.click(within(sheet).getByRole("button", { name: S.save }));
    expect(await within(sheet).findByText(S.gone)).toBeInTheDocument();
    await userEvent.click(within(sheet).getByRole("button", { name: S.newest }));
    return sheet;
  };

  it("says when the picture is gone and offers the newest", async () => {
    const sheet = await goneThen(() => new Response(JSON.stringify(live({ frame: frame("f2") })), { status: 200 }));
    await waitFor(() => expect(within(sheet).queryByText(S.gone)).toBeNull());
    expect(within(sheet).getByRole("button", { name: S.save })).toBeEnabled();
  });

  it.each([
    [
      "no picture",
      200,
      live({ state: "unreachable", frame: null, message: "Nothing answered at that address" }),
      "Nothing answered at that address.",
    ],
    ["an error", 409, { error: { code: "conflict", message: "That camera isn't in use" } }, "That camera isn't in use"],
  ])("says why there is no newer picture: %s", async (_, status, body, said) => {
    const sheet = await goneThen(
      () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }),
    );
    expect(await within(sheet).findByText(new RegExp(said))).toBeInTheDocument();
  });
});

describe("A thing's cameras", () => {
  it("has one heading for two, and a Save in each card's line", async () => {
    const ids = ["1", "2"].map((n) => EQUIPMENT_ID.slice(0, -1) + n);
    const routes: Record<string, unknown> = {
      "GET /api/equipment": ids.map((id, i) => camera({ id, name: `Camera ${i + 1}` })),
    };
    for (const id of ids) {
      routes[`GET /api/equipment/${id}/camera`] = detail();
      routes[`GET /api/equipment/${id}/camera/live`] = live({
        frame: { ...frame(), url: `/api/equipment/${id}/camera/frame/f1` },
      });
    }
    api(routes);
    renderAt(<ThingCameras type="vessel" id={VESSEL_ID} />, { path: "/", url: "/" });
    await waitFor(() => expect(screen.getAllByRole("button", { name: S.savePicture })).toHaveLength(2));
    expect(screen.getAllByRole("heading")).toHaveLength(1);
    expect(screen.getByRole("heading", { name: S.many })).toBeInTheDocument();
    for (const name of ["Camera 1", "Camera 2"])
      expect(
        within(screen.getByRole("region", { name })).getByRole("button", { name: S.savePicture }),
      ).toBeInTheDocument();
  });
});

describe("The room's cameras", () => {
  it("folds the second and later of three, without asking for their pictures", async () => {
    const ids = ["1", "2", "3"].map((n) => EQUIPMENT_ID.slice(0, -1) + n);
    const routes: Record<string, unknown> = {
      "GET /api/equipment": ids.map((id, i) => camera({ id, name: `Camera ${i + 1}` })),
    };
    for (const id of ids) {
      routes[`GET /api/equipment/${id}/camera`] = detail();
      routes[`GET /api/equipment/${id}/camera/live`] = live({ frame: null, state: "waiting" });
    }
    const calls = api(routes);
    renderAt(<RoomCameras locationId={ROOM.id} />, { path: "/", url: "/" });
    await waitFor(() => expect(paths(calls, `/api/equipment/${ids[0]}/camera/live`)).not.toHaveLength(0));
    expect(paths(calls, `/api/equipment/${ids[1]}/camera/live`)).toHaveLength(0);
    await userEvent.click(button(S.more(2)));
    await waitFor(() => expect(paths(calls, `/api/equipment/${ids[2]}/camera/live`)).not.toHaveLength(0));
  });
});

describe("A camera's own page", () => {
  it("shows what it sees and its connection, and never the login", async () => {
    api({
      ...room,
      [`GET ${BASE}`]: {
        ...camera(),
        month_cost_minor: null,
        month_kwh: null,
        readings: [],
      },
      [`GET ${BASE}/camera`]: detail({ login_kind: "password" }),
      [`GET ${BASE}/camera/live`]: live(),
      [`GET ${BASE}/photos`]: [],
      "GET /api/equipment": [],
      "GET /api/settings": settingsFixture(),
    });
    renderAt(<Equipment />, { path: "/equipment/:id", url: `/equipment/${EQUIPMENT_ID}` });
    expect(await screen.findByRole("heading", { name: "Shelf camera" })).toBeInTheDocument();
    const connection = screen.getByRole("region", { name: S.connection });
    expect(await within(connection).findByText(URL_A)).toBeInTheDocument();
    expect(within(connection).getByText(S.loginSaved)).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: S.seesTitle })).getByText("Basil tray")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: strings.gear.page.now })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: strings.actions.edit }));
    expect(screen.getByLabelText(strings.gear.equipment.kind)).toBeDisabled();
  });

  it("opens the new login's form when Enter login led there", async () => {
    api({
      ...room,
      [`GET ${BASE}`]: { ...camera(), month_cost_minor: null, month_kwh: null, readings: [] },
      [`GET ${BASE}/camera`]: detail({ login_kind: "token", state: "login_refused" }),
      [`GET ${BASE}/camera/live`]: live({ state: "login_refused", frame: null }),
      [`GET ${BASE}/photos`]: [],
      "GET /api/equipment": [],
      "GET /api/settings": settingsFixture(),
    });
    renderAt(<Equipment />, { path: "/equipment/:id", url: `/equipment/${EQUIPMENT_ID}`, state: { login: true } });
    const sheet = await screen.findByRole("dialog", { name: S.replaceTitle });
    expect(within(sheet).getByLabelText(S.token)).toHaveValue("");
  });

  const page = (routes: Record<string, unknown>, over: Record<string, unknown> = {}) => {
    api({
      ...room,
      [`GET ${BASE}`]: { ...camera(over), month_cost_minor: null, month_kwh: null, readings: [] },
      [`GET ${BASE}/camera/live`]: live(),
      [`GET ${BASE}/photos`]: [],
      "GET /api/equipment": [],
      "GET /api/settings": settingsFixture(),
      ...routes,
    });
    renderAt(<Equipment />, { path: "/equipment/:id", url: `/equipment/${EQUIPMENT_ID}` });
  };

  it("lets a login be added where none is saved", async () => {
    page({ [`GET ${BASE}/camera`]: detail() });
    const connection = await screen.findByRole("region", { name: S.connection });
    await userEvent.click(await within(connection).findByRole("button", { name: new RegExp(`^${S.login}`) }));
    expect(screen.getByRole("dialog", { name: S.changeTitle })).toBeInTheDocument();
  });

  it("is only read once the camera isn't in use", async () => {
    page({ [`GET ${BASE}/camera`]: detail({ login_kind: "token" }) }, { status: "retired" });
    const connection = await screen.findByRole("region", { name: S.connection });
    expect(await within(connection).findByText(URL_A)).toBeInTheDocument();
    expect(within(connection).queryByRole("button")).toBeNull();
  });

  it("shows a placeholder while the connection loads", async () => {
    page({});
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", (input: string, init?: RequestInit) =>
      input.endsWith(`${EQUIPMENT_ID}/camera`) ? new Promise<Response>(() => {}) : real(input, init),
    );
    const connection = await screen.findByRole("region", { name: S.connection });
    expect(within(connection).getByRole("status", { name: strings.loading })).toBeInTheDocument();
  });
});

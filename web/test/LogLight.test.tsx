import { onlineManager, QueryClient } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LightThing } from "../src/components/light/LogLightSheet";
import { useLogLight } from "../src/components/light/useLogLight";
import { clearOutbox, list } from "../src/offline/outbox";
import { strings } from "../src/strings";
import { AREA_ID, EQUIPMENT_ID, envReading, equipment } from "./fixtures";
import { setWide } from "./media";
import { mockApi, renderAt } from "./render";

const T = strings.light;
const PLANT = "pppppppp-pppp-4ppp-8ppp-ppppppppppp1";
const thing: LightThing = { type: "plant", id: PLANT, name: "Basil" };
const area = { id: AREA_ID, name: "Grow shelf" };

function Host({
  mode = "log",
  metric,
  thing: t = thing,
}: {
  mode?: "log" | "list";
  metric?: "lux" | "probe_c";
  thing?: LightThing;
}) {
  const l = useLogLight();
  return (
    <>
      <button type="button" onClick={() => l[mode]({ thing: t, area, metric })}>
        go
      </button>
      {l.sheet}
    </>
  );
}
const client = () =>
  new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false, networkMode: "always" } },
  });
const render = (props: Parameters<typeof Host>[0] = {}) =>
  renderAt(<Host {...props} />, { path: "/", url: "/", client: client() });

beforeEach(async () => {
  await clearOutbox();
  onlineManager.setOnline(true);
});
afterEach(() => {
  setWide(false);
  vi.useRealTimers();
  onlineManager.setOnline(true);
});

describe("Log light", () => {
  it("saves lux for the preset thing", async () => {
    const user = userEvent.setup();
    const calls = mockApi({ "POST /api/env-readings": envReading() });
    render();
    await user.click(screen.getByRole("button", { name: "go" }));
    const sheet = await screen.findByRole("dialog", { name: T.logTitle });
    expect(within(sheet).getByRole("button", { name: T.save })).toBeDisabled();
    await user.type(within(sheet).getByLabelText(new RegExp(T.luxField)), "23000");
    await user.click(within(sheet).getByRole("button", { name: T.save }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    expect(calls.find((c) => c.method === "POST")!.body).toMatchObject({
      target_type: "plant",
      target_id: PLANT,
      metric: "lux",
      value: 23000,
    });
  });

  it("switches to the whole area when the thing stands in one, and back", async () => {
    const user = userEvent.setup();
    const calls = mockApi({ "POST /api/env-readings": envReading() });
    render();
    await user.click(screen.getByRole("button", { name: "go" }));
    const sheet = await screen.findByRole("dialog", { name: T.logTitle });
    await user.click(within(sheet).getByRole("button", { name: T.whole("Grow shelf") }));
    expect(within(sheet).getByRole("button", { name: T.thing("Basil") })).toBeInTheDocument();
    await user.type(within(sheet).getByLabelText(new RegExp(T.luxField)), "900");
    await user.click(within(sheet).getByRole("button", { name: T.save }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    expect(calls.find((c) => c.method === "POST")!.body).toMatchObject({ target_type: "area", target_id: AREA_ID });
  });

  it("refuses lux outside 0 to 200,000", async () => {
    const user = userEvent.setup();
    mockApi({});
    render();
    await user.click(screen.getByRole("button", { name: "go" }));
    const sheet = await screen.findByRole("dialog", { name: T.logTitle });
    await user.type(within(sheet).getByLabelText(new RegExp(T.luxField)), "300000");
    expect(within(sheet).getByText(T.luxBad)).toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: T.save })).toBeDisabled();
  });

  it("a time later today is refused with the plain message", async () => {
    setWide(true);
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 12, 10, 0) });
    const user = userEvent.setup({ advanceTimers: () => {} });
    mockApi({});
    render();
    await user.click(screen.getByRole("button", { name: "go" }));
    const sheet = await screen.findByRole("dialog", { name: T.logTitle });
    await user.type(within(sheet).getByLabelText(new RegExp(T.luxField)), "900");
    const hour = within(sheet).getByRole("textbox", { name: strings.fields.hourPart(T.time) });
    await user.clear(hour);
    await user.type(hour, "23");
    await user.tab();
    await user.tab();
    expect(await within(sheet).findByText(T.futureTime)).toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: T.save })).toBeDisabled();
  });

  it("offline, it waits in the queue", async () => {
    const user = userEvent.setup();
    onlineManager.setOnline(false);
    const calls = mockApi({});
    render();
    await user.click(screen.getByRole("button", { name: "go" }));
    const sheet = await screen.findByRole("dialog", { name: T.logTitle });
    await user.type(within(sheet).getByLabelText(new RegExp(T.luxField)), "900");
    await user.click(within(sheet).getByRole("button", { name: T.save }));
    await waitFor(async () => expect(await list()).toHaveLength(1));
    expect(calls).toHaveLength(0);
  });

  it("a heater's probe uses the same sheet in °C", async () => {
    const user = userEvent.setup();
    const calls = mockApi({ "POST /api/env-readings": envReading() });
    render({ metric: "probe_c", thing: { type: "equipment", id: EQUIPMENT_ID, name: "Heat mat" } });
    await user.click(screen.getByRole("button", { name: "go" }));
    const sheet = await screen.findByRole("dialog", { name: T.probeTitle });
    expect(within(sheet).queryByRole("button", { name: T.whole("Grow shelf") })).not.toBeNull();
    await user.type(within(sheet).getByLabelText(new RegExp(T.probeField)), "25,5");
    await user.click(within(sheet).getByRole("button", { name: T.save }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    expect(calls.find((c) => c.method === "POST")!.body).toMatchObject({
      target_type: "equipment",
      metric: "probe_c",
      value: 25.5,
    });
  });
});

describe("Readings list", () => {
  const rows = Array.from({ length: 5 }, (_, i) =>
    envReading({ id: `eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee${i}`, value: 1000 * (i + 1) }),
  );
  it("shows the newest readings, with the lamp's change as a hint", async () => {
    const user = userEvent.setup();
    mockApi({
      "GET /api/env-readings": [
        envReading({
          lights: [
            { equipment_id: EQUIPMENT_ID, name: "LED panel", level: 20, level_max: 100, on_at: null, off_at: null },
          ],
        }),
        ...rows.slice(1),
      ],
      "GET /api/equipment": [equipment({ level: 30, level_max: 100 })],
    });
    render({ mode: "list" });
    await user.click(screen.getByRole("button", { name: "go" }));
    const sheet = await screen.findByRole("dialog", { name: T.readingsTitle });
    await waitFor(() => expect(within(sheet).getByText(/23k lx/)).toBeInTheDocument());
    expect(await within(sheet).findByText(new RegExp(T.changedSince("20 %", "30 %")))).toBeInTheDocument();
    expect(within(sheet).getAllByRole("button", { name: T.delete })).toHaveLength(5);
  });

  it("delete asks once, in place, then deletes", async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      "GET /api/env-readings": rows,
      "GET /api/equipment": [],
      [`DELETE /api/env-readings/${rows[0]!.id}`]: undefined,
    });
    render({ mode: "list" });
    await user.click(screen.getByRole("button", { name: "go" }));
    const sheet = await screen.findByRole("dialog", { name: T.readingsTitle });
    await user.click((await within(sheet).findAllByRole("button", { name: T.delete }))[0]!);
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    await user.click(within(sheet).getByRole("button", { name: T.deleteConfirm }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE")).toBe(true));
  });
});

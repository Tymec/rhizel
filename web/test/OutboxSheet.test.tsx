import { onlineManager, QueryClient } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OfflineLine } from "../src/components/OfflineLine";
import { SaveForm } from "../src/components/SaveForm";
import { clearOutbox, enqueue, list, type NewEntry, update } from "../src/offline/outbox";
import { resumeAfterLogin } from "../src/offline/sender";
import { NoteForm } from "../src/pages/plant/forms";
import { Settings } from "../src/pages/Settings";
import { strings } from "../src/strings";
import { mockApi, renderAt } from "./render";

const PLANT = "22222222-2222-4222-8222-222222222222";
const entry = (over: Partial<NewEntry> = {}): NewEntry => ({
  id: crypto.randomUUID(),
  method: "POST",
  path: "/api/maintenance",
  body: { kind: "top_up" },
  at: new Date(2026, 10, 25, 14, 31).toISOString(),
  label: "Top up · DWC tote A",
  ...over,
});
const client = () =>
  new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false, networkMode: "always" } },
  });

beforeEach(async () => {
  await clearOutbox();
  await resumeAfterLogin(client());
});
afterEach(() => {
  onlineManager.setOnline(true);
  vi.unstubAllGlobals();
});
const line = () => renderAt(<OfflineLine />, { path: "/", url: "/", client: client() });

describe("the line", () => {
  it("counts what's waiting", async () => {
    mockApi({});
    onlineManager.setOnline(false);
    await enqueue(entry());
    await enqueue(entry());
    line();
    expect(await screen.findByRole("button", { name: /Offline · 2 waiting to sync/ })).toBeInTheDocument();
  });

  it("turns amber for what didn't sync", async () => {
    mockApi({});
    const e = await enqueue(entry());
    await update(e.id, { state: "failed", error: "This no longer exists." });
    line();
    const b = await screen.findByRole("button", { name: /1 didn't sync/ });
    expect(b).toHaveClass("offline-line-failed");
  });

  it("asks for a login when the queue waits for one", async () => {
    mockApi({ "POST /api/maintenance": () => ({ __status: 401 }) });
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () => new Response(JSON.stringify({ error: { code: "unauthorized", message: "x" } }), { status: 401 }),
      ),
    );
    await enqueue(entry());
    const { flush } = await import("../src/offline/sender");
    await flush(client());
    line();
    expect(await screen.findByRole("button", { name: /Log in to sync 1 waiting/ })).toBeInTheDocument();
  });
});

describe("the sheet", () => {
  it("lists what didn't sync with the reason, and Discard drops it", async () => {
    mockApi({});
    const e = await enqueue(
      entry({
        label: "Water · Monstera",
        path: "/api/tasks/rule:r/done",
        task: { kind: "water", scope_type: "plant", scope_id: PLANT },
      }),
    );
    await update(e.id, { state: "failed", error: "Water was already done by Claude at 14:12.", conflict: true });
    await enqueue(entry({ label: "Reading · pH 6.1" }));
    line();
    await userEvent.click(await screen.findByRole("button", { name: /didn't sync/ }));
    const sheet = await screen.findByRole("dialog", { name: "Not synced yet" });
    expect(within(sheet).getByText("Water was already done by Claude at 14:12.")).toBeInTheDocument();
    expect(within(sheet).getByText("You did it 14:31")).toBeInTheDocument();
    expect(within(sheet).getByText("Reading · pH 6.1")).toBeInTheDocument();
    await userEvent.click(within(sheet).getByRole("button", { name: "Discard" }));
    await waitFor(async () => expect((await list()).map((x) => x.label)).toEqual(["Reading · pH 6.1"]));
  });

  it("Log it anyway logs the care plainly, at the time it was done", async () => {
    mockApi({});
    onlineManager.setOnline(false);
    const e = await enqueue(
      entry({
        label: "Water · Monstera",
        path: "/api/tasks/rule:r/done",
        task: { kind: "water", scope_type: "plant", scope_id: PLANT },
      }),
    );
    await update(e.id, { state: "failed", error: "Water was already done by Claude at 14:12.", conflict: true });
    line();
    await userEvent.click(await screen.findByRole("button", { name: /didn't sync/ }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Log it anyway" }));
    await waitFor(async () => {
      const [only] = await list();
      expect(only).toMatchObject({
        path: "/api/maintenance",
        state: "waiting",
        body: { scope_type: "plant", scope_id: PLANT, kind: "water", at: e.at },
      });
    });
  });

  it("Try again puts it back in the queue", async () => {
    mockApi({});
    onlineManager.setOnline(false);
    const e = await enqueue(entry());
    await update(e.id, { state: "failed", error: "Server trouble" });
    line();
    await userEvent.click(await screen.findByRole("button", { name: /didn't sync/ }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Try again" }));
    await waitFor(async () => expect((await list())[0]!.state).toBe("waiting"));
  });
});

describe("offline-only rules", () => {
  it("an edit can't be saved offline and keeps the typing", async () => {
    mockApi({});
    onlineManager.setOnline(false);
    renderAt(
      <SaveForm initial={{ name: "Habanero" }} onSave={async () => {}} render={(v) => <span>{v.name}</span>} />,
      { path: "/", url: "/", client: client() },
    );
    expect(screen.getByRole("button", { name: strings.actions.save })).toBeDisabled();
    expect(
      screen.getByText("Needs a connection. Your typing stays here until you're back online."),
    ).toBeInTheDocument();
  });

  it("logging out with changes waiting asks first", async () => {
    const calls = mockApi({
      "GET /api/notify": { push: { devices: [], public_key: "x" }, targets: [], heartbeat: {} },
    });
    await enqueue(entry());
    renderAt(<Settings />, { path: "/settings", url: "/settings", client: client() });
    await userEvent.click(await screen.findByRole("button", { name: strings.actions.logOut }));
    const ask = await screen.findByRole("dialog", { name: "1 change hasn't synced" });
    expect(calls.some((c) => c.path === "/api/auth/logout")).toBe(false);
    expect(within(ask).getByRole("button", { name: "Log out anyway" })).toBeInTheDocument();
  });

  it("Undo on a note made offline takes it back out of the queue", async () => {
    mockApi({});
    onlineManager.setOnline(false);
    renderAt(<NoteForm plantId={PLANT} onDone={() => {}} />, { path: "/", url: "/", client: client() });
    await userEvent.type(screen.getByRole("textbox"), "Rooting");
    await userEvent.click(screen.getByRole("button", { name: strings.plant.noteSave }));
    await waitFor(async () => expect(await list()).toHaveLength(1));
    await userEvent.click(await screen.findByRole("button", { name: strings.actions.undo }));
    await waitFor(async () => expect(await list()).toEqual([]));
  });
});

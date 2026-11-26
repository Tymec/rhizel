import { QueryClient } from "@tanstack/react-query";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Sheet } from "../src/components/Sheet";
import { capture } from "../src/feedback/capture";
import { FeedbackRoot } from "../src/feedback/FeedbackRoot";
import { openFeedback } from "../src/feedback/useShake";
import { strings } from "../src/strings";
import { setWide } from "./media";
import { httpError, mockApi, renderAt } from "./render";

vi.mock("../src/feedback/capture", () => ({ capture: vi.fn() }));

const F = strings.feedback;
const PNG = new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" });

function api(devMode: boolean, extra: Record<string, unknown> = {}) {
  return mockApi({
    "GET /api/settings": { timezone: "UTC", developer_mode: devMode },
    "GET /api/about": { version: "1.2.3", commit: null, release_check: false, latest: null },
    "POST /api/feedback": { id: "f1" },
    ...extra,
  });
}

/** The multipart body of the feedback POST. */
function posted(): FormData {
  const call = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === "POST");
  expect(call).toBeDefined();
  return call![1]!.body as FormData;
}

/** Every 2D context call, as [method, args]. */
const drawn: [string, unknown[]][] = [];

beforeAll(() => {
  // jsdom has no canvas and loads no images.
  const ctx = new Proxy(
    {},
    {
      get:
        (_, name) =>
        (...args: unknown[]) =>
          drawn.push([String(name), args]),
    },
  );
  HTMLCanvasElement.prototype.getContext = (() => ctx) as unknown as HTMLCanvasElement["getContext"];
  HTMLCanvasElement.prototype.toBlob = (cb: BlobCallback) => cb(new Blob(["marked"], { type: "image/png" }));
  Object.defineProperty(HTMLImageElement.prototype, "src", {
    configurable: true,
    get() {
      return this.getAttribute("src") ?? "";
    },
    set(v: string) {
      this.setAttribute("src", v);
      setTimeout(() => this.dispatchEvent(new Event("load")));
    },
  });
  Object.defineProperty(HTMLImageElement.prototype, "naturalWidth", { configurable: true, get: () => 400 });
  Object.defineProperty(HTMLImageElement.prototype, "naturalHeight", { configurable: true, get: () => 800 });
});

/** console.error as the test setup has it, before any catcher wraps it. */
let origError: typeof console.error;

beforeEach(() => {
  origError = console.error;
  drawn.length = 0;
  vi.mocked(capture).mockResolvedValue(PNG);
  URL.createObjectURL = vi.fn(() => "blob:shot");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => vi.unstubAllGlobals());

const open = async () => {
  await userEvent.click(await screen.findByRole("button", { name: F.button }));
  return screen.findByRole("dialog", { name: F.title });
};

const draw = async (dialog: HTMLElement) => {
  const canvas = await waitFor(() => {
    const c = dialog.querySelector("canvas");
    expect(c).not.toBeNull();
    return c as HTMLCanvasElement;
  });
  fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 10, clientY: 10 });
  fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 40, clientY: 50 });
  fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 40, clientY: 50 });
};

describe("feedback", () => {
  it("no button while developer mode is off", async () => {
    const calls = api(false);
    renderAt(<FeedbackRoot />, { path: "/", url: "/" });
    await waitFor(() => expect(calls.some((c) => c.path === "/api/settings")).toBe(true));
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByRole("button", { name: F.button })).toBeNull();
    expect(console.error).toBe(origError);
  });

  it("switching developer mode off removes the button and restores the console", async () => {
    const settings = { timezone: "UTC", developer_mode: true };
    api(true, { "GET /api/settings": () => settings });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderAt(<FeedbackRoot />, { path: "/", url: "/", client });
    expect(await screen.findByRole("button", { name: F.button })).toBeInTheDocument();
    expect(console.error).not.toBe(origError);
    settings.developer_mode = false;
    await client.invalidateQueries({ queryKey: ["settings"] });
    await waitFor(() => expect(screen.queryByRole("button", { name: F.button })).toBeNull());
    expect(console.error).toBe(origError);
  });

  it("button opens the sheet", async () => {
    api(true);
    renderAt(<FeedbackRoot />, { path: "/", url: "/" });
    const dialog = await open();
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(capture).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: F.button })).toBeNull();
    await waitFor(() => expect(within(dialog).getByRole("radio", { name: F.categories.broken.label })).toHaveFocus());
  });

  it("save needs a kind and a note", async () => {
    api(true);
    renderAt(<FeedbackRoot />, { path: "/", url: "/" });
    const dialog = await open();
    const save = within(dialog).getByRole("button", { name: F.save });
    expect(save).toBeDisabled();
    await userEvent.click(within(dialog).getByRole("radio", { name: F.categories.looks.label }));
    expect(save).toBeDisabled();
    await userEvent.type(within(dialog).getByRole("textbox", { name: F.note }), "Clipped title");
    expect(save).toBeEnabled();
    await userEvent.click(save);
    expect(await screen.findByText(F.saved)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: F.title })).toBeNull());
    const body = posted();
    const data = JSON.parse(body.get("data") as string);
    expect(data.category).toBe("looks");
    expect(data.note).toBe("Clipped title");
    expect(data.context.route).toBe(location.pathname + location.search);
    expect(data.context.app_version).toBe("1.2.3");
    expect(data.context.capture_error).toBeUndefined();
    expect(body.get("image")).toBeInstanceOf(Blob);
  });

  it("a failed save keeps the sheet", async () => {
    api(true, { "POST /api/feedback": httpError(500, "Boom", "internal") });
    renderAt(<FeedbackRoot />, { path: "/", url: "/" });
    const dialog = await open();
    await userEvent.click(within(dialog).getByRole("radio", { name: F.categories.broken.label }));
    await userEvent.type(within(dialog).getByRole("textbox", { name: F.note }), "Save fails");
    await userEvent.click(within(dialog).getByRole("button", { name: F.save }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(strings.errors.internal);
    expect(within(dialog).getByRole("textbox", { name: F.note })).toHaveValue("Save fails");
    expect(screen.getByRole("dialog", { name: F.title })).toBeInTheDocument();
  });

  it("capture failure still opens the sheet", async () => {
    vi.mocked(capture).mockRejectedValue(new Error("tainted canvas"));
    api(true);
    renderAt(<FeedbackRoot />, { path: "/", url: "/" });
    const dialog = await open();
    expect(within(dialog).getByText(F.noPicture)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("radio", { name: F.categories.awkward.label }));
    await userEvent.type(within(dialog).getByRole("textbox", { name: F.note }), "Too many taps");
    await userEvent.click(within(dialog).getByRole("button", { name: F.save }));
    expect(await screen.findByText(F.saved)).toBeInTheDocument();
    const body = posted();
    expect(JSON.parse(body.get("data") as string).context.capture_error).toBe("tainted canvas");
    expect(body.get("image")).toBeNull();
  });

  it.each([
    ["an Event", new Event("error"), `${F.couldntDraw} (error)`],
    ["a bare value", { nothing: true }, F.couldntDraw],
    ["an Error without a message", new Error(""), F.couldntDraw],
  ])("a capture failure with %s gives a readable reason", async (_, err, why) => {
    vi.mocked(capture).mockRejectedValue(err);
    api(true);
    renderAt(<FeedbackRoot />, { path: "/", url: "/" });
    const dialog = await open();
    await userEvent.click(within(dialog).getByRole("radio", { name: F.categories.broken.label }));
    await userEvent.type(within(dialog).getByRole("textbox", { name: F.note }), "x");
    await userEvent.click(within(dialog).getByRole("button", { name: F.save }));
    expect(await screen.findByText(F.saved)).toBeInTheDocument();
    expect(JSON.parse(posted().get("data") as string).context.capture_error).toBe(why);
  });

  it("a picture that doesn't load says so", async () => {
    const desc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src")!;
    Object.defineProperty(HTMLImageElement.prototype, "src", {
      configurable: true,
      get: desc.get,
      set(v: string) {
        this.setAttribute("src", v);
        setTimeout(() => this.dispatchEvent(new Event("error")));
      },
    });
    try {
      api(true);
      renderAt(<FeedbackRoot />, { path: "/", url: "/" });
      const dialog = await open();
      expect(await within(dialog).findByText(F.noPicture)).toBeInTheDocument();
      await userEvent.click(within(dialog).getByRole("radio", { name: F.categories.broken.label }));
      await userEvent.type(within(dialog).getByRole("textbox", { name: F.note }), "x");
      await userEvent.click(within(dialog).getByRole("button", { name: F.save }));
      expect(await screen.findByText(F.saved)).toBeInTheDocument();
      expect(JSON.parse(posted().get("data") as string).context.capture_error).toBe(F.pictureDidntLoad);
    } finally {
      Object.defineProperty(HTMLImageElement.prototype, "src", desc);
    }
  });

  it("escape closes only the feedback layer", async () => {
    api(true);
    function Page() {
      const [on, setOn] = useState(true);
      return (
        <>
          <Sheet open={on} title="Edit plant" onClose={() => setOn(false)}>
            <input aria-label="Name" />
          </Sheet>
          <FeedbackRoot />
        </>
      );
    }
    renderAt(<Page />, { path: "/", url: "/" });
    await userEvent.type(screen.getByRole("textbox", { name: "Name" }), "Basil");
    const dialog = await open();
    await userEvent.type(within(dialog).getByRole("textbox", { name: F.note }), "x");
    await userEvent.keyboard("{Escape}");
    const confirm = await screen.findByRole("alertdialog", { name: F.discard });
    await userEvent.click(within(confirm).getByRole("button", { name: F.discardYes }));
    expect(screen.queryByRole("dialog", { name: F.title })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Edit plant" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Basil");
    // With nothing to lose, Escape closes straight away, still without touching the sheet.
    await open();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: F.title })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Edit plant" })).toBeInTheDocument();
  });

  it("discard asks when there is something to lose", async () => {
    api(true);
    renderAt(<FeedbackRoot />, { path: "/", url: "/" });
    let dialog = await open();
    await userEvent.click(within(dialog).getByRole("button", { name: strings.actions.close }));
    expect(screen.queryByRole("dialog", { name: F.title })).toBeNull();

    dialog = await open();
    await draw(dialog);
    await userEvent.click(within(dialog).getByRole("button", { name: strings.actions.close }));
    const confirm = await screen.findByRole("alertdialog", { name: F.discard });
    await userEvent.click(within(confirm).getByRole("button", { name: F.keepEditing }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(within(dialog).getByRole("button", { name: F.undo })).toBeEnabled();
    await userEvent.click(within(dialog).getByRole("button", { name: strings.actions.close }));
    await userEvent.click(await screen.findByRole("button", { name: F.discardYes }));
    expect(screen.queryByRole("dialog", { name: F.title })).toBeNull();
    expect(await screen.findByRole("button", { name: F.button })).toBeInTheDocument();
  });

  it("undo and redo keys", async () => {
    api(true);
    renderAt(<FeedbackRoot />, { path: "/", url: "/" });
    const dialog = await open();
    const undo = within(dialog).getByRole("button", { name: F.undo });
    const redo = within(dialog).getByRole("button", { name: F.redo });
    expect(undo).toBeDisabled();
    await draw(dialog);
    expect(undo).toBeEnabled();
    expect(redo).toBeDisabled();
    await userEvent.keyboard("{Control>}z{/Control}");
    expect(undo).toBeDisabled();
    expect(redo).toBeEnabled();
    await userEvent.keyboard("{Control>}y{/Control}");
    expect(undo).toBeEnabled();
    expect(redo).toBeDisabled();
    await userEvent.keyboard("{Control>}z{/Control}");
    await userEvent.keyboard("{Control>}{Shift>}Z{/Shift}{/Control}");
    expect(undo).toBeEnabled();
    // Typing in the note keeps the browser's own undo.
    within(dialog).getByRole("textbox", { name: F.note }).focus();
    await userEvent.keyboard("{Control>}z{/Control}");
    expect(undo).toBeEnabled();
    // The arrow tool makes a mark too.
    await userEvent.click(within(dialog).getByRole("button", { name: F.arrow }));
    expect(within(dialog).getByRole("button", { name: F.arrow })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(undo);
    expect(undo).toBeDisabled();
    await draw(dialog);
    expect(undo).toBeEnabled();
  });

  it("ctrl+enter saves; wide shows the hints and the keys line", async () => {
    setWide(true);
    api(true);
    renderAt(<FeedbackRoot />, { path: "/", url: "/" });
    const dialog = await open();
    expect(within(dialog).getByText(F.categories.looks.hint)).toBeInTheDocument();
    expect(within(dialog).getByText(F.keys)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("radio", { name: F.categories.broken.label }));
    await userEvent.type(within(dialog).getByRole("textbox", { name: F.note }), "Wrong total");
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    expect(await screen.findByText(F.saved)).toBeInTheDocument();
    expect(JSON.parse(posted().get("data") as string).note).toBe("Wrong total");
  });

  it("marks land in image pixels when the picture is shown scaled", async () => {
    api(true);
    // The 400×800 shot shown at 200×400 CSS px: every point doubles.
    const rect = vi
      .spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect")
      .mockReturnValue({ left: 0, top: 0, width: 200, height: 400, right: 200, bottom: 400, x: 0, y: 0 } as DOMRect);
    renderAt(<FeedbackRoot />, { path: "/", url: "/" });
    const dialog = await open();
    await draw(dialog);
    rect.mockRestore();
    const calls = (m: string) => drawn.filter(([name]) => name === m).map(([, a]) => a);
    expect(calls("moveTo")).toContainEqual([20, 20]);
    expect(calls("lineTo")).toContainEqual([80, 100]);
    expect(calls("moveTo")).not.toContainEqual([10, 10]);
  });

  it("nothing closes while a save is on its way", async () => {
    let answer!: (v: unknown) => void;
    api(true, { "POST /api/feedback": () => new Promise((r) => (answer = r)) });
    renderAt(<FeedbackRoot />, { path: "/", url: "/" });
    const dialog = await open();
    await userEvent.click(within(dialog).getByRole("radio", { name: F.categories.broken.label }));
    await userEvent.type(within(dialog).getByRole("textbox", { name: F.note }), "Slow save");
    const save = within(dialog).getByRole("button", { name: F.save });
    await userEvent.click(save);
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([, i]) => i?.method === "POST")).toBe(true));
    expect(save).toBeDisabled();
    await userEvent.keyboard("{Escape}");
    await userEvent.click(within(dialog).getByRole("button", { name: strings.actions.close }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByRole("dialog", { name: F.title })).toBeInTheDocument();
    answer({ id: "f1" });
    expect(await screen.findByText(F.saved)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: F.title })).toBeNull());
  });

  it("opens from a deliberate phone shake or openFeedback()", async () => {
    api(true);
    renderAt(<FeedbackRoot />, { path: "/", url: "/" });
    await screen.findByRole("button", { name: F.button });
    const now = vi.spyOn(Date, "now");
    const fireShake = (t: number, mag: number) => {
      now.mockReturnValue(t);
      const ev = new Event("devicemotion");
      Object.defineProperty(ev, "acceleration", { value: { x: mag, y: 0, z: 0 } });
      window.dispatchEvent(ev);
    };
    fireShake(1000, 22);
    fireShake(1200, 22);
    fireShake(1400, 22);
    expect(await screen.findByRole("dialog", { name: F.title })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: strings.actions.close }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: F.title })).toBeNull());
    openFeedback();
    expect(await screen.findByRole("dialog", { name: F.title })).toBeInTheDocument();
    now.mockRestore();
  });
});

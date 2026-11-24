import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Settings } from "../src/pages/Settings";
import { strings } from "../src/strings";
import { setWide } from "./media";
import { mockApi, renderAt } from "./render";

const A = strings.assistants;
const K1 = "11111111-1111-4111-8111-111111111111";
const K2 = "22222222-2222-4222-8222-222222222222";
const TOKEN = "rz_AbCdEfGh0123456789abcdefghijklmnopqrstuvw";

const active: Record<string, unknown> = {
  id: K1,
  name: "Claude Code on PC",
  prefix: "AbCdEfGh",
  scopes: ["mcp"],
  created_at: "2026-11-24T08:00:00Z",
  last_used_at: null,
  revoked_at: null,
};
const revoked = {
  id: K2,
  name: "Old PC",
  prefix: "q3Vb7Rr0",
  scopes: ["mcp"],
  created_at: "2026-11-10T08:00:00Z",
  last_used_at: "2026-11-12T08:00:00Z",
  revoked_at: "2026-11-20T08:00:00Z",
};

const open = () =>
  renderAt(<Settings section="assistants" />, { path: "/settings/assistants", url: "/settings/assistants" });

afterEach(() => {
  vi.unstubAllGlobals();
  setWide(false);
});

describe("Settings › Assistants", () => {
  it("is a section of Settings", () => {
    mockApi({ "GET /api/notify": { push: { devices: [] } } });
    renderAt(<Settings />, { path: "/settings", url: "/settings" });
    const nav = screen.getByRole("navigation", { name: strings.pages.settings });
    expect(within(nav).getByRole("link", { name: /Assistants/ })).toHaveAttribute("href", "/settings/assistants");
  });

  it("lists keys: active with prefix and dates, revoked greyed with a chip", async () => {
    mockApi({ "GET /api/keys": [active, revoked], "GET /api/settings": { timezone: "UTC" } });
    open();
    const row = await screen.findByRole("button", { name: /Claude Code on PC/ });
    expect(row).toHaveTextContent("rz_AbCdEfGh");
    expect(row).toHaveTextContent(A.neverUsed);
    expect(row).toHaveTextContent("24 Nov");
    const old = screen.getByText("Old PC").closest(".key-row")!;
    expect(old).toHaveClass("key-revoked");
    expect(old).toHaveTextContent(A.revokedChip);
    expect(screen.getByRole("link", { name: A.seeActivity })).toHaveAttribute("href", "/activity?actor_type=assistant");
  });

  it("makes a key, shows it once with the ready command, and asks before closing uncopied", async () => {
    const user = userEvent.setup();
    const write = vi.spyOn(navigator.clipboard, "writeText");
    const calls = mockApi({
      "GET /api/keys": [],
      "GET /api/settings": { timezone: "UTC" },
      "POST /api/keys": { ...active, token: TOKEN },
    });
    open();
    await user.click(await screen.findByRole("button", { name: A.newKey }));
    await user.type(screen.getByLabelText(A.name), "Claude Code on PC");
    await user.click(screen.getByRole("button", { name: A.make }));
    await waitFor(() => expect(calls.find((c) => c.method === "POST")?.body).toEqual({ name: "Claude Code on PC" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(TOKEN)).toBeInTheDocument();
    const command = `claude mcp add --transport http rhizel ${window.location.origin}/mcp --header "Authorization: Bearer ${TOKEN}"`;
    expect(within(dialog).getByText(command)).toBeInTheDocument();
    expect(within(dialog).getByText(A.copyNow)).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: A.done }));
    expect(await within(dialog).findByText(A.notCopied)).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: A.copyCommand }));
    expect(write).toHaveBeenLastCalledWith(command);
    await user.click(within(dialog).getByRole("button", { name: A.copyKey }));
    expect(write).toHaveBeenLastCalledWith(TOKEN);
    await user.click(within(dialog).getByRole("button", { name: A.done }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("an uncopied key isn't lost to a navigation or a reload", async () => {
    const user = userEvent.setup();
    mockApi({
      "GET /api/keys": [],
      "GET /api/settings": { timezone: "UTC" },
      "POST /api/keys": { ...active, token: TOKEN },
    });
    const { router } = open();
    await user.click(await screen.findByRole("button", { name: A.newKey }));
    await user.type(screen.getByLabelText(A.name), "Claude Code on PC");
    await user.click(screen.getByRole("button", { name: A.make }));
    const dialog = await screen.findByRole("dialog");

    const unload = () => {
      const e = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    };
    expect(unload()).toBe(true);

    await act(() => router.navigate("/elsewhere"));
    expect(await within(dialog).findByText(A.notCopied)).toBeInTheDocument();
    expect(screen.queryByText("elsewhere")).toBeNull();

    await user.click(within(dialog).getByRole("button", { name: A.copyKey }));
    expect(unload()).toBe(false);
    await act(() => router.navigate("/elsewhere"));
    expect(await screen.findByText("elsewhere")).toBeInTheDocument();
  });

  it("leaving anyway from the warning goes where you were heading", async () => {
    const user = userEvent.setup();
    mockApi({
      "GET /api/keys": [],
      "GET /api/settings": { timezone: "UTC" },
      "POST /api/keys": { ...active, token: TOKEN },
    });
    const { router } = open();
    await user.click(await screen.findByRole("button", { name: A.newKey }));
    await user.type(screen.getByLabelText(A.name), "Claude Code on PC");
    await user.click(screen.getByRole("button", { name: A.make }));
    const dialog = await screen.findByRole("dialog");
    await act(() => router.navigate("/elsewhere"));
    await user.click(await within(dialog).findByRole("button", { name: A.closeAnyway }));
    expect(await screen.findByText("elsewhere")).toBeInTheDocument();
  });

  it("revokes a key from its sheet", async () => {
    const user = userEvent.setup();
    let keys = [active];
    const calls = mockApi({
      "GET /api/keys": () => keys,
      "GET /api/settings": { timezone: "UTC" },
      [`POST /api/keys/${K1}/revoke`]: () => {
        keys = [{ ...active, revoked_at: "2026-11-24T10:00:00Z" }];
        return keys[0];
      },
    });
    open();
    await user.click(await screen.findByRole("button", { name: /Claude Code on PC/ }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: A.revoke }));
    await user.click(within(dialog).getByRole("button", { name: A.revokeConfirm }));
    await waitFor(() => expect(calls.some((c) => c.path === `/api/keys/${K1}/revoke`)).toBe(true));
    await waitFor(() => expect(screen.getByText("Claude Code on PC").closest(".key-row")).toHaveClass("key-revoked"));
  });
});

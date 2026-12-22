import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Login } from "../src/pages/Login";
import { Recover } from "../src/pages/Recover";
import { Settings } from "../src/pages/Settings";
import { strings } from "../src/strings";
import { setWide } from "./media";
import { httpError, mockApi, renderAt } from "./render";

const P = strings.password;
afterEach(() => setWide(false));

const openChange = () =>
  renderAt(<Settings section="password" />, { path: "/settings/password", url: "/settings/password" });
const openRecover = () =>
  renderAt(<Recover />, { path: "/recover", url: "/recover", more: [{ path: "/", element: <p>home</p> }] });
const posts = (calls: { method: string; path: string; body: unknown }[]) => calls.filter((c) => c.method === "POST");

describe("Settings › Password", () => {
  it("is a row after Backups on the phone, and in the PC sidebar before Extras", () => {
    mockApi({});
    const phone = renderAt(<Settings />, { path: "/settings", url: "/settings" });
    const nav = screen.getByRole("navigation", { name: strings.pages.settings });
    const last = within(nav).getAllByRole("link").at(-1)!;
    expect(last).toHaveAttribute("href", "/settings/password");
    expect(last).toHaveTextContent("PasswordChange it");
    phone.unmount();

    setWide(true);
    openChange();
    const side = within(screen.getByRole("navigation", { name: strings.pages.settings }))
      .getAllByRole("link")
      .map((l) => l.getAttribute("href"));
    expect(side.slice(3, 6)).toEqual(["/settings/data", "/settings/password", "/settings/extras"]);
  });

  it("tells password managers which field is which", () => {
    mockApi({});
    openChange();
    expect(screen.getByLabelText(P.current)).toHaveAttribute("autocomplete", "current-password");
    for (const label of [P.next, P.again]) {
      expect(screen.getByLabelText(label)).toHaveAttribute("autocomplete", "new-password");
      expect(screen.getByLabelText(label)).toHaveAttribute("type", "password");
    }
  });

  it("changes the password, says so and empties the form", async () => {
    const user = userEvent.setup();
    const calls = mockApi({ "POST /api/auth/password": undefined });
    openChange();
    const button = screen.getByRole("button", { name: P.change.submit });
    await user.type(screen.getByLabelText(P.current), "old one");
    await user.type(screen.getByLabelText(P.next), "short");
    expect(screen.getByText(P.tooShort)).toBeVisible();
    expect(button).toBeDisabled();
    await user.type(screen.getByLabelText(P.next), " no more");
    await user.type(screen.getByLabelText(P.again), "short no");
    expect(screen.getByText(P.differ)).toBeVisible();
    expect(button).toBeDisabled();
    await user.type(screen.getByLabelText(P.again), " more");
    expect(screen.queryByText(P.differ)).toBeNull();
    await user.click(button);
    expect(await screen.findByText(P.change.saved)).toBeInTheDocument();
    expect(posts(calls)).toEqual([
      { method: "POST", path: "/api/auth/password", body: { current: "old one", password: "short no more" } },
    ]);
    for (const label of [P.current, P.next, P.again]) expect(screen.getByLabelText(label)).toHaveValue("");
  });

  it("says when the current password is wrong and keeps what was typed", async () => {
    const user = userEvent.setup();
    mockApi({ "POST /api/auth/password": httpError(403, "no", "forbidden") });
    openChange();
    await user.type(screen.getByLabelText(P.current), "wrong");
    await user.type(screen.getByLabelText(P.next), "a new password");
    await user.type(screen.getByLabelText(P.again), "a new password");
    await user.click(screen.getByRole("button", { name: P.change.submit }));
    expect(await screen.findByRole("alert")).toHaveTextContent(P.change.wrong);
    expect(screen.getByLabelText(P.next)).toHaveValue("a new password");
  });
});

describe("Forgot password?", () => {
  it("is linked from the login page", () => {
    mockApi({});
    renderAt(<Login />, { path: "/login", url: "/login" });
    expect(screen.getByRole("link", { name: P.recover.link })).toHaveAttribute("href", "/recover");
  });

  it("shows the command and copies it", async () => {
    const user = userEvent.setup();
    const write = vi.spyOn(navigator.clipboard, "writeText");
    mockApi({});
    openRecover();
    expect(screen.getByRole("link", { name: strings.login.title })).toHaveAttribute("href", "/login");
    expect(screen.getByText(P.recover.command)).toBeVisible();
    await user.click(screen.getByRole("button", { name: P.recover.copy }));
    expect(write).toHaveBeenCalledWith(P.recover.command);
    expect(await screen.findByText(P.recover.copied)).toBeInTheDocument();
  });

  it("sets a new password with the code and goes in", async () => {
    const user = userEvent.setup();
    const calls = mockApi({ "POST /api/auth/recover": undefined });
    const { router } = openRecover();
    const code = screen.getByLabelText(P.recover.code);
    // Not a username, so a password manager doesn't save the code as one.
    expect(code).toHaveAttribute("autocomplete", "one-time-code");
    expect(screen.getByLabelText(P.next)).toHaveAttribute("autocomplete", "new-password");
    const button = screen.getByRole("button", { name: P.recover.submit });
    await user.type(screen.getByLabelText(P.next), "a new password");
    await user.type(screen.getByLabelText(P.again), "a new password");
    expect(button).toBeDisabled();
    await user.type(code, " k7qf 2mxd 9rta ");
    await user.click(button);
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(posts(calls)[0]).toEqual({
      method: "POST",
      path: "/api/auth/recover",
      body: { code: "k7qf 2mxd 9rta", password: "a new password" },
    });
  });

  it("says a bad code isn't right or has run out", async () => {
    const user = userEvent.setup();
    mockApi({ "POST /api/auth/recover": httpError(403, "no", "forbidden") });
    const { router } = openRecover();
    await user.type(screen.getByLabelText(P.recover.code), "K7QF-2MXD-9RTA");
    await user.type(screen.getByLabelText(P.next), "a new password");
    await user.type(screen.getByLabelText(P.again), "a new password");
    await user.click(screen.getByRole("button", { name: P.recover.submit }));
    expect(await screen.findByRole("alert")).toHaveTextContent(P.recover.wrong);
    expect(router.state.location.pathname).toBe("/recover");
  });
});

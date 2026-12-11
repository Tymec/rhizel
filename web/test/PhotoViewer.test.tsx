import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { PhotoViewer } from "../src/components/PhotoViewer";
import { strings } from "../src/strings";
import { mockApi, renderAt } from "./render";

const open = (onDone = vi.fn(), extra: { origin?: string | null; owner?: { name: string; to: string } } = {}) =>
  renderAt(<PhotoViewer id="ph1" src="/api/photos/ph1/full" caption="Scale" onDone={onDone} {...extra} />, {
    path: "/",
    url: "/",
  });

describe("PhotoViewer", () => {
  it("shows the full photo and its caption", () => {
    mockApi({});
    open();
    expect(screen.getByRole("img", { name: "Scale" })).toHaveAttribute("src", "/api/photos/ph1/full");
    expect(screen.getByLabelText(strings.photo.caption)).toHaveValue("Scale");
  });

  it("saves a changed caption", async () => {
    const user = userEvent.setup();
    const onDone = vi.fn();
    const calls = mockApi({ "PATCH /api/photos/ph1": {} });
    open(onDone);
    expect(screen.queryByRole("button", { name: strings.photo.saveCaption })).toBeNull();
    await user.type(screen.getByLabelText(strings.photo.caption), "s");
    await user.click(screen.getByRole("button", { name: strings.photo.saveCaption }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ caption: "Scales" });
  });

  it("deletes only after a second tap", async () => {
    const user = userEvent.setup();
    const onDone = vi.fn();
    const calls = mockApi({ "DELETE /api/photos/ph1": {} });
    open(onDone);
    await user.click(screen.getByRole("button", { name: strings.photo.delete }));
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    await user.click(screen.getByRole("button", { name: strings.photo.confirmDelete }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(calls.some((c) => c.method === "DELETE" && c.path === "/api/photos/ph1")).toBe(true);
  });

  it("says where a moved photo came from and links to its owner", () => {
    mockApi({});
    open(vi.fn(), { origin: "Dragon fruit 1", owner: { name: "Habanada", to: "/batches/b1" } });
    expect(screen.getByText("From Dragon fruit 1")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Habanada" })).toHaveAttribute("href", "/batches/b1");
  });

  it("shows neither line without those props", () => {
    mockApi({});
    open();
    expect(screen.queryByText(/^From /)).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });
});

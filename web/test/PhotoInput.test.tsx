import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PhotoInput } from "../src/components/PhotoInput";
import { strings } from "../src/strings";
import { httpError, mockApi, renderAt } from "./render";

beforeEach(() => {
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:preview"), revokeObjectURL: vi.fn() }));
});

const open = () => renderAt(<PhotoInput ownerType="plant" ownerId="p1" />, { path: "/", url: "/" });

describe("PhotoInput", () => {
  it("offers the camera and the gallery", () => {
    mockApi({});
    open();
    const camera = screen.getByLabelText(strings.photo.take);
    expect(camera).toHaveAttribute("capture", "environment");
    expect(camera).toHaveAttribute("accept", "image/*");
    const gallery = screen.getByLabelText(strings.photo.choose);
    expect(gallery).not.toHaveAttribute("capture");
    expect(gallery).toHaveAttribute("accept", "image/*");
  });

  it("previews the photo from either source and uploads it", async () => {
    const user = userEvent.setup();
    const calls = mockApi({ "POST /api/photos": { id: "ph1" } });
    open();
    await user.upload(screen.getByLabelText(strings.photo.take), new File(["x"], "leaf.jpg", { type: "image/jpeg" }));
    expect(screen.getByRole("img", { name: strings.photo.preview })).toHaveAttribute("src", "blob:preview");
    await user.click(screen.getByRole("button", { name: strings.photo.upload }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/api/photos")).toBe(true));
  });

  const TOO_BIG = "Photos can be at most 25 MB";
  const UNREADABLE = "That file isn't a photo we can read";

  it("refuses a file over 25 MB before sending it, in the server's words", async () => {
    const user = userEvent.setup();
    const calls = mockApi({ "POST /api/photos": { id: "ph1" } });
    open();
    const big = new File(["x"], "huge.jpg", { type: "image/jpeg" });
    Object.defineProperty(big, "size", { value: 26 * 1024 * 1024 });
    await user.upload(screen.getByLabelText(strings.photo.choose), big);
    expect(screen.getByRole("alert")).toHaveTextContent(TOO_BIG);
    expect(strings.photo.tooBig).toBe(TOO_BIG);
    expect(screen.getByRole("button", { name: strings.photo.upload })).toBeDisabled();
    // A fine photo afterwards clears the message.
    await user.upload(screen.getByLabelText(strings.photo.choose), new File(["x"], "ok.jpg", { type: "image/jpeg" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(calls.some((c) => c.path === "/api/photos")).toBe(false);
  });

  it("a refused pick doesn't hide why the photo that was sent failed", async () => {
    const user = userEvent.setup();
    mockApi({ "POST /api/photos": () => httpError(400, UNREADABLE, "invalid_input") });
    open();
    const choose = screen.getByLabelText(strings.photo.choose);
    await user.upload(choose, new File(["x"], "ok.jpg", { type: "image/jpeg" }));
    const big = new File(["x"], "huge.jpg", { type: "image/jpeg" });
    Object.defineProperty(big, "size", { value: 26 * 1024 * 1024 });
    await user.upload(choose, big);
    expect(screen.getByRole("alert")).toHaveTextContent(TOO_BIG);
    await user.click(screen.getByRole("button", { name: strings.photo.upload }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(UNREADABLE));
    await user.upload(choose, new File(["x"], "other.jpg", { type: "image/jpeg" }));
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  });

  it("shows the server's words for a file it can't read, and for one a proxy refuses as too big", async () => {
    const user = userEvent.setup();
    let answer: unknown = httpError(400, UNREADABLE, "invalid_input");
    mockApi({ "POST /api/photos": () => answer });
    open();
    await user.upload(screen.getByLabelText(strings.photo.choose), new File(["x"], "doc.jpg", { type: "image/jpeg" }));
    await user.click(screen.getByRole("button", { name: strings.photo.upload }));
    expect(await screen.findByRole("alert")).toHaveTextContent(UNREADABLE);
    answer = httpError(413, "Payload Too Large", "internal");
    await user.click(screen.getByRole("button", { name: strings.photo.upload }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(TOO_BIG));
  });
});

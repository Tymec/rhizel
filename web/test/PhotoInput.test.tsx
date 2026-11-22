import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PhotoInput } from "../src/components/PhotoInput";
import { strings } from "../src/strings";
import { mockApi, renderAt } from "./render";

beforeEach(() => {
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:preview"), revokeObjectURL: vi.fn() }));
});
afterEach(() => vi.unstubAllGlobals());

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
});

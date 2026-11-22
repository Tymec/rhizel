import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Shell } from "../src/routes";
import { strings } from "../src/strings";
import { renderAt } from "./render";

afterEach(() => vi.unstubAllGlobals());

describe("Shell", () => {
  it("shows a retryable error when the server can't be reached", async () => {
    const fetchMock = vi.fn(async (_input: string) => {
      throw new TypeError("Failed to fetch");
    });
    vi.stubGlobal("fetch", fetchMock);
    renderAt(<Shell />, { path: "/", url: "/" });
    expect(await screen.findByText(strings.errors.network)).toBeVisible();
    const before = fetchMock.mock.calls.length;
    await userEvent.setup().click(screen.getByRole("button", { name: strings.actions.tryAgain }));
    await vi.waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(before));
    expect(fetchMock.mock.calls.at(-1)?.[0]).toBe("/api/auth/me");
  });
});

describe("Shell loading", () => {
  it("shows a skeleton while signing in", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    renderAt(<Shell />, { path: "/", url: "/" });
    expect(await screen.findByRole("status", { name: strings.loading })).toBeInTheDocument();
  });
});
